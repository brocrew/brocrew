import type { ScheduledWorkRow } from './scheduled-work-contract'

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
