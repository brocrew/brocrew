import { expect, it } from 'vitest'
import { pastWorkSearchInWords } from './lib/past-work-search-in-words'
import { world } from './profile-past-work-search-fixtures'

/**
 * A recorded message that cannot be read is passed over and counted, never the end of every
 * transcript search: the other conversations are still found, the rest of its own conversation is
 * still searched, and the page says it is not complete because of what it could not read.
 */
for (const [what, payload] of [
  ['a payload cut off mid-write', '{"text": "cut off'],
  ['a text that is not words', '{"text": 42}'],
] as const) {
  it(`transcript search passes over ${what} and says so`, () => {
    const w = world()
    w.create('fictional-caller')
    w.create('fictional-good')
    w.create('fictional-damaged')
    w.append('fictional-good', { type: 'user_turn', text: 'silverotter is here' })
    w.append('fictional-damaged', { type: 'user_turn', text: 'this row is damaged' })
    w.append('fictional-damaged', { type: 'assistant_message', text: 'silverotter again' })
    w.db
      .prepare(
        "UPDATE events SET payload = ? WHERE session_id = 'fictional-damaged' AND type = 'user_turn'",
      )
      .run(payload)

    for (const attempt of ['first', 'from the kept index']) {
      const found = w.store.searchPastWork(
        'fictional-caller',
        'silverotter',
        undefined,
        undefined,
        {},
      )
      expect(found, attempt).toMatchObject({
        ok: true,
        complete: false,
        next_cursor: null,
        transcript_rows_unread: 1,
      })
      if (!found.ok) throw new Error('transcript search failed')
      expect(found.hits.map((hit) => hit.conversation).sort()).toEqual([
        'fictional-damaged',
        'fictional-good',
      ])
      const said = pastWorkSearchInWords(found, false, true)
      expect(said).toContain('1 transcript record could not be read.')
      expect(said).not.toContain('End of this search.')
    }

    const nothing = w.store.searchPastWork(
      'fictional-caller',
      'absentword',
      undefined,
      undefined,
      {},
    )
    if (!nothing.ok) throw new Error('transcript search failed')
    expect(pastWorkSearchInWords(nothing, false, true).split('\n\n')).toEqual([
      'No matches in the records that could be read.',
      '1 transcript record could not be read.',
    ])
  })
}
