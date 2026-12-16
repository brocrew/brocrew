import { expect, it, vi } from 'vitest'
import { waitFor } from './helpers/session-persistence-fixture'

/**
 * The session-persistence wait ends when what it waits for happens. It used to give up after
 * 2,000 ms of wall-clock time, which a loaded hosted Windows runner outlasted (case 024, 16 Dec).
 */
it('waits for what it waits for, however long the machine takes', async () => {
  vi.useFakeTimers()
  try {
    let ready = false
    let failed: unknown
    const waited = waitFor(() => ready, 'something slow').catch((error: unknown) => {
      failed = error
    })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(failed).toBeUndefined()
    ready = true
    await vi.advanceTimersByTimeAsync(5)
    await waited
    expect(failed).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})
