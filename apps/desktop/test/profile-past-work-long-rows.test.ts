import { expect, it } from 'vitest'
import { world } from './profile-past-work-search-fixtures'

it('still finds other conversations when one agent reply is longer than a megabyte', () => {
  const w = world()
  const caller = 'transcript-caller'
  const long = 'transcript-long'
  const target = 'transcript-target'
  w.create(caller)
  w.create(long)
  w.create(target)
  w.append(target, { type: 'user_turn', text: 'tealquartz in a short message' })
  // Control: before the long reply exists, the transcript search finds the target.
  expect(w.store.searchPastWork(caller, 'tealquartz', undefined, undefined, {})).toMatchObject({
    ok: true,
    hits: [expect.objectContaining({ conversation: target })],
  })
  w.store.closePastWorkSearch()
  w.append(long, { type: 'assistant_message', text: `pasted log ${'x'.repeat(1_100_000)}` })
  const stored = w.db
    .prepare(
      "SELECT length(payload) AS bytes FROM events WHERE session_id = ? AND type = 'assistant_message'",
    )
    .get(long) as { bytes: number }
  expect(stored.bytes).toBeGreaterThan(1024 * 1024)

  expect(w.store.searchPastWork(caller, 'tealquartz', undefined, undefined, {})).toMatchObject({
    ok: true,
    hits: [expect.objectContaining({ conversation: target })],
  })
})

it('indexes the start of a person message and a reply that are longer than a megabyte', () => {
  const w = world()
  const caller = 'transcript-caller'
  const target = 'transcript-target'
  w.create(caller)
  w.create(target)
  const long = (words: string) => `${words} ${'x'.repeat(1_100_000)}`
  w.append(target, {
    type: 'user_turn',
    text: '',
    parts: [{ text: long('jadequartz first part') }, { text: 'a short second part' }],
  })
  w.append(target, { type: 'assistant_message', text: long('onyxquartz reply') })
  w.append(target, {
    type: 'assistant_message',
    text: long('sablequartz from a sub-agent'),
    parentToolCallId: 'call_1',
  })
  const find = (words: string) => {
    const found = w.store.searchPastWork(caller, words, undefined, undefined, {})
    if (!found.ok) throw new Error(`the search failed: ${found.reason}`)
    return found
  }
  expect(find('jadequartz')).toMatchObject({
    ok: true,
    hits: [{ conversation: target, matched_field: 'person message' }],
  })
  expect(find('a short second part')).toMatchObject({ ok: true, hits: [{ conversation: target }] })
  const reply = find('onyxquartz')
  expect(reply).toMatchObject({ ok: true, hits: [{ matched_field: 'agent reply' }] })
  expect(reply.hits[0]!.snippet.length).toBeLessThan(4200)
  // A sub-agent's reply is not indexed, however long.
  expect(find('sablequartz')).toMatchObject({ ok: true, hits: [] })
})

it('skips a part that is not an object instead of failing the search', () => {
  const w = world()
  const caller = 'transcript-caller'
  const target = 'transcript-target'
  w.create(caller)
  w.create(target)
  w.append(target, {
    type: 'user_turn',
    text: '',
    // Rows from another build or a hand edit: only the object parts are messages.
    parts: [
      { text: 'ambrequartz first' },
      'a string part',
      '{"text":"sneakyquartz"}',
      7,
      { text: 'ambrequartz second' },
    ] as never,
  })
  const find = (words: string) => w.store.searchPastWork(caller, words, undefined, undefined, {})
  expect(find('ambrequartz first')).toMatchObject({ ok: true, hits: [{ conversation: target }] })
  expect(find('ambrequartz second')).toMatchObject({ ok: true, hits: [{ conversation: target }] })
  expect(find('sneakyquartz')).toMatchObject({ ok: true, hits: [] })
})
