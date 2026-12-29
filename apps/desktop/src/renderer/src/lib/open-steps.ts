import { isAwaitingAnswer, type TranscriptItem } from './transcript'

export const SERVER_UNAVAILABLE = 'Server unavailable.'
export const WAITING_FOR_YOU = 'waiting for you'

/** What a call with no result says instead of "running…": `null` while it may say it runs. */
export type OpenStepSays = (callId: string) => string | null

/**
 * While the server is away nobody knows what runs there, and a call that asked for a person's
 * answer does not run until it has one.
 */
export function openStepSays(items: readonly TranscriptItem[], away: boolean): OpenStepSays {
  if (away) return () => SERVER_UNAVAILABLE
  const asked = new Set(
    items.flatMap((item) =>
      item.kind === 'permission' && isAwaitingAnswer(item)
        ? [item.request.toolCallId ?? item.request.id]
        : [],
    ),
  )
  return (callId) => (asked.has(callId) ? WAITING_FOR_YOU : null)
}
