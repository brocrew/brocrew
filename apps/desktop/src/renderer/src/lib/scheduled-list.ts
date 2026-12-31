import { clockTime, dayAndClockFormat } from '../../../shared/clock'
import { conversationLink } from '../../../shared/links'
import { sameLocalDay } from '../../../shared/local-time'
import type {
  ScheduledEntry,
  ScheduledSection,
  ScheduledSections,
} from '../../../shared/scheduled-sections'
import type { ScheduledWorkRow } from '../../../shared/scheduled-work-contract'
import { scheduledRepeatWords } from '../../../shared/scheduled-work-words'
import { comingTimeWords } from './scheduled-job-details'

/**
 * The app-wide Scheduled list: BroCrew's own reminders and scheduled work, as the schedule bar draws
 * them. A repeating row can be both due and upcoming.
 */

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

export interface ScheduledRowWords {
  title: string
  work: boolean
  meta: string
  /** Who it is from and to, as markdown with a conversation link for each conversation. */
  fromTo: string
  /** Held and repeating, each after a " · ". */
  after: string
}

/** What a row says: its title, a Work tag, its time, and who it is from and to, held, repeating. */
export function scheduledRowWords(
  entry: ScheduledEntry,
  section: ScheduledSection,
  now: number,
): ScheduledRowWords {
  const { row } = entry
  const time = scheduledTimeOf(entry, section, now)
  const to = row.to.kind === 'person' ? 'you' : conversationLink(row.to.conversation, row.to.named)
  const after = [section === 'upcoming' ? heldWords(row) : null, repeatWords(row)]
  return {
    title: row.title,
    work: row.kind === 'work',
    meta: 'coming' in time ? time.coming : time.passed,
    fromTo: `${conversationLink(row.from.conversation, row.from.named)} → ${to}`,
    after: after.map((part) => (part ? ` · ${part}` : '')).join(''),
  }
}

/** The toast for a reminder that came due: "Reminder from Ada: check the release notes". */
export function dueToastWords(row: ScheduledWorkRow): string {
  const title = /^\p{Lu}\p{Ll}/u.test(row.title)
    ? row.title.charAt(0).toLowerCase() + row.title.slice(1)
    : row.title
  return `${row.kind === 'work' ? 'Work' : 'Reminder'} from ${row.from.title}: ${title}`
}
