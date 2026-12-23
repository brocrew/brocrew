import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { WAITING_COUNT_SPACING_MS, WaitingCount } from '../src/main/runtime/waiting-count'
import { aServiceWorld, callAs } from './helpers/a-service-world'

// Card 1676: a turn's start and queued words can add nothing to the count. In a conversation with
// nothing on it they change nothing, so while they keep coming it is read once in a while, and
// always after the last. Everything else reads at once.
beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(() => vi.useRealTimers())

const aTurnOfTheLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** A count that has been told once and has read nothing for longer than the spacing. */
function quietCount() {
  const world = { waiting: 0 }
  const read = vi.fn(() => world.waiting)
  const told: number[] = []
  const count = new WaitingCount(read, (now) => told.push(now))
  count.tell()
  vi.advanceTimersByTime(WAITING_COUNT_SPACING_MS)
  read.mockClear()
  return { world, read, told, count }
}

it('reads the first at once, many more only once, and always after the last', async () => {
  const { world, read, told, count } = quietCount()
  count.mayHaveMoved('spaced')
  await aTurnOfTheLoop()
  expect(read).toHaveBeenCalledTimes(1)

  for (let change = 1; change <= 20; change++) {
    world.waiting = change
    count.mayHaveMoved('spaced')
    await aTurnOfTheLoop()
    vi.advanceTimersByTime(500)
  }
  expect(read).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(WAITING_COUNT_SPACING_MS - 20 * 500)
  expect(read).toHaveBeenCalledTimes(2)
  expect(told.at(-1)).toBe(20)

  vi.advanceTimersByTime(10 * WAITING_COUNT_SPACING_MS)
  expect(read).toHaveBeenCalledTimes(2)
  count.close()
})

it('an immediate move reads at once, and that read covers the one that waited', async () => {
  const { world, read, told, count } = quietCount()
  count.mayHaveMoved('spaced')
  await aTurnOfTheLoop()
  count.mayHaveMoved('spaced')
  world.waiting = 1
  count.mayHaveMoved()
  await aTurnOfTheLoop()
  expect(read).toHaveBeenCalledTimes(2)
  expect(told.at(-1)).toBe(1)
  vi.advanceTimersByTime(2 * WAITING_COUNT_SPACING_MS)
  expect(read).toHaveBeenCalledTimes(2)
  count.close()
})

it('reads again, without waiting, for a change that comes while a read is on its way', async () => {
  let answer!: (waiting: number) => void
  const read = vi.fn(() => new Promise<number>((resolve) => (answer = resolve)))
  const told: number[] = []
  const count = new WaitingCount(read, (now) => told.push(now))
  count.tell()
  count.mayHaveMoved('spaced')
  await aTurnOfTheLoop()
  answer(1)
  await aTurnOfTheLoop()
  expect(told).toEqual([1])
  expect(read).toHaveBeenCalledTimes(2)
  answer(0)
  await aTurnOfTheLoop()
  expect(told).toEqual([1, 0])
  count.close()
})

it('a failed read starts no wait, so the next change of any kind reads at once', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  let failures = 0
  let waiting = 0
  const read = vi.fn(() =>
    failures-- > 0 ? Promise.reject(new Error('fictional worker gone')) : Promise.resolve(waiting),
  )
  const told: number[] = []
  const count = new WaitingCount(read, (now) => told.push(now))
  count.tell()
  for (let turn = 0; turn < 3; turn++) await aTurnOfTheLoop()
  // Something is added, and both tries at reading it fail.
  waiting = 1
  failures = 2
  count.mayHaveMoved()
  for (let turn = 0; turn < 6; turn++) await aTurnOfTheLoop()
  expect(told).toEqual([0])
  count.mayHaveMoved('spaced')
  for (let turn = 0; turn < 3; turn++) await aTurnOfTheLoop()
  expect(told).toEqual([0, 1])
  count.close()
  vi.restoreAllMocks()
})

it('reads nothing once closed', async () => {
  const { read, count } = quietCount()
  count.mayHaveMoved('spaced')
  await aTurnOfTheLoop()
  count.mayHaveMoved('spaced')
  count.close()
  vi.advanceTimersByTime(2 * WAITING_COUNT_SPACING_MS)
  expect(read).toHaveBeenCalledTimes(1)
})

it('an agent’s turns: each start waits, each end is counted at once', async () => {
  vi.useRealTimers()
  const world = aServiceWorld({ holderReminders: 'declined' })
  // The count is composed inside the window worker's incidents read, as in the app.
  const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
  let reads = 0
  /** Long enough for every read a change asked for at once to have been made. */
  const settled = async () => {
    for (let wait = 0; wait < 12; wait++) await new Promise((resolve) => setTimeout(resolve, 4))
  }
  try {
    world.anAgent('giver', 'normal')
    world.anAgent('worker', 'normal', 'codex')
    const host = world.aHost({
      windowReader: {
        read: async (query) => {
          if (query.kind === 'incidents') reads++
          return engine.read(query)
        },
        close: async () => {},
      },
      windowWriterStamp: windowWriterSampler(world.db, () => true),
      limitsWriterStamp: limitsWriterSampler(world.db, () => true),
      // A window hears each state; without one, every provider reading looks like a change.
      statesMoved: () => undefined,
    })
    const { sessionId: giver } = await host.createSession(
      { provider: 'claude', profileId: 'giver', cwd: world.folder, approvalMode: 'auto' },
      world.window,
    )
    const given = await world.gives(host, giver, 'worker')
    if (!given.ok) throw new Error('refused')
    await vi.waitFor(() => expect(world.handleOf('worker').status()).toBe('idle'))
    await settled()
    host.tellTheWaitingCount()
    await settled()
    reads = 0
    for (let turn = 0; turn < 3; turn++) {
      let end!: () => void
      world.turnsWait = new Promise<void>((resolve) => (end = resolve))
      await callAs(host, giver, 'message_agent', { agent: given.owner, text: 'Fictional note.' })
      await vi.waitFor(() => expect(world.handleOf('worker').status()).toBe('working'))
      await settled()
      expect(reads).toBe(turn)
      end()
      await vi.waitFor(() => expect(world.handleOf('worker').status()).toBe('idle'))
      await settled()
      expect(reads).toBe(turn + 1)
    }
    await host.closeAll()
  } finally {
    engine.close()
    await world.cleanUp()
  }
})
