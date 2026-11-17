import type { SessionStore } from '../../../db/session-store'
import type { TranscriptEvent } from '../../../../shared/conversation-events'
import type { QuestionEndedWithItsPieceEvent } from '../../../../shared/question-contracts'
import type { WorkRepliedEvent } from '../../../../shared/task-contracts'
import type { RuntimeEventMessage } from '../../../../shared/runtime-ipc'
import type { LedgerAppendTarget, PassedUpQuestionEnding, WorkCommands } from '../../work'
import { createRecordedWorkProjection } from './recorded-window'

type ResourceCommands = Pick<
  WorkCommands,
  'keepWorkResources' | 'recordWorkReply' | 'recordPieceEnding'
>

function append(
  store: SessionStore,
  target: LedgerAppendTarget,
  event: TranscriptEvent,
  now: () => number,
): RuntimeEventMessage {
  const ordinal = Math.max(target.minimumOrdinal, store.nextOrdinal(target.conversation))
  const at = now()
  store.append(target.conversation, ordinal, event, at)
  return { sessionId: target.conversation, ordinal, at, event }
}

function endCopies(
  store: SessionStore,
  copies: readonly PassedUpQuestionEnding[],
  ending: QuestionEndedWithItsPieceEvent['ending'],
  now: () => number,
): RuntimeEventMessage[] {
  return copies.map(({ target, requestId }) =>
    append(store, target, { type: 'question_ended_with_its_piece', requestId, ending }, now),
  )
}

export function createSqliteWorkResourceCommands(
  store: SessionStore,
  now: () => number = Date.now,
): ResourceCommands {
  return {
    async keepWorkResources({ resources, at }) {
      return store.atomically(() => resources.map((resource) => store.addResource(resource, at)))
    },

    async recordWorkReply({ conversation, minimumOrdinal, at, resources, reply, resultIndex, copies, recordedWindows }) {
      const project = createRecordedWorkProjection(store, recordedWindows)
      const done = store.atomically(() => {
        const ordinal = Math.max(minimumOrdinal, store.nextOrdinal(conversation))
        const rows = resources.map((resource) => store.addResource(resource, at))
        const event: WorkRepliedEvent = {
          ...reply,
          resources: rows.map((row) => row.resource),
          ...(rows[resultIndex] === undefined ? {} : { resultDocument: rows[resultIndex]!.resource }),
        }
        store.append(conversation, ordinal, event, at)
        const passedUp = endCopies(store, copies, 'work-replied', now)
        return { resources: rows, entry: { sessionId: conversation, ordinal, at, event }, passedUp }
      })
      return { ...done,
        entry: project(done.entry),
        passedUp: done.passedUp.map(project),
      }
    },

    async recordPieceEnding({ owner, event, ending, copies, recordedWindows }) {
      const project = createRecordedWorkProjection(store, recordedWindows)
      const entries = store.atomically(() => [append(store, owner, event, now), ...endCopies(store, copies, ending, now)])
      return entries.map(project)
    },
  }
}
