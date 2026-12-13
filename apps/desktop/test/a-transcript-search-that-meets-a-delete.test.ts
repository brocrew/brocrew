import { expect, it, vi } from 'vitest'
import { searchPastWork } from '../src/main/db/past-work-search'
import { WorkSearch } from '../src/main/runtime/work-search'
import type { PastWorkSource } from '../src/shared/past-work-search'
import { archivedInMemory } from '../src/main/archived-file'
import { world } from './profile-past-work-search-fixtures'

it('keeps the other transcript hits when one found conversation is deleted while the search runs', async () => {
  const w = world()
  const caller = 'transcript-caller'
  const kept = 'transcript-kept'
  const gone = 'transcript-gone'
  for (const id of [caller, kept, gone]) w.create(id)
  w.append(kept, { type: 'user_turn', text: 'emberquartz in the kept one' })
  w.append(gone, { type: 'user_turn', text: 'emberquartz in the deleted one' })
  let deleteDuringTheRead = false
  const reader = vi.fn(async (source: PastWorkSource, as: string, words: string) => {
    const found = searchPastWork(w.db, w.store, as, words, source)
    // The person deletes one conversation in another window while the worker answers.
    if (deleteDuringTheRead) w.store.deleteTheTree([gone])
    return found
  })
  const search = new WorkSearch(
    { store: w.store, pastWorkSearchReader: { read: reader } },
    { closed: false },
    archivedInMemory(),
  )
  // Control: both are found when nothing changes.
  expect(
    await search.searchPastWork(caller, 'emberquartz', undefined, undefined, {}),
  ).toMatchObject({
    ok: true,
    hits: expect.arrayContaining([
      expect.objectContaining({ conversation: kept }),
      expect.objectContaining({ conversation: gone }),
    ]),
  })
  deleteDuringTheRead = true
  const page = await search.searchPastWork(caller, 'emberquartz', undefined, undefined, {})
  expect(w.store.conversationBinding(gone)).toBeNull()
  expect(page).toMatchObject({ ok: true, hits: [expect.objectContaining({ conversation: kept })] })
})
