import { join } from 'node:path'
import { expect, it } from 'vitest'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import { world } from './profile-past-work-search-fixtures'

/**
 * The palette's typed search finds a conversation by the name of the folder it works in, as the
 * sidebar rows it replaces did: the folder's own name, read as work search reads text.
 */
it('work search finds a conversation by the name of the folder it works in', () => {
  const w = world()
  w.create('fictional-caller')
  const folders = {
    'fictional-garden': join(w.directory, 'Bluefinch-Garden'),
    'fictional-orchard': join(w.directory, 'Bluefinch-Garden', 'greenfinch orchard'),
  }
  for (const [id, cwd] of Object.entries(folders))
    w.store.create({
      id,
      provider: 'codex',
      profileId: 'fictional-reader',
      cwd,
      approvalMode: 'ask',
    })
  const engine = new WorkSearchEngine(w.file, () => 1)
  const found = (words: string, grouped: boolean) => {
    const got = engine.read('fictional-caller', {
      words,
      limit: 20,
      includeConversationMetadata: true,
      ...(grouped ? { grouped: true as const } : {}),
    })
    if (!got.ok) throw new Error(got.reason)
    return grouped
      ? got.page.grouped!.groups.flatMap((group) => group.previews.map((hit) => hit.conversation))
      : got.page.hits.map((hit) => hit.conversation)
  }
  try {
    for (const grouped of [false, true]) {
      expect(found('greenfinch', grouped)).toEqual(['fictional-orchard'])
      expect(found('garden bluefinch', grouped)).toEqual(['fictional-garden'])
      // Only the folder's own name, as the sidebar row showed it, not the folders above it.
      expect(found('bluefinch-garden', grouped)).toEqual(['fictional-garden'])
    }
  } finally {
    engine.close()
  }
})
