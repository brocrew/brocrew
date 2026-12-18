import { afterEach, expect, it } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { filesLibraryFixture } from './helpers/files-library-fixture'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

/**
 * Card 1356: a link to a large giver folded every holder's pieces and every asker's routings cold,
 * about 13 s on a real workspace, while the worker still held those folds from the list it had
 * just read. With the kept token it reuses them and folds again only the ledgers written since.
 */
it('answers a link read with the kept token as a cold read of the same state', () => {
  const f = filesLibraryFixture()
  cleanup.push(() => f.close())
  for (const id of ['giver', 'first', 'second', 'third', 'asker']) f.owner(id)
  const root = f.store.ensurePersonalRoot('giver', 1)
  const give = (piece: string, owner: string, number: number) => {
    const given = { piece, parent: root.piece, givenBy: 'giver', title: `Work ${piece}` }
    f.store.recordGive(
      { ...given, number, owner, brief: 'Report back', folder: null, inputs: [] },
      f.store.nextOrdinal(owner),
      { ...given, type: 'work_given', label: `${root.label}.${String(number)}`, brief: 'Report back' },
      number + 1,
    )
  }
  const append = (id: string, event: TranscriptEvent) =>
    f.store.append(id, f.store.nextOrdinal(id), event, 10)
  give('one', 'first', 1)
  give('two', 'second', 2)
  append('asker', {
    type: 'question_asked',
    requestId: 'req_one',
    prompt: 'Which one?',
    questions: [{ id: 'answer', prompt: 'Which one?', options: [] }],
  })
  append('asker', { type: 'request_routed', requestId: 'req_one', to: 'an-agent', parent: 'giver' })

  const link: WindowReadQuery = {
    kind: 'link-state',
    sessionId: 'giver',
    represented: ['giver'],
    nameNeeded: true,
  }
  const cold = () => {
    const engine = new WindowReadEngine(f.file)
    try {
      return engine.read(link)
    } finally {
      engine.close()
    }
  }
  const warm = new WindowReadEngine(f.file)
  cleanup.push(() => warm.close())
  const listing = warm.read({ kind: 'listing' })
  const token = listing.kind === 'listing' ? listing.cacheToken : undefined
  expect(token).toBeDefined()
  const withTheToken = (changed: string[]) =>
    warm.read({ ...link, reuse: { token: token!, changed } })

  const before = withTheToken([])
  expect(before).toEqual(cold())
  // The giver's owners change: one closes its piece and a new holder takes one. Only their two
  // ledgers were written, so only they are named as changed, as the main process names them.
  append('first', { type: 'work_closed', piece: 'one', by: 'giver' })
  give('three', 'third', 3)
  const after = withTheToken(['first', 'third'])
  expect(after).toEqual(cold())
  expect(after).not.toEqual(before)
})
