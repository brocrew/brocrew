import { expect, it } from 'vitest'
import type { HistoryWindow, RuntimeBridge } from '../src/shared/runtime-ipc'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { WINDOW_MAX_EVENTS } from '../src/renderer/src/lib/transcript-window'
import { createdSession } from './lib/created-session'
import { emptyStateReads } from './lib/listing-of'
import { deferred } from './helpers/test-timing'

const PAGE = WINDOW_MAX_EVENTS / 2
const NEWEST = 4 * PAGE - 1
const SESSION = 'sess_long'

const pageBefore = (end: number): HistoryWindow => ({
  entries: Array.from({ length: PAGE }, (_, index) => ({
    ordinal: end - PAGE + index,
    at: 1_800_000_000_000 + index,
    event: { type: 'assistant_message', text: `Note ${end - PAGE + index}` },
  })),
  from: end - PAGE,
  hasOlder: end > PAGE,
  turnAligned: true,
})

/** A long conversation at its end, holding two pages, with the page before them on its way. */
async function withAPageOnItsWay() {
  const land = deferred<void>()
  let pages = 0
  const bridge = {
    ...emptyStateReads(),
    onEvent: () => () => {},
    onLiveness: () => () => {},
    onChanged: () => () => {},
    look: async () => ({
      ...createdSession({ sessionId: SESSION }),
      history: pageBefore(NEWEST + 1),
      handover: 'recorded',
      cannotTakeAMessage: null,
    }),
    earlierHistory: async ({ before }: { before: number }) => {
      if (++pages === 2) await land.promise
      return pageBefore(before)
    },
  }
  const store = createSessionStore(bridge as unknown as RuntimeBridge)
  await store.look(SESSION)
  await store.loadOlder(SESSION)
  const window = () => store.get(SESSION)!.window
  expect(window().entries).toHaveLength(WINDOW_MAX_EVENTS)
  expect(window().atTail).toBe(true)
  const loading = store.loadOlder(SESSION)
  return {
    store,
    newest: () => window().entries.at(-1)?.ordinal,
    lands: async () => {
      land.resolve()
      await loading
    },
  }
}

it('an older page that lands after a person went to the newest line leaves that line in place', async () => {
  const { store, newest, lands } = await withAPageOnItsWay()
  await store.jumpToLatest(SESSION)
  await lands()
  expect(newest()).toBe(NEWEST)
  // Asked for again, it comes.
  await store.loadOlder(SESSION)
  expect(store.get(SESSION)!.window.from).toBe(PAGE)
  store.dispose()
})

it('without that press it comes in, and the newest lines make room for it', async () => {
  const { store, newest, lands } = await withAPageOnItsWay()
  await lands()
  expect(newest()).toBeLessThan(NEWEST)
  store.dispose()
})
