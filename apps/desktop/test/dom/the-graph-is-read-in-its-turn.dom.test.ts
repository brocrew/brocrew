import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeStatesMessage } from '../../src/shared/runtime-ipc'
import { conv, readingOf } from './forest-fixture'
import { aConversationsGraph, theTeamGraph } from './graphs-of-the-screen'
import type { Mounted } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'

beforeEach(installRuntimeScreenFixture)
afterEach(() => {
  vi.useRealTimers()
  disposeRuntimeScreenFixture()
})

/**
 * With several agents at work their states and work move many times a second. The graph is read
 * again for them at most once a second, and for what a person chooses at once.
 */
const ROOT = 'fictional-source'
let found: string[] = [ROOT]
const reads = () => runtime.forestReading.mock.calls.length
/**
 * From here the test's clock is the only one, for the timers and for the time a read began. It goes
 * on from the page's own time, after a quiet second.
 */
async function theTestsClock(): Promise<void> {
  const now = performance.now()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  await vi.advanceTimersByTimeAsync(now + 1_000)
}
const cards = (m: Mounted) => m.all('team-forest')[0]!.querySelectorAll('.vue-flow__node').length

describe.each([
  ['Team', theTeamGraph],
  ['a conversation', aConversationsGraph],
] as const)('the Graph of %s while agents work', (_name, open) => {
  async function shown(): Promise<Mounted> {
    found = [ROOT]
    runtime.forestReading.mockImplementation(async (scope) =>
      readingOf(
        found.map((id) => conv(id, id === ROOT ? null : ROOT)),
        scope,
      ),
    )
    const m = await open()
    await expect.poll(() => cards(m)).toBe(1)
    await theTestsClock()
    return m
  }

  it('is read once for the changes of a second, with the last of them in it', async () => {
    const m = await shown()
    const before = reads()
    changed({ what: 'work' })
    await vi.advanceTimersByTimeAsync(0)
    expect(reads(), 'the first after a quiet while waited').toBe(before + 1)
    for (let at = 0; at < 18; at++) {
      changed({ what: at % 2 === 0 ? 'work' : 'conversations' })
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(reads()).toBe(before + 1)
    found = [ROOT, 'fictional-last']
    changed({ what: 'work' })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reads()).toBe(before + 2)
    vi.useRealTimers()
    await expect.poll(() => cards(m)).toBe(2)
  })

  it('is read at once for the time window a person chooses, also while a turn waits', async () => {
    const m = await shown()
    for (let at = 0; at < 2; at++) {
      changed({ what: 'work' })
      await vi.advanceTimersByTimeAsync(50)
    }
    const before = reads()
    m.q('forest-window-week').click()
    await vi.advanceTimersByTimeAsync(0)
    expect(reads()).toBe(before + 1)
    expect(runtime.forestReading.mock.calls.at(-1)![0]).toMatchObject({ window: 'week' })
  })
})

it('a conversation graph counts a file that was added at once', async () => {
  await aConversationsGraph()
  await expect.poll(reads).toBeGreaterThan(0)
  await theTestsClock()
  changed({ what: 'work' })
  await vi.advanceTimersByTimeAsync(50)
  const before = reads()
  changed({ what: 'files' })
  await vi.advanceTimersByTimeAsync(0)
  expect(reads()).toBe(before + 1)
})

it('the Team graph is not read for each state an agent announces', async () => {
  let announce!: (message: RuntimeStatesMessage) => void
  runtime.onStates.mockImplementation(((listener: typeof announce) => {
    announce = listener
    return () => {}
  }) as never)
  const m = await theTeamGraph()
  await expect.poll(() => m.all('team-forest').length).toBe(1)
  await expect.poll(reads).toBeGreaterThan(0)
  await theTestsClock()
  const before = reads()
  for (let seq = 1; seq <= 40; seq++) {
    announce({ moved: [], kept: [], published: { epoch: 'fictional' as never, seq } })
    await vi.advanceTimersByTimeAsync(50)
  }
  // Forty in two seconds.
  expect(reads() - before).toBeLessThanOrEqual(3)
})
