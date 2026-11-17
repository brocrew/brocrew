import type { RuntimeEvent } from '@brobot2/runtime'
import type { SessionStore } from '../../../db/session-store'
import type { QueuedMessageEvent, ReplacedByEvent } from '../../../../shared/conversation-events'
import type { RuntimeEventMessage } from '../../../../shared/runtime-ipc'
import { openQuestionsByWork } from '../../../../shared/questions'
import type {
  RecordedWorkUpdate,
  OrdinaryWorkChangeEvent,
  HeldWordEndingEvent,
  QuestionRowEvent,
  AppScheduledWorkEvent,
  RecordOrdinaryWorkChangeInput,
  RecordedOrdinaryWorkChange,
  WorkCommands,
  WorkUpdatePublication,
} from '../../work'
import { WorkUpdateFailed } from '../../work'
import { createRecordedWorkProjection } from './recorded-window'

type OrdinaryChangeEvent =
  | RuntimeEvent
  | OrdinaryWorkChangeEvent
  | HeldWordEndingEvent
  | QuestionRowEvent
  | AppScheduledWorkEvent
  | ReplacedByEvent
  | QueuedMessageEvent

type OrdinaryChangeResult<Event extends OrdinaryChangeEvent> =
  | {
      readonly is: 'written'
      readonly entry: RuntimeEventMessage & { readonly event: Event }
      readonly nextOrdinal: number
    }
  | Extract<RecordedOrdinaryWorkChange, { is: 'failed' }>

export interface LiveWorkOrdinalOwner {
  take(minimumOrdinal: number):
    | { readonly is: 'allocated'; readonly ordinal: number }
    | { readonly is: 'failed'; readonly cause: unknown }
  remember(ordinal: number): void
}

interface WorkEventWriteResult<Event extends OrdinaryChangeEvent> {
  readonly result: OrdinaryChangeResult<Event>
  readonly allocatedOrdinal: number | null
}

export function createSqliteWorkEventWriter(
  store: SessionStore,
  now: () => number = Date.now,
  liveRecording?: LiveWorkOrdinalOwner,
) {
  return function write<Event extends OrdinaryChangeEvent>(
    { owner, event }: { owner: RecordOrdinaryWorkChangeInput['owner']; event: Event },
    stamped?: { readonly at: number },
  ): WorkEventWriteResult<Event> {
    let nextOrdinal = owner.minimumOrdinal
    let allocatedOrdinal: number | null = null
    let boundary: 'record' | 'operation' = 'record'
    try {
      if (owner.state === 'live') {
        let ordinal: number
        if (liveRecording === undefined) {
          ordinal = store.atomically(() => Math.max(nextOrdinal, store.nextOrdinal(owner.conversation)))
        } else {
          boundary = 'operation'
          const allocated = liveRecording.take(nextOrdinal)
          if (allocated.is === 'failed')
            return { result: { is: 'failed', cause: allocated.cause, boundary: 'record', nextOrdinal }, allocatedOrdinal }
          ordinal = allocated.ordinal
        }
        allocatedOrdinal = ordinal
        nextOrdinal = ordinal + 1
        boundary = 'operation'
        const at = stamped === undefined ? now() : stamped.at
        boundary = 'record'
        store.atomically(() => store.append(owner.conversation, ordinal, event, at))
        boundary = 'operation'
        liveRecording?.remember(ordinal)
        return { result: { is: 'written', entry: { sessionId: owner.conversation, ordinal, at, event }, nextOrdinal }, allocatedOrdinal }
      }
      const entry = store.atomically(() => {
        const ordinal = store.nextOrdinal(owner.conversation)
        const at = now()
        store.append(owner.conversation, ordinal, event, at)
        return { sessionId: owner.conversation, ordinal, at, event }
      })
      return { result: { is: 'written', entry, nextOrdinal }, allocatedOrdinal }
    } catch (cause) {
      return { result: { is: 'failed', cause, boundary, nextOrdinal }, allocatedOrdinal }
    }
  }
}

export function createSqliteWorkUpdateCommand(
  store: SessionStore,
  now: () => number = Date.now,
  liveRecording?: LiveWorkOrdinalOwner,
): Pick<
  WorkCommands,
  | 'recordWorkUpdate'
  | 'recordOrdinaryWorkChange'
  | 'recordHeldWordEnding'
  | 'recordHeldWords'
  | 'recordQuestionRow'
  | 'recordScheduledWork'
  | 'recordConversationReplacement'
> {
  const write = createSqliteWorkEventWriter(store, now, liveRecording)
  function ordinaryChange<Event extends OrdinaryChangeEvent>(
    input: { owner: RecordOrdinaryWorkChangeInput['owner']; event: Event },
  ): OrdinaryChangeResult<Event> {
    return write(input).result
  }

  return {
    async recordOrdinaryWorkChange(input) {
      return ordinaryChange(input)
    },
    async recordHeldWordEnding(input) {
      return ordinaryChange(input)
    },
    async recordHeldWords(input) {
      return ordinaryChange(input)
    },
    async recordQuestionRow(input) {
      return ordinaryChange(input)
    },
    async recordScheduledWork(input) {
      return ordinaryChange(input)
    },
    async recordConversationReplacement({ conversation, replacement }) {
      const result = ordinaryChange({
        owner: { conversation, minimumOrdinal: 0, state: 'stopped' },
        event: { type: 'replaced_by', sessionId: replacement },
      })
      return result.is === 'written'
        ? { is: 'written', entry: result.entry }
        : { is: 'failed', cause: result.cause }
    },
    async recordWorkUpdate(input) {
      const { owner } = input
      const project = createRecordedWorkProjection(store, input.recordedWindows)
      const publications: WorkUpdatePublication[] = []
      let minimumOrdinal = owner.minimumOrdinal
      let resources: RecordedWorkUpdate['resources'] = []
      let resourcesAt: number | null = null
      let closed: RecordedWorkUpdate['closed'] = null
      const progress = (): RecordedWorkUpdate => ({
        publications: [...publications], resources, resourcesAt,
        ownerNextOrdinal: minimumOrdinal, closed,
      })

      function record<T>(write: () => T): T {
        try { return store.atomically(write) }
        catch (cause) { throw new WorkUpdateFailed(cause, progress(), 'record') }
      }

      function ordinary(event: OrdinaryWorkChangeEvent): void {
        if (owner.deferOrdinary) {
          publications.push({ is: 'deferred', event })
          return
        }
        const result = ordinaryChange({
          owner: {
            conversation: owner.conversation,
            minimumOrdinal,
            state: owner.state === 'live' ? 'live' : 'stopped',
          },
          event,
        })
        minimumOrdinal = result.nextOrdinal
        if (result.is === 'failed') {
          if (owner.state === 'live') throw new WorkUpdateFailed(result.cause, progress(), result.boundary)
          publications.push({ is: 'write-failed', cause: result.cause })
          return
        }
        const entry = result.entry
        const projected = project(entry)
        publications.push({ is: 'written', entry: projected })
        if (projected.recordedWindow?.is === 'failed')
          throw new WorkUpdateFailed(projected.recordedWindow.cause, progress(), 'projection')
      }

      try {
        if (input.title !== null) ordinary(input.title)
        if (input.status !== null) ordinary(input.status)
        resourcesAt = now()
        if (input.resources.length > 0) {
          const at = resourcesAt
          resources = store.atomically(() => input.resources.map((row) => store.addResource(row, at)))
        }
        if (input.rebrief !== null) ordinary(input.rebrief)
        if (input.close !== null) {
          const { event, copies } = input.close
          const endedQuestions = openQuestionsByWork(
            store.routedRequestsOf(owner.conversation), store.questionsRaisedIn(owner.conversation),
          ).get(event.piece)?.length ?? 0
          const entries = record(() => {
            if (owner.state === 'starting')
              throw new Error(`${owner.conversation} is starting, so ${event.type} cannot be written into it now`)
            const ordinal = Math.max(minimumOrdinal, store.nextOrdinal(owner.conversation))
            const at = now()
            store.append(owner.conversation, ordinal, event, at)
            return [
              { sessionId: owner.conversation, ordinal, at, event },
              ...copies.map(({ conversation, minimumOrdinal: copyMinimum, requestId }) => {
                const copyOrdinal = Math.max(copyMinimum, store.nextOrdinal(conversation))
                const copyAt = now()
                const ending = { type: 'question_ended_with_its_piece', requestId, ending: 'work-closed' } as const
                store.append(conversation, copyOrdinal, ending, copyAt)
                return { sessionId: conversation, ordinal: copyOrdinal, at: copyAt, event: ending }
              }),
            ]
          })
          for (const entry of entries) publications.push({
            is: 'written', entry: project(entry),
          })
          minimumOrdinal = Math.max(minimumOrdinal, entries[0]!.ordinal + 1)
          closed = { endedQuestions }
        }
      } catch (cause) {
        if (cause instanceof WorkUpdateFailed) throw cause
        throw new WorkUpdateFailed(cause, progress(), 'operation')
      }
      return progress()
    },
  }
}
