import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WaitingCount } from '../src/main/runtime/waiting-count'

// Card 1484: a new conversation moves the person's queue three or four times in under a second, and
// each move earned one more read of the incidents in the window worker, which answers one heavy read
// at a time. The count is read at once for a move, and a burst after it is read once, when it is quiet.
describe('the Dock count reads a burst of moves once', () => {
  const READ_MS = 250
  const reads: number[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    reads.length = 0
  })
  afterEach(() => vi.useRealTimers())

  const aSlowRead = () =>
    vi.fn(() => {
      reads.push(Date.now())
      return new Promise<number>((resolve) => setTimeout(() => resolve(1), READ_MS))
    })

  it('reads a lone move at once', async () => {
    const read = aSlowRead()
    const count = new WaitingCount(read, vi.fn())
    count.tell()
    await vi.advanceTimersByTimeAsync(READ_MS + 1_000)
    count.mayHaveMoved()
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledTimes(2)
    count.close()
  })

  it('reads moves across several loop turns during a slow read once more, not once each', async () => {
    const read = aSlowRead()
    const count = new WaitingCount(read, vi.fn())
    count.tell()
    for (let move = 0; move < 8; move++) {
      await vi.advanceTimersByTimeAsync(100)
      count.mayHaveMoved()
    }
    await vi.advanceTimersByTimeAsync(3_000)
    expect(read).toHaveBeenCalledTimes(2)
    count.close()
  })

  it('still reads while moves never stop', async () => {
    const read = aSlowRead()
    const count = new WaitingCount(read, vi.fn())
    count.tell()
    for (let move = 0; move < 50; move++) {
      await vi.advanceTimersByTimeAsync(100)
      count.mayHaveMoved()
    }
    // Five seconds of steady moves: a read now and then, never one only after they stop.
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(4)
    expect(read.mock.calls.length).toBeLessThanOrEqual(6)
    count.close()
  })
})
