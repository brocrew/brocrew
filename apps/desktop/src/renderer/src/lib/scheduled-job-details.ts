import { clockTimeFrom } from '../../../shared/clock'
import { sameLocalDay } from '../../../shared/local-time'
import {
  hasControlCharacter,
  hasReorderingCharacter,
  quotedLiteral,
  type ScheduledJob,
} from '../../../shared/runtime-ipc'

export type TimedScheduledJob = ScheduledJob

// Draft compact tag; complete reasons remain in the accessible name and popup.
export const SCHEDULE_NOT_STARTED_TAG = 'not started'

// Draft words for the app's conversation-start policy; the job itself stays listed.
export function scheduledNotStartedWords(
  job: TimedScheduledJob,
): { short: string; detail: string } | null {
  const continuation = 'Job kept. Message the conversation to start it.'
  const afterListing = "Automatic start awaits the provider's next job listing."
  switch (job.notStarted) {
    case 'time-not-known':
      return {
        short: 'Not started automatically: time unknown',
        detail: `${continuation} Start time unknown. Ask the agent to schedule it again.`,
      }
    case 'no-word-from-its-provider':
      return {
        short: 'No longer started automatically: no update',
        detail: `${continuation} ${afterListing} Automatic start unavailable; provider hasn't listed this job again.`,
      }
    case 'no-word-since-a-reset':
      return {
        short: 'Not started automatically: no update since reset',
        detail: `${continuation} ${afterListing} Automatic start unavailable; job not reported since reset.`,
      }
    case 'history-not-read-in-full':
      return {
        short: 'Not started automatically: history incomplete',
        detail: `${continuation} ${afterListing} Schedule history incomplete. Automatic start unavailable.`,
      }
    default:
      return null
  }
}

export function scheduledTimeWords(job: TimedScheduledJob, now: number): string {
  return job.nominalAt === undefined ? '' : comingTimeWords(job.nominalAt, now)
}

/** A time still to come, as a job's line says it: "today at 12:17", or its date and time. */
export function comingTimeWords(at: number, now: number): string {
  if (at <= now) return ''
  const time = clockTimeFrom(at, now)
  return time === '' ? '' : sameLocalDay(at, now) ? `today at ${time}` : time
}

export function scheduledRecordedTimeWords(job: TimedScheduledJob, now: number): string {
  const at = job.nominalAt
  if (at === undefined) return ''
  const time = clockTimeFrom(at, now)
  if (time === '') return ''
  if (at <= now) return `Reported time: ${time}${at < now ? ' (passed)' : ''}`
  return scheduledTimeWords(job, now)
}

// Preserve decoded newlines and quotes. Other controls remain visible rather than changing the page.
export function scheduledPromptText(prompt: string | undefined): string | null {
  if (prompt === undefined) return null
  let shown = ''
  for (const char of prompt.replace(/\r\n/g, '\n')) {
    if (char === '\u2028' || char === '\u2029') {
      shown += `\\u${char.codePointAt(0)!.toString(16).padStart(4, '0')}`
      continue
    }
    shown +=
      char !== '\n' && char !== '\t' && (hasControlCharacter(char) || hasReorderingCharacter(char))
        ? quotedLiteral(char).slice(1, -1)
        : char
  }
  return shown
}

export function scheduledPromptPreview(prompt: string | undefined): string {
  const text = scheduledPromptText(prompt)
  if (text === null) return 'Prompt not supplied yet'
  if (text === '') return 'Empty prompt'
  if (text.trim() === '') return 'Whitespace-only prompt'
  const line = text.replace(/\s+/g, ' ').trim()
  const points = [...line]
  return points.length > 100 ? `${points.slice(0, 100).join('')}…` : line
}
