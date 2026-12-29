import type { ScheduledOccurrence, ScheduledWorkRow } from './scheduled-work-contract'

const every = (count: number, unit: string): string =>
  count === 1 ? `every ${unit}` : `every ${String(count)} ${unit}s`

/** An interval in the largest whole unit: "every 5 minutes", "every 2 hours", "every 2 days". */
function intervalWords(hours: number): string {
  const seconds = Math.round(hours * 3600)
  if (seconds < 60) return every(Math.max(seconds, 1), 'second')
  const minutes = Math.round(seconds / 60)
  if (minutes % (24 * 60) === 0) return every(minutes / (24 * 60), 'day')
  if (minutes % 60 === 0) return every(minutes / 60, 'hour')
  return every(minutes, 'minute')
}

export function scheduledRepeatWords(
  row: Pick<ScheduledWorkRow, 'dailyAt' | 'everyHours'>,
): string | undefined {
  if (row.everyHours !== null) return intervalWords(row.everyHours)
  return row.dailyAt === null ? undefined : `every day ${row.dailyAt}`
}

/** The id of one due time of a reminder: the reminder's id, then the time it came due. */
export const dueReminderId = (id: string, dueAt: number): string =>
  `${id}@${new Date(dueAt).toISOString()}`

/** The reminder and due time an id from `dueReminderId` names, in exactly that form; null otherwise. */
export function dueReminderOf(handle: string): ScheduledOccurrence | null {
  const at = handle.lastIndexOf('@')
  const dueAt = at < 1 ? Number.NaN : Date.parse(handle.slice(at + 1))
  return Number.isNaN(dueAt) || handle !== dueReminderId(handle.slice(0, at), dueAt)
    ? null
    : { id: handle.slice(0, at), dueAt }
}
