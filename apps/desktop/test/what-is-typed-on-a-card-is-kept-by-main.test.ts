import { expect, it } from 'vitest'
import { restoreSavedDrafts, savedDraftsFrom } from '../src/main/saved-drafts'

// What a person has typed on a question or to-do card is saved among the unsent drafts, in slots of
// its own. Fictional request ids and words.
const CARDS = [
  { slot: 'card:answer:req_fictional', text: '[["answer","Half an answer"]]', attached: [] },
  { slot: 'card:note:req_other', text: 'Half a note', attached: [] },
]

it('main keeps a card’s slot, as it is handed over and as it is read back at launch', async () => {
  expect(savedDraftsFrom({ drafts: CARDS }).drafts).toEqual(CARDS)
  // A card's slot is no conversation's: it waits for the window to see what became of its request.
  const restored = await restoreSavedDrafts({ drafts: CARDS }, { exists: () => false })
  expect(restored.drafts).toEqual(CARDS)
})

it('a slot that only starts like a card’s is dropped', () => {
  const odd = ['card:', 'card:answer:', 'card:other:req_fictional'].map((slot) => ({
    slot,
    text: 'words',
    attached: [],
  }))
  expect(savedDraftsFrom({ drafts: odd }).drafts).toEqual([])
})
