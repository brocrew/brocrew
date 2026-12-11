import { nextCronOccurrence, type CalendarSource } from '../../shared/schedule-wake'

export const DAILY_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

/** The host calendar also accounts for local offset changes the process has not adopted. */
export function nextDailyTime(
  dailyAt: string,
  after: number,
  calendar: CalendarSource,
  dueAt?: number,
): number | null {
  const [hour, minute] = dailyAt.split(':').map(Number)
  const expression = `${minute} ${hour} * * *`
  const search = (from: number) =>
    nextCronOccurrence(expression, { after: from, inclusive: false, calendar })
  const first = search(after)
  if (first.kind !== 'known') return null
  if (dueAt === undefined) return first.nominalAt
  const due = calendar.read(dueAt)
  const next = calendar.read(first.nominalAt)
  if (due === null || next === null) return null
  if (due.year !== next.year || due.month !== next.month || due.day !== next.day)
    return first.nominalAt

  // The same local minute can occur twice on a day when the clock moves back.
  const later = search(first.nominalAt)
  return later.kind === 'known' ? later.nominalAt : null
}
