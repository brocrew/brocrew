import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { keepTheWallsReadAhead, WALLS_AHEAD_REST_MS } from '../src/main/provider-walls-ahead'

/**
 * The provider limits are read ahead on the main thread for the delivery hold and a restart. Once
 * caught up, the read-ahead reads again only after something is written: an idle app reads
 * nothing, where it used to sample the wall watch every five seconds.
 */
let write: (() => void) | null
let stop: (() => void) | null
beforeEach(() => {
  vi.useFakeTimers()
  write = null
  stop = null
})
afterEach(() => {
  stop?.()
  vi.useRealTimers()
})

function readingAhead(answers: boolean[] = []) {
  const readAhead = vi.fn(() => answers.shift() ?? true)
  stop = keepTheWallsReadAhead(readAhead, (heard) => {
    write = heard
    return () => (write = null)
  })
  return readAhead
}

it('reads once at the start, then nothing while nothing is written', () => {
  const readAhead = readingAhead()
  vi.advanceTimersByTime(0)
  expect(readAhead).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(10 * 60_000)
  expect(readAhead).toHaveBeenCalledTimes(1)
})

it('reads again a rest after a write, once for writes that come together', () => {
  const readAhead = readingAhead()
  vi.advanceTimersByTime(0)
  write!()
  vi.advanceTimersByTime(1_000)
  write!()
  vi.advanceTimersByTime(WALLS_AHEAD_REST_MS - 1_001)
  expect(readAhead).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(readAhead).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(10 * 60_000)
  expect(readAhead).toHaveBeenCalledTimes(2)
})

it('reads on at once while a backlog is left, then rests', () => {
  const readAhead = readingAhead([false, false, true])
  // Each read that leaves a backlog sets the next for at once: a millisecond reaches each.
  vi.advanceTimersByTime(1)
  vi.advanceTimersByTime(1)
  vi.advanceTimersByTime(1)
  expect(readAhead).toHaveBeenCalledTimes(3)
  vi.advanceTimersByTime(60_000)
  expect(readAhead).toHaveBeenCalledTimes(3)
})

it('stops reading and listening when stopped', () => {
  const readAhead = readingAhead()
  vi.advanceTimersByTime(0)
  stop!()
  stop = null
  expect(write).toBeNull()
  vi.advanceTimersByTime(60_000)
  expect(readAhead).toHaveBeenCalledTimes(1)
})
