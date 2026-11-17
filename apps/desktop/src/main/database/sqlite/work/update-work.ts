import type { SessionStore } from '../../../db/session-store'
import type { RuntimeEventMessage } from '../../../../shared/runtime-ipc'
import { openQuestionsByWork } from '../../../../shared/questions'
import type {
  RecordedWorkUpdate,
  UpdateWorkEvent,
  WorkCommands,
  WorkUpdatePublication,
} from '../../work'
import { WorkUpdateFailed } from '../../work'
import { createRecordedWorkProjection } from './recorded-window'

export function createSqliteWorkUpdateCommand(
  store: SessionStore,
  now: () => number = Date.now,
): Pick<WorkCommands, 'recordWorkUpdate'> {
  return {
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

      function ordinary(event: UpdateWorkEvent): void {
        if (owner.deferOrdinary) {
          publications.push({ is: 'deferred', event })
          return
        }
        let entry: RuntimeEventMessage
        if (owner.state === 'live') {
          const ordinal = record(() => Math.max(minimumOrdinal, store.nextOrdinal(owner.conversation)))
          minimumOrdinal = ordinal + 1
          // The live clock read is outside the original writeRecord boundary.
          const at = now()
          record(() => store.append(owner.conversation, ordinal, event, at))
          entry = { sessionId: owner.conversation, ordinal, at, event }
        } else {
          try {
            entry = record(() => {
              const ordinal = store.nextOrdinal(owner.conversation)
              const at = now()
              store.append(owner.conversation, ordinal, event, at)
              return { sessionId: owner.conversation, ordinal, at, event }
            })
          } catch (error) {
            if (!(error instanceof WorkUpdateFailed)) throw error
            publications.push({ is: 'write-failed', cause: error.cause })
            return
          }
        }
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
