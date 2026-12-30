import type { ScheduledWorkRow } from './scheduled-work-contract'

export type ScheduledSection = 'due' | 'upcoming' | 'delivered'

/**
 * One line of the list. A due line is one time a reminder came due, so a daily reminder left
 * undismissed has a line for each day; `dueAt` is that time, and `null` on other lines.
 */
export interface ScheduledEntry {
  readonly key: string
  readonly row: ScheduledWorkRow
  readonly dueAt: number | null
}

export interface ScheduledSections {
  readonly due: readonly ScheduledEntry[]
  readonly upcoming: readonly ScheduledEntry[]
  readonly delivered: readonly ScheduledEntry[]
}

const lineOf = (row: ScheduledWorkRow): ScheduledEntry => ({ key: row.id, row, dueAt: null })

export function scheduledSections(rows: readonly ScheduledWorkRow[]): ScheduledSections {
  const due = rows
    .flatMap((row) =>
      row.reminderOccurrences.map((one) => ({
        key: `${row.id}@${String(one.dueAt)}`,
        row,
        dueAt: one.dueAt,
      })),
    )
    .sort((a, b) => a.dueAt - b.dueAt)
  const upcoming = rows
    .filter((row) => row.nextDueAt !== null)
    .sort((a, b) => a.nextDueAt! - b.nextDueAt!)
    .map(lineOf)
  // A delivery still waiting to be dismissed is drawn under Due instead.
  const delivered = rows
    .filter(
      (row) =>
        row.lastDelivery !== null &&
        !row.reminderOccurrences.some((one) => one.dueAt === row.lastDelivery!.dueAt),
    )
    .sort((a, b) => b.lastDelivery!.deliveredAt - a.lastDelivery!.deliveredAt)
    .map(lineOf)
  return { due, upcoming, delivered }
}
