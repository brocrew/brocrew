import { clockTime, dayAndClockFormat } from '../../../shared/clock'
import { sameLocalDay } from '../../../shared/local-time'
import type { ScheduledWorkRow } from '../../../shared/scheduled-work-contract'
import { scheduledRepeatWords } from '../../../shared/scheduled-work-words'
import { comingTimeWords, scheduledPromptPreview } from './scheduled-job-details'
import type { ScheduleLine } from './scheduled-work'

/**
 * The app-wide Scheduled list: BroCrew's own reminders and scheduled work, as the schedule bar draws
 * them. A repeating row can be both due and upcoming.
 */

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

export function upcomingCount(rows: readonly ScheduledWorkRow[] | null): number {
  return rows?.filter((row) => row.nextDueAt !== null).length ?? 0
}

export function scheduledCaption(sections: ScheduledSections): string {
  return [
    sections.due.length > 0 ? `${String(sections.due.length)} due` : '',
    sections.upcoming.length > 0 ? `${String(sections.upcoming.length)} upcoming` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "today 09:00", or the day and time when it was another day. */
function pastTimeWords(at: number, now: number): string {
  return sameLocalDay(at, now) ? `today ${clockTime(at)}` : dayAndClockFormat(at)
}

export function heldWords(row: ScheduledWorkRow): string | null {
  if (row.held === null) return null
  return row.to.kind === 'conversation' ? `${row.to.title} is ${row.held}` : 'held'
}

export function fromAndTo(row: ScheduledWorkRow): { from: string; to: string } {
  return { from: row.from.title, to: row.to.kind === 'person' ? 'you' : row.to.title }
}

/** The row's time in the section it is drawn in: a time to come, or what happened when. */
export function scheduledTimeOf(
  { row, dueAt }: ScheduledEntry,
  section: ScheduledSection,
  now: number,
): { coming: string } | { passed: string } {
  if (section === 'due') return { passed: `due ${pastTimeWords(dueAt!, now)}` }
  if (section === 'delivered')
    return { passed: `delivered ${pastTimeWords(row.lastDelivery!.deliveredAt, now)}` }
  const at = row.nextDueAt!
  const coming = comingTimeWords(at, now)
  if (coming !== '') return { coming }
  return { passed: `${row.held === null ? 'due' : 'held since'} ${pastTimeWords(at, now)}` }
}

export function repeatWords(row: ScheduledWorkRow): string | undefined {
  return scheduledRepeatWords(row)
}

export interface ScheduledRowLine extends ScheduleLine {
  next: string
  preview: string
}

export function scheduledRowLine(
  entry: ScheduledEntry,
  section: ScheduledSection,
  now: number,
): ScheduledRowLine {
  const { row } = entry
  const time = scheduledTimeOf(entry, section, now)
  const { from, to } = fromAndTo(row)
  const subject = [`${from} → ${to}`, `${row.kind === 'work' ? 'Work: ' : ''}${row.title}`]
  const held = section === 'upcoming' ? heldWords(row) : null
  if (held !== null) subject.push(held)
  const repeat = repeatWords(row)
  return {
    id: entry.key,
    next: 'coming' in time ? time.coming : '',
    ...('passed' in time ? { when: { text: time.passed, cut: 0, full: time.passed } } : {}),
    ...(repeat === undefined ? {} : { repeat }),
    preview: scheduledPromptPreview(subject.join(' · ')),
  }
}

/** The toast for a reminder that came due: "Reminder from Ada: check the release notes". */
export function dueToastWords(row: ScheduledWorkRow): string {
  const title = /^\p{Lu}\p{Ll}/u.test(row.title)
    ? row.title.charAt(0).toLowerCase() + row.title.slice(1)
    : row.title
  return `${row.kind === 'work' ? 'Work' : 'Reminder'} from ${row.from.title}: ${title}`
}
