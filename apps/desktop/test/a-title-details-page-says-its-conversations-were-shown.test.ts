import { expect, it } from 'vitest'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import { workSearchInWords } from '../src/shared/work-search-words'
import { world } from './profile-past-work-search-fixtures'

/**
 * When a page fills with title matches, the next page gives the same conversations again with their
 * details. That page says its conversations were on an earlier page, so nobody counts them twice;
 * a page holding a conversation not shown before says nothing of the kind.
 */
const repeat = 'These conversations were on an earlier page; this page adds their details.'

function aTitledConversation(w: ReturnType<typeof world>, owner: string, title: string) {
  w.create(owner)
  w.give(owner, 'fictional-giver', title, 'Fictional brief', 1_800_000_000_000)
}

/** Sets a conversation's place in the pages, whichever of its times they are cut by. */
function placeAt(w: ReturnType<typeof world>, owner: string, at: number) {
  w.db
    .prepare('UPDATE provider_session SET created_at = ?, updated_at = ? WHERE id = ?')
    .run(at, at, owner)
}

function worldOfCallerAndGiver() {
  const w = world()
  w.create('fictional-caller')
  w.create('fictional-giver')
  placeAt(w, 'fictional-caller', 1)
  placeAt(w, 'fictional-giver', 2)
  return w
}

it('a title-details page says its conversations were on an earlier page', () => {
  const w = worldOfCallerAndGiver()
  const owners = ['fictional-older', 'fictional-newer']
  for (const [index, owner] of owners.entries()) {
    aTitledConversation(w, owner, `Mossowl survey ${String(index)}`)
    placeAt(w, owner, 1_000 + index)
  }
  const engine = new WorkSearchEngine(w.file, () => 1)
  try {
    const pages: { hits: string[]; said: string }[] = []
    let cursor: string | undefined
    for (let page = 0; page < 10; page++) {
      const got = engine.read('fictional-caller', {
        words: 'mossowl',
        limit: 1,
        ...(cursor === undefined ? {} : { cursor }),
      })
      if (!got.ok) throw new Error(got.reason)
      pages.push({
        hits: got.page.hits.map((hit) => hit.conversation),
        said: workSearchInWords(got.page),
      })
      if (got.page.next_cursor === null) break
      cursor = got.page.next_cursor
    }
    const shown = new Set<string>()
    for (const { hits, said } of pages) {
      const repeated = hits.length > 0 && hits.every((hit) => shown.has(hit))
      expect({ hits, says: said.includes(repeat) }).toEqual({ hits, says: repeated })
      for (const hit of hits) shown.add(hit)
    }
    expect([...shown].sort()).toEqual([...owners].sort())
    expect(pages.some(({ said }) => said.includes(repeat))).toBe(true)
  } finally {
    engine.close()
  }
})

it('a details page holding a conversation not shown before does not say it was shown', () => {
  const w = worldOfCallerAndGiver()
  aTitledConversation(w, 'fictional-first', 'Mossowl first')
  aTitledConversation(w, 'fictional-second', 'Mossowl second')
  placeAt(w, 'fictional-first', 3_000)
  placeAt(w, 'fictional-second', 1_000)
  const engine = new WorkSearchEngine(w.file, () => 1)
  try {
    const head = engine.read('fictional-caller', { words: 'mossowl', limit: 2 })
    if (!head.ok || head.page.next_cursor === null) throw new Error('expected title details')
    expect(head.page.hits.map((hit) => hit.conversation)).toEqual([
      'fictional-first',
      'fictional-second',
    ])
    // An imported history keeps its own times: it lands between the two already shown.
    aTitledConversation(w, 'fictional-imported', 'Mossowl imported')
    placeAt(w, 'fictional-imported', 2_000)
    const details = engine.read('fictional-caller', {
      words: 'mossowl',
      limit: 2,
      cursor: head.page.next_cursor,
    })
    if (!details.ok) throw new Error(details.reason)
    const hits = details.page.hits.map((hit) => hit.conversation)
    expect(hits).toContain('fictional-imported')
    expect(details.page.title_details_of_shown).toBeUndefined()
    expect(workSearchInWords(details.page)).not.toContain(repeat)
  } finally {
    engine.close()
  }
})
