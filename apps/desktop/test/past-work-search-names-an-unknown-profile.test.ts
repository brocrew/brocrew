import { expect, it } from 'vitest'
import { searchPastWork } from '../src/main/db/past-work-search'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import { WorkSearch } from '../src/main/runtime/work-search'
import { archivedInMemory } from '../src/main/archived-file'
import { world } from './profile-past-work-search-fixtures'

/**
 * search_work refuses a profile nobody has, so the caller learns its filter was wrong. A
 * transcript-only search_past_work with the same profile must not answer "No transcript matches"
 * and "End of this search" as if that profile's records had been read and held nothing.
 */
it('search_past_work and search_work agree on a profile name that matches no profile', async () => {
  const w = world()
  const caller = 'fictional-caller'
  w.create(caller)
  w.create('fictional-holder')
  w.append('fictional-holder', { type: 'assistant_message', text: 'lanternquartz found' })
  const words = 'lanternquartz'
  const unknown = 'fictional-reeder'
  // The route the tool takes: the host's search over the worker's reader.
  const search = new WorkSearch(
    {
      store: w.store,
      pastWorkSearchReader: {
        read: async (source, as, said) => searchPastWork(w.db, w.store, as, said, source),
      },
    },
    { closed: false },
    archivedInMemory(),
  )

  // The words are there under the real profile.
  expect(
    await search.searchPastWork(caller, words, 'fictional-reader', undefined, {}),
  ).toMatchObject({ ok: true, hits: [{ conversation: 'fictional-holder' }] })

  const engine = new WorkSearchEngine(w.file)
  let work
  try {
    work = engine.read(caller, { words, profile: unknown })
  } finally {
    engine.close()
  }
  expect(work).toEqual({ ok: false, reason: 'invalid' })

  expect(await search.searchPastWork(caller, words, unknown, undefined, {})).toEqual(work)
})
