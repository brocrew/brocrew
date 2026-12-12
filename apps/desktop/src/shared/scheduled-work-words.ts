import type { ScheduledWorkRow } from './scheduled-work-contract'

export function scheduledRepeatWords(
  row: Pick<ScheduledWorkRow, 'dailyAt' | 'everyHours'>,
): string | undefined {
  if (row.everyHours !== null)
    return row.everyHours === 1 ? 'every hour' : `every ${row.everyHours} hours`
  return row.dailyAt === null ? undefined : `every day ${row.dailyAt}`
}
