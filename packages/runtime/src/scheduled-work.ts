import type { NativeRun } from './native-run'

/**
 * Keep schedules after the creating call scrolls away.
 * Provider snapshots replace the set. A missing job could have fired or been cancelled.
 */

export interface ScheduledJob {
  readonly run?: NativeRun
  readonly id: string
  /** Keep the provider’s schedule syntax so its timing is preserved. */
  readonly schedule?: string
  readonly recurring?: boolean
  /** The provider may clip this display text, so it cannot identify a run. */
  readonly prompt?: string
  /** Next run in epoch milliseconds, when the app can derive it from the creation receipt. */
  readonly nominalAt?: number
  /** Why the app leaves a stopped conversation stopped. Open conversations run their own jobs. */
  readonly notStarted?: NotStartedBecause
}

/**
 * Why the app does not start a stopped conversation for one of its jobs:
 *  - `time-not-known` — the app has no record that tells it when the job runs;
 *  - `no-word-from-its-provider` — the app started the conversation for the job, and its provider
 *    has not listed the job since;
 *  - `no-word-since-a-reset` — its provider began a new conversation under it (a `/clear`, leaving
 *    plan mode), and has not listed the job since;
 *  - `history-not-read-in-full` — the part of its history the app reads holds too little to plan
 *    the job from, and the app will not start anything on what it cannot read.
 */
export const NOT_STARTED_BECAUSE = [
  'time-not-known',
  'no-word-from-its-provider',
  'no-word-since-a-reset',
  'history-not-read-in-full',
] as const
export type NotStartedBecause = (typeof NOT_STARTED_BECAUSE)[number]

export const MAX_SCHEDULED_JOBS = 100

export const MAX_SCHEDULE_TEXT = 200

/** Allow for the provider’s truncation marker beyond the first 1000 characters. */
export const MAX_SCHEDULE_PROMPT = 1024

/** The ellipsis counts toward the limit. */
export function clipScheduleText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
