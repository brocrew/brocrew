import { z } from 'zod'

export const WINDOW_CHECKPOINT_FIRST_MS = 0
export const WINDOW_CHECKPOINT_EVERY_MS = 10 * 60_000

export const WINDOW_READ_BOUNDS = {
  pending: 16,
  callers: 16,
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

/** `busy`: the worker already has the most reads pending it allows; `failed`: its read failed. */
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

type WindowReadMiss =
  | 'writer-moved'
  | 'writer-unsampled'
  | 'worker-read-failed'
  | 'worker-busy'
  | 'worker-gone'
  | 'worker-needs-restart'

class WindowReadMissed extends WindowReadUnavailable {
  constructor(
    readonly missed: WindowReadMiss,
    cause?: string,
  ) {
    super(missed === 'worker-needs-restart' ? 'restart' : 'unavailable', undefined, cause)
  }
}

/** A full reader is still healthy; callers may not replace that read with a main-thread fold. */
export function windowReadWasBusy(error: unknown): boolean {
  return (
    error instanceof WindowReadUnavailable &&
    (error.why === 'busy' || (error instanceof WindowReadMissed && error.missed === 'worker-busy'))
  )
}

/**
 * A caller's own abort, or any other error, is returned unchanged: an abort is not a worker miss.
 */
function whyTheWorkerMissed(error: unknown, signal: AbortSignal | undefined): unknown {
  if (signal?.aborted === true || !(error instanceof WindowReadUnavailable)) return error
  // The worker's own cause, not its message: the message would repeat the headline.
  const cause = error.readCause ?? error.reason
  if (error.why === 'restart') return new WindowReadMissed('worker-needs-restart', cause)
  if (error.why === 'busy') return new WindowReadMissed('worker-busy', cause)
  return new WindowReadMissed(error.why === 'failed' ? 'worker-read-failed' : 'worker-gone', cause)
}

/**
 * How long a failed read is remembered
 * before the worker is asked again at the same writer stamp: doubled after each further failure
 * there, up to the most. A write that moves the stamp asks again at once.
 */
const A_FAILED_WINDOW_READ_WAITS_MS = 1_000

const A_FAILED_WINDOW_READ_WAITS_AT_MOST_MS = 30_000
/**
 * Only a failed read is remembered at a writer stamp; a busy miss is not, so the next caller asks
 * again.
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
