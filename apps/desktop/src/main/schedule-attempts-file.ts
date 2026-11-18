import type { NotStartedBecause } from '@brobot2/runtime'
import type { WakeAttempt } from '../shared/schedule-wake-admission'
export {
  scheduleAttemptsIn,
  importScheduleAttemptsFile,
} from './database/sqlite/workspace/schedule-attempts'

/**
 * What this app has already done about each stopped conversation's scheduled jobs, kept across a
 * restart: a start that was made is not made again because the app restarted. The host makes no
 * start of its own while this cannot be written.
 */

/** The most conversations kept; past it, the ones recorded longest ago go. */
export const MAX_ATTEMPT_CONVERSATIONS = 500
/**
 * The most attempt records and notices one conversation's record holds, the newest. The host
 * keeps only those about jobs its evidence still holds; this bounds the record whatever it holds.
 */
export const MAX_ATTEMPTS_A_CONVERSATION = 5_000

/** A notice already dealt with: handed to a start, or needing no word. */
export interface ToldNotice {
  /** The notice's own id. */
  readonly id: string
  /** The job the notice was about, by its making: its id and the call that made it. */
  readonly of: string
  /** Handed to a start (`true`), or settled because the conversation saw it for itself (`false`). */
  readonly said: boolean
}

/** The newest run of a repeating job that a start was made for. */
interface StartedFor {
  /** That run's minute, epoch ms. */
  readonly runAt: number
  /** When the start was made, epoch ms: a level its provider states after it answers that start. */
  readonly startedAt: number
  /**
   * How many starts this app made by itself for the job's runs, one after another, that its
   * provider has left unanswered — this one counted, if this app made it.
   */
  readonly unanswered: number
}

export interface ConversationAttempts {
  /** Each job, notice or shortfall a start was planned for, and whether that start was made. */
  readonly attempts: readonly WakeAttempt[]
  /** When the newest of those starts was made, epoch ms; `null` before any. */
  readonly admittedAt: number | null
  /** The notices already dealt with. */
  readonly told: readonly ToldNotice[]
  /** By the job's making: the newest run of a repeating job that a start was made for. */
  readonly runs: Readonly<Record<string, StartedFor>>
  /**
   * What the newest level in the conversation's ledger says this app does not start it for, by
   * job id: a level of this app's own is written, while it is stopped, only when that changes.
   */
  readonly notStartedSaid: Readonly<Record<string, NotStartedBecause>>
  /**
   * The newest moment its provider's conversation was reset where the row that marks the reset
   * could not be written: what a rebuilt plan reads in its place.
   */
  readonly resetUnmarkedAt?: number
  /** When this record last changed, epoch ms: what the cap drops by. */
  readonly at: number
}

export interface KeptAttempts {
  readonly conversations: Readonly<Record<string, ConversationAttempts>>
}

/** Nothing done yet. */
export const NO_ATTEMPTS_KEPT: KeptAttempts = { conversations: {} }

/** The file older builds kept these in, imported once into `schedule_attempt`. */
export const SCHEDULE_ATTEMPTS_FILE = 'schedule-attempts.json'

export interface AttemptsKept {
  read(): KeptAttempts
  write(kept: KeptAttempts): void
}
