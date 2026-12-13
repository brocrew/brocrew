import type { WorkGivenEvent } from '../../../../shared/task-events'
import type { SessionStore } from '../../../db/session-store'
import type { WorkRecords } from '../../work-records'

export function sqliteWorkRecords(
  store: () => Pick<
    SessionStore,
    'atomically' | 'ensurePersonalRoot' | 'numberUnder' | 'nextOrdinal' | 'recordGive'
  >,
): WorkRecords {
  return {
    async takeOnWork(take) {
      const writes = store()
      return writes.atomically(() => {
        const under = take.under ?? writes.ensurePersonalRoot(take.owner, take.rootAt ?? take.at)
        const number = writes.numberUnder(under.piece)
        const label = `${under.label}.${String(number)}`
        const event: WorkGivenEvent = {
          type: 'work_given',
          piece: take.piece,
          label,
          parent: under.piece,
          givenBy: null,
          title: take.title,
          brief: take.brief,
          definitionOfDone: take.definitionOfDone,
          ...(take.messageId === null ? {} : { messageId: take.messageId }),
        }
        const ordinal = Math.max(take.ordinalAtLeast, writes.nextOrdinal(take.owner))
        writes.recordGive(
          {
            piece: take.piece,
            parent: under.piece,
            number,
            owner: take.owner,
            givenBy: null,
            title: take.title,
            brief: take.brief,
            folder: null,
            inputs: take.inputs,
          },
          ordinal,
          event,
          take.at,
        )
        return { under, number, label, ordinal, event }
      })
    },
  }
}
