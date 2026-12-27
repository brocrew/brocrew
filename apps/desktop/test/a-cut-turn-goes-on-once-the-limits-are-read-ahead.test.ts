import { setImmediate as afterIO } from 'node:timers/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { THE_LIMITS_ARE_WAITED_FOR_AT_MOST_MS } from '../src/main/runtime/host-split/startup-after-restart'
import {
  CUT,
  SOON,
  aGate,
  aTurnRunsIn,
  askedFor,
  continuations,
  installCutFixture,
  ledger,
  now,
  settle,
  starts,
  waitFor,
  window,
} from './helpers/a-cut-turn-fixture'

/**
 * On a cold start of a large workspace, reading the provider limits in one go holds the main thread
 * for seconds. A turn that goes on by itself asks for them, so it waits until they were read ahead
 * in small steps; the conversation a person opens does not wait for that.
 */
installCutFixture()
afterEach(() => vi.useRealTimers())

it('opens the conversation at once, and goes on with its cut turn after the limits', async () => {
  const conversation = await aTurnRunsIn()
  await now.host.closeAll()
  const limitsAhead = aGate()
  starts(SOON, { limitsAhead }, true)
  const reads = vi.spyOn(now.store, 'providerLimitsSeen')

  await now.host.look(conversation, window, false)
  await settle()
  expect(reads).not.toHaveBeenCalled()
  expect(askedFor(now, conversation)).toBe(0)

  limitsAhead.open()
  await waitFor(() => continuations(conversation).length === 1, 'the cut turn to go on')
  expect(askedFor(now, conversation)).toBe(1)
})

it('starts nothing when the app is closed before the limits are read', async () => {
  const conversation = await aTurnRunsIn()
  await now.host.closeAll()
  const limitsAhead = aGate()
  starts(SOON, { limitsAhead }, true)
  await now.host.look(conversation, window, false)
  await now.host.closeAll()
  limitsAhead.open()
  await settle()
  expect(askedFor(now, conversation)).toBe(0)

  starts(CUT + 10 * 60_000, {}, true)
  await waitFor(() => continuations(conversation).length === 1, 'the cut turn to go on')
})

it("takes a person's message meanwhile without reading the limits in one go", async () => {
  const conversation = await aTurnRunsIn()
  await now.host.closeAll()
  const limitsAhead = aGate()
  starts(SOON, { limitsAhead }, true)
  const reads = vi.spyOn(now.store, 'providerLimitsSeen')
  await now.host.look(conversation, window, false)
  await now.host.send(conversation, 'go on, but smaller', window)
  await waitFor(
    () =>
      ledger(conversation).some(
        (one) => one.type === 'user_turn' && one.text === 'go on, but smaller',
      ),
    'the message to go in',
  )
  expect(reads).not.toHaveBeenCalled()

  limitsAhead.open()
  await settle()
  expect(continuations(conversation)).toEqual([])
})

it('goes on without the limits when reading them never ends', async () => {
  const conversation = await aTurnRunsIn()
  await now.host.closeAll()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  starts(SOON, { limitsAhead: aGate() }, true)
  await now.host.look(conversation, window, false)
  await now.host.listConversations()
  for (let turn = 0; turn < 20; turn += 1) await afterIO()
  vi.advanceTimersByTime(THE_LIMITS_ARE_WAITED_FOR_AT_MOST_MS - 1)
  for (let turn = 0; turn < 5; turn += 1) await afterIO()
  expect(askedFor(now, conversation)).toBe(0)
  vi.advanceTimersByTime(1)
  vi.useRealTimers()
  await waitFor(() => continuations(conversation).length === 1, 'the cut turn to go on')
})
