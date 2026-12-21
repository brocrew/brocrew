import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WaitingCount } from '../src/main/runtime/waiting-count'

// Card 1484: a new conversation moves the person's queue while the Dock count's incidents read is out,
// and the re-read that follows was asked the moment the first one ended, so it took the window worker
// just as the window's own list and commands arrived and they queued behind it. The re-read now waits.
describe('the Dock count reads again after the window has had its turn', () => {
  const READ_MS = 250
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const aSlowRead = () =>
    vi.fn(() => new Promise<number>((resolve) => setTimeout(() => resolve(1), READ_MS)))

  it('does not start the re-read of a move made during a read at the moment that read ends', async () => {
    const read = aSlowRead()
    const count = new WaitingCount(read, vi.fn())
    count.tell()
    await vi.advanceTimersByTimeAsync(100)
    count.mayHaveMoved()
    await vi.advanceTimersByTimeAsync(READ_MS + 300)
    // The first read ended 300 ms ago: the window's reads go first.
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read).toHaveBeenCalledTimes(2)
    count.close()
  })

  it('reads a move made while nothing is out at once, as before', async () => {
    const read = aSlowRead()
    const count = new WaitingCount(read, vi.fn())
    count.tell()
    await vi.advanceTimersByTimeAsync(READ_MS + 1_000)
    count.mayHaveMoved()
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledTimes(2)
    count.close()
  })

  it('still reads every second or so while moves never stop', async () => {
    const read = aSlowRead()
    const count = new WaitingCount(read, vi.fn())
    count.tell()
    for (let move = 0; move < 50; move++) {
      await vi.advanceTimersByTimeAsync(100)
      count.mayHaveMoved()
    }
    // Five seconds of steady moves: a read about every second, the badge never starves.
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(4)
    count.close()
  })
})
