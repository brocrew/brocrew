import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoginKeeper } from '../src/main/runtime/host-split/login-keeper'

/**
 * A running Claude process never refreshes the access token it was started with. So a little before
 * the login ends, at a moment when no Claude turn is running, the login is renewed, and the
 * conversations that are idle take the new one at their next send. The keeper is the timing half.
 */
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const START = Date.UTC(2026, 11, 18, 6, 0, 0)

let busy = false
let ends = START + 8 * HOUR
const lines: string[] = []
let renewals = 0

const keep = {
  ends: async () => ends,
  renewEarly: async () => {
    renewals++
    ends += 8 * HOUR
    return `renewed ${renewals}`
  },
}
const host = {
  busy: () => busy,
  withProviderLaunch: <T>(_what: string, run: () => Promise<T>) => run(),
  now: () => Date.now(),
  log: (line: string) => lines.push(line),
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
  busy = false
  ends = START + 8 * HOUR
  lines.length = 0
  renewals = 0
})
afterEach(() => vi.useRealTimers())

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('the login is renewed a little before it ends', () => {
  it('not earlier than ten minutes before, and once at the first quiet moment after', async () => {
    const keeper = new LoginKeeper(host)
    keeper.watch(keep)
    await pass(8 * HOUR - 11 * MINUTE)
    expect(renewals).toBe(0)
    await pass(2 * MINUTE)
    expect(renewals).toBe(1)
    expect(lines).toEqual(['renewed 1'])
    keeper.stop()
  })

  it('waits while a Claude turn is running, and goes at the first minute it is not', async () => {
    busy = true
    const keeper = new LoginKeeper(host)
    keeper.watch(keep)
    await pass(8 * HOUR - 4 * MINUTE)
    expect(renewals).toBe(0)
    busy = false
    await pass(MINUTE)
    expect(renewals).toBe(1)
    keeper.stop()
  })

  it('gives up on an end it found no quiet moment for, and keeps watching', async () => {
    busy = true
    const keeper = new LoginKeeper(host)
    keeper.watch(keep)
    await pass(8 * HOUR + 10 * MINUTE)
    busy = false
    await pass(30 * MINUTE)
    expect(renewals).toBe(0)
    keeper.stop()
  })

  it('then watches the new end, so a login is kept across the day', async () => {
    const keeper = new LoginKeeper(host)
    keeper.watch(keep)
    await pass(16 * HOUR - 5 * MINUTE)
    expect(renewals).toBe(2)
    keeper.stop()
  })

  it('tries a login it could not renew again, but not within five minutes', async () => {
    const miss = vi.fn(async () => 'not renewed')
    const keeper = new LoginKeeper(host)
    keeper.watch({ ends: async () => ends, renewEarly: miss })
    await pass(8 * HOUR - 9 * MINUTE)
    expect(miss).toHaveBeenCalledTimes(1)
    await pass(3 * MINUTE)
    expect(miss).toHaveBeenCalledTimes(1)
    await pass(2 * MINUTE)
    expect(miss).toHaveBeenCalledTimes(2)
    keeper.stop()
  })

  it('watches once however many launches ask, and stops when told to', async () => {
    const keeper = new LoginKeeper(host)
    keeper.watch(keep)
    keeper.watch(keep)
    keeper.stop()
    await pass(9 * HOUR)
    expect(renewals).toBe(0)
  })
})
