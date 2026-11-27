import { z } from 'zod'

/**
 * What the engine may know of storage's window reads: the bounds a caller is held to and the
 * refusals a read can end in. Storage's window and limits readers import these from here.
 */

/** The first checkpoint, once the first lists have been read. */
export const WINDOW_CHECKPOINT_FIRST_MS = 2 * 60_000
/** How often the checkpoint takes in the folds kept since. */
export const WINDOW_CHECKPOINT_EVERY_MS = 10 * 60_000

export const WINDOW_READ_BOUNDS = {
  pending: 16,
  callers: 16,
  leadPageRows: 256,
} as const

export const windowReadFailure = z.enum([
  'rows',
  'bytes',
  'reply',
  'sessions',
  'cancelled',
  'worker-read-failed',
])
export type WindowReadFailure = z.infer<typeof windowReadFailure>

/** `busy`: all native permits are held; `failed`: the worker could not complete its read. */
export class WindowReadUnavailable extends Error {
  constructor(
    readonly why: 'unavailable' | 'failed' | 'restart' | 'busy' = 'unavailable',
    readonly reason?: WindowReadFailure,
    readonly readCause?: string,
  ) {
    super(
      (why === 'restart'
        ? 'The window’s record could not be read. Restart BroCrew to try again.'
        : 'The window’s record could not be read. Please try again.') +
        (reason === undefined ? '' : ` (${reason})`) +
        (readCause === undefined ? '' : ` Cause: ${readCause}`),
    )
  }
}

/**
 * Why the worker did not serve a window read: every caller permit was held; the writer moved under
 * both tries, or could not be sampled; the worker's read failed; the worker is gone; or it needs
 * a restart. The failed read is reported to its caller.
 */
type WindowReadMiss =
  | 'callers-full'
  | 'writer-moved'
  | 'writer-unsampled'
  | 'worker-read-failed'
  | 'worker-busy'
  | 'worker-gone'
  | 'worker-needs-restart'

/** A window read the worker did not serve, and why; any other refusal stands. */
class WindowReadMissed extends WindowReadUnavailable {
  constructor(
    readonly missed: WindowReadMiss,
    cause?: string,
  ) {
    super(missed === 'worker-needs-restart' ? 'restart' : 'unavailable', undefined, cause)
  }
}

/**
 * What a failed wait for the worker says: a miss, or the error itself when it is no refusal.
 * ⛔ A caller's own abort is no miss: it stands.
 */
function whyTheWorkerMissed(error: unknown, signal: AbortSignal | undefined): unknown {
  if (signal?.aborted === true || !(error instanceof WindowReadUnavailable)) return error
  if (error.why === 'restart') return new WindowReadMissed('worker-needs-restart', error.message)
  if (error.why === 'busy') return new WindowReadMissed('worker-busy', error.message)
  return new WindowReadMissed(
    error.why === 'failed' ? 'worker-read-failed' : 'worker-gone',
    error.message,
  )
}

/**
 * How long a failed read is remembered
 * before the worker is asked again at the same writer stamp: doubled after each further failure
 * there, up to the most. A write that moves the stamp asks again at once.
 */
const A_FAILED_WINDOW_READ_WAITS_MS = 1_000

const A_FAILED_WINDOW_READ_WAITS_AT_MOST_MS = 30_000
/**
 * The worker's misses remembered at a stamp: a read that failed there. A busy worker is asked
 * again by the next caller, and a gone one is its lifetime's to restart.
 */
const REMEMBERED_WINDOW_READ_MISSES: ReadonlySet<WindowReadMiss> = new Set<WindowReadMiss>([
  'worker-read-failed',
])

export {
  A_FAILED_WINDOW_READ_WAITS_AT_MOST_MS,
  A_FAILED_WINDOW_READ_WAITS_MS,
  REMEMBERED_WINDOW_READ_MISSES,
  whyTheWorkerMissed,
  WindowReadMissed,
}
