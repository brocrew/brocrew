/**
 * Await p, but resolve after ms at the latest. Never rejects. For teardown, where a slow or
 * failing step must not block the rest. The timer is unref'd.
 */
export function withTimeout(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    if (typeof timer.unref === 'function') timer.unref()
    const done = (): void => {
      clearTimeout(timer)
      resolve()
    }
    p.then(done, done)
  })
}

/**
 * What {@link withDeadline} rejects with when the wait ran out. Its own class, so a caller can tell
 * work that was too slow, which the next ask may find answered, from work that failed.
 */
export class DidNotAnswerInTime extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DidNotAnswerInTime'
  }
}

export function didNotAnswerInTime(error: unknown): boolean {
  for (let one = error, depth = 0; one instanceof Error && depth < 8; depth += 1) {
    if (one instanceof DidNotAnswerInTime) return true
    one = one.cause
  }
  return false
}

/**
 * Await p, but reject with DidNotAnswerInTime after ms, for callers that must know it failed.
 * p is not cancelled; the caller still has to stop the work. The timer is unref'd.
 */
export function withDeadline<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new DidNotAnswerInTime(`${what} did not answer within ${ms}ms`)),
      ms,
    )
    if (typeof timer.unref === 'function') timer.unref()
    p.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

/** Throws if the signal has already fired, so a cancelled launch creates nothing more. */
export function assertNotCancelled(signal: AbortSignal | undefined, what: string): void {
  if (signal?.aborted === true) throw new Error(`${what} was cancelled before it started`)
}

/** A launch's cancel, wired to the teardown of what the launch has built. See {@link cancelWith}. */
export interface LaunchCancel {
  readonly cancelled: boolean
  /**
   * Call when the launch is over, however it ended. Otherwise the signal could later close a
   * live session's transport, which only SessionHandle.close may stop.
   */
  release(): void
}

/**
 * Runs tearDown at most once on abort, until release(), swallowing its failure. An already
 * aborted signal tears down at once, since its 'abort' listener would never fire.
 */
export function cancelWith(
  signal: AbortSignal | undefined,
  tearDown: () => Promise<void> | void,
): LaunchCancel {
  if (signal === undefined) return { cancelled: false, release: () => {} }
  const onAbort = (): void => {
    void (async () => tearDown())().catch(() => {
      // The caller already learns the launch failed; a teardown error would only add noise.
    })
  }
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })
  return {
    get cancelled(): boolean {
      return signal.aborted
    },
    release: () => signal.removeEventListener('abort', onAbort),
  }
}
