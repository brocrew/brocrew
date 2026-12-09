import {
  hasControlCharacter,
  hasReorderingCharacter,
  quotedLiteral,
  type ScheduledJob,
} from '../../../shared/runtime-ipc'
import { SCHEDULED } from '../../../shared/agent-state'
import type { ScheduleRegistry } from './transcript-state-contracts'

/**
 * Words for the schedule bar. `prompt` may arrive clipped, so it need not match the job's
 * own text.
 */

/** Adds `dropped`, so the count includes rows the list cannot show. */
export function scheduleHead(registry: ScheduleRegistry): string {
  const total = registry.jobs.length + registry.dropped
  return total === 1 ? `1 job is ${SCHEDULED}` : `${total} jobs are ${SCHEDULED}`
}

/** `dropped` counts rows past the cap and rows with no id, so the note gives no reason. */
export function droppedScheduleNote(dropped: number): string {
  return dropped === 1
    ? '1 more not listed; its name is unknown.'
    : `${dropped} more not listed; names unknown.`
}

export const REPEAT_WORD = { true: 'repeats', false: 'once' } as const

/**
 * Copies of the runtime's MAX_SCHEDULE_TEXT and MAX_SCHEDULE_PROMPT, so the renderer bundle
 * does not import the runtime package. schedule-words.test.ts asserts they match.
 */
export const SCHEDULE_WHEN_CHARS = 200
export const SCHEDULE_PROMPT_CHARS = 1024

/**
 * A control character breaks the one-line row and a reordering character changes what is drawn.
 * The text can come from a page the model read. Same check as shared/agent-state.ts.
 */
function breaksTheRow(text: string): boolean {
  return hasControlCharacter(text) || hasReorderingCharacter(text)
}

interface ScheduleShown {
  text: string
  /** Code points of `full` that `text` leaves out. */
  cut: number
  /** `text` before clipping. */
  full: string
}

/** Sliced by code point so a cut never splits a surrogate pair. `cut` counts the quoted string. */
function shown(raw: string, max: number): ScheduleShown {
  const full = breaksTheRow(raw) ? quotedLiteral(raw) : raw
  const points = [...full]
  return points.length <= max
    ? { text: full, cut: 0, full }
    : { text: points.slice(0, max).join(''), cut: points.length - max, full }
}

export interface ScheduleLine {
  /** Raw: used for the row's key and data-cy. Draw `fallback` instead. */
  id: string
  /** The provider's schedule text, unparsed. Absent when missing or blank. */
  when?: ScheduleShown
  /** {@link REPEAT_WORD}'s word. Absent when the provider did not say which. */
  repeat?: string
  /** The job's prompt. Absent when missing or blank. */
  asks?: ScheduleShown
  /**
   * Present only when neither `when` nor `asks` arrived, so the row is named by its id.
   * The template's `data-bare` reads this.
   */
  fallback?: ScheduleShown
}

/** Blank fields count as missing. The drawn text is not trimmed. */
export function scheduleLine(job: ScheduledJob): ScheduleLine {
  const when = job.schedule !== undefined && job.schedule.trim() !== '' ? job.schedule : undefined
  const asks = job.prompt !== undefined && job.prompt.trim() !== '' ? job.prompt : undefined
  return {
    id: job.id,
    ...(when === undefined ? {} : { when: shown(when, SCHEDULE_WHEN_CHARS) }),
    ...(job.recurring === undefined
      ? {}
      : { repeat: REPEAT_WORD[job.recurring ? 'true' : 'false'] }),
    ...(asks === undefined ? {} : { asks: shown(asks, SCHEDULE_PROMPT_CHARS) }),
    // The id goes through `shown` too: it can hold control or reordering characters.
    ...(when === undefined && asks === undefined
      ? { fallback: shown(job.id, SCHEDULE_WHEN_CHARS) }
      : {}),
  }
}
