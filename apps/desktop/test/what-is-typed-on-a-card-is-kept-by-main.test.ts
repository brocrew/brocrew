import { expect, it, vi } from 'vitest'
import { createDraftWriter } from '../src/main/drafts-file'
import { restoreSavedDrafts, savedDraftsFrom, wholeOpenRequests } from '../src/main/saved-drafts'
import { draftsKeptBy } from './dom/draft-saves.fixture'
import type { SavedDrafts } from '../src/shared/saved-drafts'

// What a person has typed on a question or to-do card is saved among the unsent drafts, in slots of
// its own. At launch main drops the words of a request that is over. Fictional request ids.
const CARDS = [
  { slot: 'card:answer:req_fictional', text: '[["answer","Half an answer"]]', attached: [] },
  { slot: 'card:note:req_other', text: 'Half a note', attached: [] },
]
const walk = (requests: string[], rowsUnread = 0, ledgersSkipped?: number) => ({
  walk: 'every-conversation-that-routed' as const,
  ledgers: 1,
  rowsUnread,
  ...(ledgersSkipped === undefined ? {} : { ledgersSkipped }),
  rows: requests.map((requestId) => ({ requestId })),
})
const restored = async (open: ReadonlySet<string> | null) =>
  (await restoreSavedDrafts({ drafts: CARDS }, { exists: () => false, openRequests: () => open }))
    .drafts

it('main keeps a card’s slot as it is handed over', () => {
  expect(savedDraftsFrom({ drafts: CARDS }).drafts).toEqual(CARDS)
})

it('at launch the words come back even before main retires a closed card', async () => {
  expect(await restored(wholeOpenRequests(walk(['req_other'])))).toEqual(CARDS)
})

it.each([
  { hole: 'a row it could not read', walked: walk([], 1) },
  { hole: 'a conversation it skipped', walked: walk([], 0, 1) },
])('a read of what is open with $hole drops nothing', async ({ walked }) => {
  expect(wholeOpenRequests(walked)).toBeNull()
  expect(await restored(wholeOpenRequests(walked))).toEqual(CARDS)
})

it.each([
  { when: 'its request is over', open: new Set(['req_other']), gone: [[CARDS[0]!.slot]] },
  { when: 'every request is open', open: new Set(['req_fictional', 'req_other']), gone: [] },
  { when: 'what is open cannot be said', open: null, gone: [] },
])('a card’s words are removed from what is kept only when $when', async ({ open, gone }) => {
  const drop = vi.fn()
  const drafts = [...CARDS, { slot: 'session:sess_gone', text: 'Another draft', attached: [] }]
  await restoreSavedDrafts({ drafts }, { exists: () => false, openRequests: () => open, drop })
  expect(drop.mock.calls.map(([slots]) => slots)).toEqual(gone)
})

it('a failed read leaves the saved words available and retires no slots', async () => {
  const drop = vi.fn()
  const openRequests = vi.fn().mockRejectedValue(new Error('fictional worker unavailable'))
  const saved = await restoreSavedDrafts(
    { drafts: CARDS },
    { exists: () => false, openRequests, drop },
  )
  expect(saved.drafts).toEqual(CARDS)
  expect(drop).not.toHaveBeenCalled()
})

it('what is open is asked only about the requests whose cards have words', async () => {
  const openRequests = vi.fn(() => new Set<string>())
  const drafts = [...CARDS, { slot: 'new', text: 'A launcher draft', attached: [] }]
  await restoreSavedDrafts({ drafts }, { exists: () => true, openRequests })
  expect(openRequests.mock.calls).toEqual([[['req_fictional', 'req_other']]])
})

it('what is open is read only when a card’s words are among the drafts', async () => {
  const openRequests = vi.fn(() => new Set<string>())
  const drafts = [{ slot: 'new', text: 'A launcher draft', attached: [] }]
  await restoreSavedDrafts({ drafts }, { exists: () => true, openRequests })
  expect(openRequests).not.toHaveBeenCalled()
})

it('a slot that only starts like a card’s is dropped', () => {
  const odd = ['card:', 'card:answer:', 'card:other:req_fictional'].map((slot) => ({
    slot,
    text: 'words',
    attached: [],
  }))
  expect(savedDraftsFrom({ drafts: odd }).drafts).toEqual([])
})

/** Main's writer, and every book it kept. */
function aWriter() {
  const written: SavedDrafts[] = []
  const writer = createDraftWriter({
    open: true,
    read: () => null,
    persist: async (next) => {
      written.push(next)
      return 'saved'
    },
  })
  return { writer, written }
}

it('a window’s later save cannot bring back the words of a request that is over', async () => {
  const { writer, written } = aWriter()
  const composer = { slot: 'new', text: 'A launcher draft', attached: [] }
  await writer.write({ drafts: CARDS })
  await writer.retire([CARDS[0]!.slot])
  // Another window's save, still waiting while the first card's request ended.
  await writer.write({ drafts: [{ ...CARDS[0]!, text: 'Typed too late' }, CARDS[1]!, composer] })
  expect(draftsKeptBy(written)).toEqual([CARDS[1], composer])
})

it('…nor the words of a card the person closed, while a composer’s slot is never closed so', async () => {
  const { writer, written } = aWriter()
  const composer = { slot: 'new', text: 'A launcher draft', attached: [] }
  await writer.write({ drafts: [...CARDS, composer] })
  const closed = [CARDS[0]!.slot, composer.slot]
  await writer.write({ drafts: [], cleared: [closed[0]!], retired: closed })
  // Another window typed just before the card was closed, and its save lands after.
  await writer.write({ drafts: [{ ...CARDS[0]!, text: 'Typed too late' }, composer] })
  expect(draftsKeptBy(written)).toEqual([CARDS[1], composer])
})
