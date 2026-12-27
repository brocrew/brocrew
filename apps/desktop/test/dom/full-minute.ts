import { vi } from 'vitest'

/**
 * The list of conversations is read again with every full minute, whatever a test does. This stops
 * the date at the start of a minute before anything is mounted, so the next one is a minute away:
 * no read comes that the test did not ask for. `vi.useRealTimers()` ends it.
 */
export function standAtAFullMinute(): void {
  vi.useFakeTimers({ toFake: ['Date'], now: Math.floor(Date.now() / 60_000) * 60_000 })
}
