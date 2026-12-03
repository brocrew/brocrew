import { expect, it } from 'vitest'
import { readLibrary } from '../src/main/library/session-library'
import { world } from './profile-past-work-search-fixtures'

/**
 * All conversations reads what is typed, and the fields it searches, as work search reads them:
 * punctuation is a gap between words, so a straight apostrophe finds a curly one.
 */
it('All conversations reads punctuation as a gap between words, as work search does', async () => {
  const w = world()
  const titles: Record<string, string> = {
    'fictional-notes': 'Don’t lose the notes',
    'fictional-card': "Can't find it",
  }
  for (const [id, cwd] of [
    ['fictional-notes', '/work/notes'],
    ['fictional-card', '/work/card-842'],
  ] as const)
    w.store.create({
      id,
      provider: 'codex',
      profileId: 'fictional-reader',
      cwd,
      approvalMode: 'ask',
    })
  const library = {
    recorded: () => w.store.recorded(),
    userHomeSessions: () => ({ found: [], skipped: [] }),
    indexedDescriptions: () => Promise.resolve(new Map()),
    archivedAt: () => null,
    recordedTitle: (id: string) => titles[id] ?? null,
  }
  const ids = async (query: string) =>
    (await readLibrary(library, { query })).entries.map((entry) => entry.recordId)
  expect(await ids("don't lose")).toEqual(['fictional-notes'])
  expect(await ids('CAN’T find')).toEqual(['fictional-card'])
  expect(await ids('card 842')).toEqual(['fictional-card'])
  // What is typed is still one phrase, as before.
  expect(await ids('lose notes')).toEqual([])
})
