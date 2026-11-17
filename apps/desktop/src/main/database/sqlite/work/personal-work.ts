import type { SessionStore } from '../../../db/session-store'
import type { WorkGivenEvent } from '../../../../shared/task-contracts'
import type { TakenPersonalWork, WorkCommands } from '../../work'
import { createRecordedWorkProjection } from './recorded-window'

export function createSqlitePersonalWorkCommands(
  store: SessionStore,
  now: () => number = Date.now,
): Pick<WorkCommands, 'recordPersonalWork'> {
  return {
    async recordPersonalWork({ conversation, parent, work, messageId, minimumOrdinal, recordedWindows }) {
      const project = createRecordedWorkProjection(store, recordedWindows)
      const done = store.atomically(() => {
        const anchor = parent ?? store.ensurePersonalRoot(conversation, now())
        const number = store.numberUnder(anchor.piece)
        const taking: TakenPersonalWork = {
          ...work,
          parent: anchor.piece,
          number,
          label: `${anchor.label}.${String(number)}`,
          giver: null,
          folder: null,
          givenFolder: null,
        }
        const event: WorkGivenEvent = {
          type: 'work_given',
          piece: taking.piece,
          label: taking.label,
          parent: taking.parent,
          givenBy: taking.giver,
          title: taking.title,
          brief: taking.brief,
          definitionOfDone: taking.definitionOfDone,
          ...(messageId === null ? {} : { messageId }),
        }
        const ordinal = Math.max(minimumOrdinal, store.nextOrdinal(conversation))
        const at = now()
        store.recordGive(
          {
            piece: taking.piece,
            parent: taking.parent,
            number: taking.number,
            owner: conversation,
            givenBy: taking.giver,
            title: taking.title,
            brief: taking.brief,
            folder: null,
            inputs: taking.inputs,
          },
          ordinal,
          event,
          at,
        )
        return {
          taking,
          parent: { piece: anchor.piece, label: anchor.label },
          entry: { sessionId: conversation, ordinal, at, event },
        }
      })
      return { ...done, entry: project(done.entry) }
    },
  }
}
