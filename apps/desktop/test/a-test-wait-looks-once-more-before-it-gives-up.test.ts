import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pollUntil, waitsOnEvents } from './helpers/test-timing'

/**
 * Card 1584: a wait that counts a clock checked the clock before it looked at what it waits for, so
 * a stall that carried the clock past the limit made it fail with the thing already there. A runner
 * that stalls for seconds does that (the hosted Windows runs). The wait looks once more first.
 */
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('passes when a stall carries the clock past the limit with the thing already there', async () => {
  let there = false
  // The stall: the thing happens, and the clock is a minute on by the time the wait wakes.
  setTimeout(() => {
    there = true
    vi.setSystemTime(Date.now() + 60_000)
  }, 5)
  const waiting = pollUntil(() => there, 'the thing', { intervalMs: 10, timeoutMs: 1_000 })
  await vi.advanceTimersByTimeAsync(20)
  await expect(waiting).resolves.toBeUndefined()
})

it('passes when the thing happens during the last pause of a counted wait', async () => {
  let there = false
  setTimeout(() => {
    there = true
  }, 25)
  const waiting = pollUntil(() => there, 'the thing', { intervalMs: 10, attempts: 3 })
  await vi.advanceTimersByTimeAsync(40)
  await expect(waiting).resolves.toBeUndefined()
})

it('still fails, naming what it waited for, when the thing never comes', async () => {
  const counted = pollUntil(() => false, 'the counted thing', { intervalMs: 10, attempts: 3 })
  const timed = pollUntil(() => false, 'the timed thing', { intervalMs: 10, timeoutMs: 50 })
  const both = Promise.allSettled([counted, timed])
  await vi.advanceTimersByTimeAsync(100)
  const [one, two] = await both
  expect(one).toMatchObject({
    status: 'rejected',
    reason: { message: 'timed out waiting for the counted thing' },
  })
  expect(two).toMatchObject({
    status: 'rejected',
    reason: { message: 'timed out waiting for the timed thing' },
  })
})

it('an event wait ends when something happens, however far a stall carried the clock', async () => {
  const { waitFor, somethingHappened } = waitsOnEvents(1_000)
  let there = false
  const waiting = waitFor(() => there, 'the thing')
  there = true
  vi.setSystemTime(Date.now() + 60_000)
  somethingHappened()
  await expect(waiting).resolves.toBeUndefined()
})

it('an event wait ends at once when the thing is already there, and names what never came', async () => {
  const { waitFor } = waitsOnEvents(1_000)
  await expect(waitFor(() => true, 'the thing')).resolves.toBeUndefined()
  const never = waitFor(() => false, 'the thing that never came')
  const outcome = expect(never).rejects.toThrow('timed out waiting for the thing that never came')
  await vi.advanceTimersByTimeAsync(1_000)
  await outcome
})

it('waits on an asynchronous predicate, and reads a lazy message only when it gives up', async () => {
  let looks = 0
  const asked = vi.fn(() => 'the late thing')
  const arrives = pollUntil(async () => ++looks === 3, asked, { intervalMs: 10, attempts: 5 })
  await vi.advanceTimersByTimeAsync(30)
  await expect(arrives).resolves.toBeUndefined()
  expect(asked).not.toHaveBeenCalled()

  const never = pollUntil(async () => false, asked, { intervalMs: 10, attempts: 2 })
  const outcome = expect(never).rejects.toThrow('timed out waiting for the late thing')
  await vi.advanceTimersByTimeAsync(30)
  await outcome
  expect(asked).toHaveBeenCalledTimes(1)
})

it('an event wait looks once more when its limit runs out, so a missed wake-up is not a time-out', async () => {
  const { waitFor } = waitsOnEvents(1_000)
  let there = false
  const waiting = waitFor(() => there, 'the thing')
  // The thing happens, but nothing says so: no one calls somethingHappened().
  there = true
  await vi.advanceTimersByTimeAsync(1_000)
  await expect(waiting).resolves.toBeUndefined()
})

it('an event wait whose predicate throws at its limit rejects with that error, not an uncaught one', async () => {
  const { waitFor } = waitsOnEvents(1_000)
  let looks = 0
  const waiting = waitFor(() => {
    if (++looks > 1) throw new Error('the predicate broke')
    return false
  }, 'the thing')
  const outcome = expect(waiting).rejects.toThrow('the predicate broke')
  await vi.advanceTimersByTimeAsync(1_000)
  await outcome
})
