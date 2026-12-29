import { PRESSES, type AskedOfWindow, type WindowDid } from '../../../shared/asked-of-window'
import { dueReminderOf } from '../../../shared/scheduled-work-words'
import { did, not } from '../lib/window-did'
import { useScheduledWork } from './useScheduledWork'

type Press = Extract<AskedOfWindow, { kind: (typeof PRESSES)[number] }>

export const isAPress = (asked: AskedOfWindow): asked is Press =>
  PRESSES.some((press) => press === asked.kind)

/** Does what the assistant is told to by the functions the person's own presses use. */
export function usePressesForPerson(): (asked: Press) => Promise<WindowDid> {
  const scheduled = useScheduledWork()
  const rowOf = (id: string) => scheduled.rows.value?.find((row) => row.id === id)

  async function cancel({ target, words }: Press): Promise<WindowDid> {
    if (dueReminderOf(target)) return not('That one is due already, so it is dismissed instead.')
    const row = rowOf(target)
    if (!(await scheduled.cancel(target, words)))
      return not('Nothing was cancelled: it is not coming up any more, or it failed.')
    return did(
      `Cancelled: ${row?.title ?? target}.${
        row?.reminderOccurrences.length ? ' What came due before stays until it is dismissed.' : ''
      }`,
    )
  }

  async function dismiss({ target }: Press): Promise<WindowDid> {
    const due = dueReminderOf(target)
    if (due === null)
      return not('That is not one due time of a reminder: its id has the time after @.')
    const row = rowOf(due.id)
    return (await scheduled.dismiss(due.id, due.dueAt))
      ? did(`Dismissed: ${row?.title ?? target}.`)
      : not('Nothing was dismissed: it is not due any more, or it failed.')
  }

  return (asked) => (asked.kind === 'cancel-scheduled' ? cancel(asked) : dismiss(asked))
}
