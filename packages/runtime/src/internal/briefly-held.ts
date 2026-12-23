/** The codes a file held briefly by another program gives, mostly antivirus and indexers on Windows. */
const BRIEFLY_HELD = new Set(['EBUSY', 'EPERM', 'EACCES'])

/** Whether `error` is one a file held briefly by another program gives. */
export function isBrieflyHeld(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code !== undefined && BRIEFLY_HELD.has(code)
}

/** The waits between tries: ten tries over about two seconds. */
export const RETRY_DELAYS_MS: readonly number[] = [50, 100, 150, 200, 250, 300, 300, 300, 350]

export interface RetryOptions {
  readonly delays?: readonly number[]
  readonly sleep?: (ms: number) => Promise<void>
}

export async function retrying<T>(op: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const delays = options.delays ?? RETRY_DELAYS_MS
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await op()
    } catch (error) {
      const wait = delays[attempt]
      if (wait === undefined || !isBrieflyHeld(error)) throw error
      await sleep(wait)
    }
  }
}

/** As `retrying`, for a step that cannot wait asynchronously. */
export function retryingSync<T>(op: () => T, remainingRetryMs?: () => number): T {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return op()
    } catch (error) {
      const wait = RETRY_DELAYS_MS[attempt]
      if (wait === undefined || !isBrieflyHeld(error)) throw error
      if (remainingRetryMs && wait >= remainingRetryMs()) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
      if (remainingRetryMs && remainingRetryMs() <= 0) throw error
    }
  }
}
