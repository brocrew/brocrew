import type { BrowserContext } from 'playwright-core'

/**
 * Ends when this Chrome does. When Chrome goes away, Playwright settles the calls waiting on its
 * main connection, but never those on a side session, so each of them is waited for with this.
 */
export function endOf(context: BrowserContext): AbortSignal {
  const ended = new AbortController()
  context.once('close', () => ended.abort(new Error('Chrome closed')))
  return ended.signal
}
export function untilAbort<T>(
  work: Promise<T>,
  signal: AbortSignal,
  onLate?: (value: T) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    void work.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        if (signal.aborted) onLate?.(value)
        else resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      },
    )
  })
}
