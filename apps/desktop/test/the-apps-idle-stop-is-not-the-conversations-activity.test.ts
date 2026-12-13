import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { HandleKeepingRuntime } from './helpers/handle-keeping-runtime'
import { RecordingSink, fixtureProviderConfig } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * Card 836 · a conversation finishes its turn and nothing happens in it after that. Some minutes
 * later the app stops its provider because it has been idle. That stop is the app's housekeeping,
 * not something the conversation did: the rail's order and "ago", and the "last active" the agent
 * tools report, all read the conversation's last activity, and must still read the end of its
 * turn. Real activity after the stop still moves them.
 */

/** A delay no other timer in the host uses, so the countdown can be found and run out by hand. */
const IDLE = 7_654_321
const TURN_A = 1_800_000_000_000
const TURN_B = TURN_A + 60_000
const AT_THE_STOP = TURN_A + 6 * 60_000
const NEXT_MESSAGE = TURN_A + 10 * 60_000

const settle = async (): Promise<void> => {
  for (let round = 0; round < 2; round++) {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

const until = async (holds: () => boolean, what: string): Promise<void> => {
  for (let round = 0; round < 100 && !holds(); round++) await settle()
  if (!holds()) throw new Error(`timed out waiting for ${what}`)
}

describe("card 836 · the app's idle stop is not a conversation's activity", () => {
  let clock = TURN_A
  const scratch = hostsOverAScratchDatabase('brobot2-836-', { now: () => clock })
  const window = new RecordingSink('webContents:1')
  let handles: FakeSessionHandle[]
  let issued: FakeProviderSessions
  let host: RuntimeHost
  let setTimeoutSpy: MockInstance<typeof setTimeout>

  beforeEach(() => {
    clock = TURN_A
    handles = []
    issued = new FakeProviderSessions()
    // Call-through: the host keeps real timers, and the test can find the idle countdown.
    setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    vi.spyOn(console, 'info').mockImplementation(() => {})
    host = scratch.host({
      createRuntime: (provider: Provider) => new HandleKeepingRuntime(provider, handles, issued),
      readProviderConfig: fixtureProviderConfig,
      now: () => clock,
      idleStopAfterMs: IDLE,
    })
  })

  afterEach(() => {
    setTimeoutSpy.mock.calls.forEach((call, index) => {
      if (call[1] === IDLE) {
        clearTimeout(setTimeoutSpy.mock.results[index]?.value as ReturnType<typeof setTimeout>)
      }
    })
    vi.restoreAllMocks()
  })

  /** The idle countdowns armed so far, in order, as the callbacks the host armed them with. */
  const countdowns = (): (() => void)[] =>
    setTimeoutSpy.mock.calls.flatMap((call) => (call[1] === IDLE ? [call[0] as () => void] : []))

  const aTurnEndsAt = async (at: number, text: string): Promise<string> => {
    clock = at
    const cwd = scratch.folder('brobot2-836-cwd-')
    const { sessionId } = await host.createSession(
      { provider: 'codex', cwd, approvalMode: 'auto' },
      window,
    )
    await host.send(sessionId, text, window)
    await until(() => scratch.store.recordedOne(sessionId)?.status === 'idle', 'the turn to end')
    await settle()
    return sessionId
  }

  const lastActive = (sessionId: string): number | undefined =>
    scratch.store.recordedOne(sessionId)?.updatedAt
  const newestFirst = (): string[] => scratch.store.recorded().map((row) => row.sessionId)

  it('keeps the end of its last turn as its last activity, and its place, after the app stops it', async () => {
    const a = await aTurnEndsAt(TURN_A, 'a short task')
    const b = await aTurnEndsAt(TURN_B, 'another short task')
    expect(lastActive(a)).toBe(TURN_A)
    expect(lastActive(b)).toBe(TURN_B)
    expect(newestFirst().slice(0, 2)).toEqual([b, a])

    // Nothing happens in A; the clock moves on, and A's idle countdown runs out.
    clock = AT_THE_STOP
    const forA = countdowns()[0]
    if (forA === undefined) throw new Error('no idle countdown was armed for A')
    forA()
    await until(() => handles[0]?.status() === 'ended', 'A to be stopped')
    await until(() => scratch.store.recordedOne(a)?.status === 'ended', 'A to read ended')
    await settle()

    expect(lastActive(a)).toBe(TURN_A)
    expect(newestFirst().slice(0, 2)).toEqual([b, a])
  })

  it('keeps an errored conversation errored, and its last activity, when its session ends', () => {
    clock = TURN_A
    const id = 'errored-then-ended'
    const cwd = scratch.folder('brobot2-836-errored-')
    scratch.store.create({ id, provider: 'codex', cwd, approvalMode: 'ask', profileId: id })
    scratch.store.append(id, 0, { type: 'status', state: 'errored' }, TURN_A)
    expect(scratch.store.recordedOne(id)?.status).toBe('errored')

    const ref = { provider: 'codex' as const, sessionId: 'thread-1', cwd, rotation: 0 }
    scratch.store.append(id, 1, { type: 'session', state: 'ended', ref }, AT_THE_STOP)

    expect(scratch.store.recordedOne(id)?.status).toBe('errored')
    expect(lastActive(id)).toBe(TURN_A)
  })

  it('still moves them for real activity after the stop', async () => {
    const a = await aTurnEndsAt(TURN_A, 'a short task')
    await aTurnEndsAt(TURN_B, 'another short task')
    clock = AT_THE_STOP
    countdowns()[0]?.()
    await until(() => scratch.store.recordedOne(a)?.status === 'ended', 'A to read ended')
    await settle()

    // A person writes to A again: its next message starts it, and the turn is real activity.
    clock = NEXT_MESSAGE
    await host.send(a, 'one more thing', window)
    await until(() => scratch.store.recordedOne(a)?.status === 'idle', 'the new turn to end')
    await settle()

    expect(lastActive(a)).toBe(NEXT_MESSAGE)
    expect(newestFirst()[0]).toBe(a)
  })
})
