import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempHome } from '../../shared/test/remove-temp-home.js'

/**
 * Card 1592: a Windows runner refused the removal of a test's folder for longer than the blocking
 * retry waited, and the test failed on a folder it does not check. The removal waits with timers,
 * and a folder still held at the end is told to the log, not failed.
 */
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const refused = (): never => {
  throw Object.assign(new Error('EPERM, Permission denied'), { code: 'EPERM' })
}

it('removes the folder once a hold that lasts a few tries lets go', async () => {
  let held = 3
  const remove = vi.fn(() => {
    if (held-- > 0) refused()
  })
  const log = vi.fn()
  const done = removeTempHome('home', remove, log)
  await vi.advanceTimersByTimeAsync(1_000)
  await done
  expect(remove).toHaveBeenCalledTimes(4)
  expect(log).not.toHaveBeenCalled()
})

it('lets timers run while it waits, so a process that must exit can', async () => {
  const remove = vi.fn(refused)
  const done = removeTempHome('home', remove, vi.fn())
  let timerRan = false
  setTimeout(() => (timerRan = true), 50)
  await vi.advanceTimersByTimeAsync(60)
  expect(timerRan).toBe(true)
  await vi.advanceTimersByTimeAsync(10_000)
  await done
})

it('tells the log, and does not fail, when the folder is still held after the last try', async () => {
  const remove = vi.fn(refused)
  const log = vi.fn()
  const done = removeTempHome('home', remove, log)
  await vi.advanceTimersByTimeAsync(10_000)
  await expect(done).resolves.toBeUndefined()
  expect(remove).toHaveBeenCalledTimes(9)
  expect(log).toHaveBeenCalledOnce()
  expect(log.mock.calls[0]![0]).toContain('home')
  expect(log.mock.calls[0]![0]).toContain('EPERM')
})
