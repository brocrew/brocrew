import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { followLaunchChanges } from '../src/renderer/src/phone/follow-launch-changes'
import { DEFAULT_PROFILE_ID, type ProvidersChangedMessage } from '../src/shared/runtime-ipc'
import { createModelLists } from './lib/model-lists-fixture'
import {
  ANOTHER_MODEL,
  KEY,
  MODEL,
  signedOut,
  SUBSCRIPTION,
  subscriptionBesideAKey,
  usable,
} from './lib/launch-choices-over-rows'

const A_SLOW_CHECK_MS = 8_000

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** Lists that were read once, for BroBot and for Fern, before every check began to take 8 s. */
async function readOnce(named: readonly string[] = [SUBSCRIPTION.id, KEY.id]) {
  let slow = false
  const quick = new Set<string>()
  const { read, stands, kept } = subscriptionBesideAKey((id) =>
    slow && !quick.has(id)
      ? new Promise((resolve) => setTimeout(resolve, A_SLOW_CHECK_MS))
      : undefined,
  )
  const asks = vi.fn(read)
  const lists = createModelLists(
    () =>
      ({ providerLaunchChoices: asks }) as unknown as ReturnType<
        Parameters<typeof createModelLists>[0]
      >,
  )
  for (const profile of [DEFAULT_PROFILE_ID, 'fern'])
    for (const connectionId of [undefined, ...named])
      await lists.read('claude', profile, { connectionId })
  slow = true
  let tell!: (message: ProvidersChangedMessage) => void
  followLaunchChanges({ onProvidersChanged: (heard) => ((tell = heard), () => undefined) }, lists)
  return {
    lists,
    stands,
    kept,
    quick,
    asks,
    moved: (what: ProvidersChangedMessage['what']) => tell({ what, provider: 'claude' }),
    /** Where each connection stands for an agent, and the model a conversation there starts on. */
    says: (profile = DEFAULT_PROFILE_ID) =>
      [SUBSCRIPTION, KEY].map(({ id }) => {
        const now = lists.readiness('claude', profile, id)
        return [
          now.state === 'pending' ? 'checking' : now.ready,
          lists.choices('claude', profile, id)?.defaultModel?.model,
        ]
      }),
  }
}
const nearlyAnswered = () => vi.advanceTimersByTimeAsync(A_SLOW_CHECK_MS - 1)
const answered = () => vi.advanceTimersByTimeAsync(2)

it('keeps everything usable through a check of 8 s when no sign-in has changed', async () => {
  const { moved, says } = await readOnce()
  moved('models')
  await nearlyAnswered()
  expect(says()).toEqual([
    [true, MODEL],
    [true, MODEL],
  ])
})

it('leaves only the sign-in in doubt after a switch, for every agent, and a key usable', async () => {
  const { moved, says } = await readOnce()
  moved('login')
  await nearlyAnswered()
  for (const profile of [DEFAULT_PROFILE_ID, 'fern'])
    expect(says(profile)).toEqual([
      ['checking', MODEL],
      [true, MODEL],
    ])
  await answered()
  expect(says()).toEqual([
    [true, MODEL],
    [true, MODEL],
  ])
})

it.each(['models', 'login'] as const)(
  'says a connection is no longer ready once the answer does (%s moved)',
  async (what) => {
    const { lists, moved, stands, says } = await readOnce()
    stands[SUBSCRIPTION.id] = signedOut
    moved(what)
    await nearlyAnswered()
    expect(says()[0]![0]).toBe(what === 'login' ? 'checking' : true)
    await answered()
    expect(lists.readiness('claude', DEFAULT_PROFILE_ID, SUBSCRIPTION.id)).toEqual({
      state: 'settled',
      ready: false,
      reason: signedOut.reason,
    })
    expect(says()[1]).toEqual([true, MODEL])
  },
)

it('doubts everything while the connections move, and a login that moves then frees no key', async () => {
  const { moved, says } = await readOnce()
  moved('connections')
  moved('login')
  await nearlyAnswered()
  expect(says().map(([ready]) => ready)).toEqual(['checking', 'checking'])
})

it('keeps the sign-in in doubt when a pick is kept while a switch is still being read', async () => {
  const { moved, says } = await readOnce()
  moved('login')
  moved('models')
  await nearlyAnswered()
  expect(says().map(([ready]) => ready)).toEqual(['checking', true])
})

it('starts on the model just picked, though a read from before the pick is still under way', async () => {
  const { lists, moved, kept } = await readOnce()
  const startsOn = (id: string) =>
    lists.choices('claude', DEFAULT_PROFILE_ID, id)?.list.lastPicked?.model
  moved('login')
  await vi.advanceTimersByTimeAsync(100)
  lists.picked({ provider: 'claude', connectionId: KEY.id, model: ANOTHER_MODEL, effort: null })
  kept.pick = ANOTHER_MODEL
  moved('models')
  for (const read of ['none', 'the one from before', 'the one after']) {
    expect(startsOn(KEY.id), `answered: ${read}`).toBe(ANOTHER_MODEL)
    await vi.advanceTimersByTimeAsync(A_SLOW_CHECK_MS)
  }
})

it('starts on no pick its list does not hold', async () => {
  const { lists } = await readOnce()
  lists.picked({ provider: 'claude', connectionId: KEY.id, model: 'fictional-gone', effort: null })
  expect(lists.choices('claude', DEFAULT_PROFILE_ID, KEY.id)?.list.lastPicked?.model).toBe(MODEL)
})

/** What a new conversation starts on where nobody names a connection. */
const theNextOne = (lists: ReturnType<typeof createModelLists>) => {
  const now = lists.choices('claude', DEFAULT_PROFILE_ID)
  return now?.ready ? [now.defaultConnectionId, now.list.lastPicked?.model] : 'not yet'
}

type Opened = Awaited<ReturnType<typeof readOnce>>
const recorded = ({ kept }: Opened) => Object.assign(kept, { pick: ANOTHER_MODEL, on: KEY.id })
const pickedOnTheKey = ({ lists }: Opened) =>
  lists.picked({ provider: 'claude', connectionId: KEY.id, model: ANOTHER_MODEL, effort: null })

/** A pick is announced before its reply in a conversation, and after it when one starts. */
const ORDERS = [
  ['announced before its reply', false],
  ['announced before its reply, during an older read', true],
  ['announced after its reply', false],
  ['announced after its reply, during an older read', true],
] as const
async function pickOnTheKey(opened: Opened, order: string, during: boolean) {
  if (during) {
    opened.moved('models')
    await vi.advanceTimersByTimeAsync(100)
  }
  const announce = () => {
    recorded(opened)
    opened.moved('models')
  }
  if (order.startsWith('announced before')) announce()
  await vi.advanceTimersByTimeAsync(1)
  pickedOnTheKey(opened)
  await vi.advanceTimersByTimeAsync(1)
  if (order.startsWith('announced after')) announce()
}

it.each(ORDERS)('moves to the connection just picked at once: %s', async (order, during) => {
  const opened = await readOnce()
  expect(theNextOne(opened.lists)).toEqual([SUBSCRIPTION.id, MODEL])
  await pickOnTheKey(opened, order, during)
  for (let second = 0; second <= 30; second++) {
    expect(theNextOne(opened.lists), `after ${second} s`).toEqual([KEY.id, ANOTHER_MODEL])
    await vi.advanceTimersByTimeAsync(1000)
  }
})

it.each(ORDERS)('waits for models not known here, and no longer: %s', async (order, during) => {
  const opened = await readOnce([SUBSCRIPTION.id])
  await pickOnTheKey(opened, order, during)
  const seen = new Set<string>()
  for (let second = 0; second <= 30; second++) {
    seen.add(JSON.stringify(theNextOne(opened.lists)))
    await vi.advanceTimersByTimeAsync(1000)
  }
  expect([...seen]).toEqual(['"not yet"', JSON.stringify([KEY.id, ANOTHER_MODEL])])
})

it('says where conversations start again when a pick was not recorded after all', async () => {
  const opened = await readOnce([SUBSCRIPTION.id])
  pickedOnTheKey(opened)
  expect(theNextOne(opened.lists)).toBe('not yet')
  await vi.advanceTimersByTimeAsync(2 * A_SLOW_CHECK_MS)
  expect(theNextOne(opened.lists)).toEqual([SUBSCRIPTION.id, MODEL])
})

it('stops checking a sign-in picked while only its own list was still being read', async () => {
  const { lists, moved, kept, quick } = await readOnce()
  Object.assign(kept, { on: KEY.id })
  quick.add(KEY.id)
  moved('models')
  await vi.advanceTimersByTimeAsync(A_SLOW_CHECK_MS)
  moved('login')
  await vi.advanceTimersByTimeAsync(100)
  expect(theNextOne(lists)).toEqual([KEY.id, MODEL])
  lists.picked({ provider: 'claude', connectionId: SUBSCRIPTION.id, model: MODEL, effort: null })
  kept.on = SUBSCRIPTION.id
  expect(theNextOne(lists)).toBe('not yet')
  await vi.advanceTimersByTimeAsync(2 * A_SLOW_CHECK_MS)
  expect(theNextOne(lists)).toEqual([SUBSCRIPTION.id, MODEL])
})

it('takes nothing known away where somebody only asks again', async () => {
  const { lists, stands, says } = await readOnce()
  const ask = (connectionId: string) =>
    lists.read('claude', DEFAULT_PROFILE_ID, { afresh: true, connectionId })
  const before = says()
  for (const { id } of [SUBSCRIPTION, KEY]) void ask(id)
  expect(says()).toEqual(before)
  stands[SUBSCRIPTION.id] = signedOut
  await vi.advanceTimersByTimeAsync(A_SLOW_CHECK_MS)
  expect(says()[0]).toEqual([false, MODEL])
  void ask(SUBSCRIPTION.id)
  expect(says()).toEqual([['checking', MODEL], before[1]])
  stands[SUBSCRIPTION.id] = usable
  await vi.advanceTimersByTimeAsync(A_SLOW_CHECK_MS)
  expect(says()).toEqual(before)
})

it.each(['usage', 'previous-account'] as const)(
  'keeps everything usable, and asks nothing, where %s is all that moved',
  async (what) => {
    const { moved, says, asks } = await readOnce()
    const before = says()
    asks.mockClear()
    moved(what)
    await vi.advanceTimersByTimeAsync(A_SLOW_CHECK_MS)
    expect(says()).toEqual(before)
    expect(asks).not.toHaveBeenCalled()
  },
)
