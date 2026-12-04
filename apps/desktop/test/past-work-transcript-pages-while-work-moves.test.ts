import { expect, it } from 'vitest'
import { searchPastWork } from '../src/main/db/past-work-search'
import { pastWorkRecentStart } from '../src/shared/past-work-search'
import { world } from './profile-past-work-search-fixtures'

/**
 * The recent-first transcript search pages by creation time, so activity cannot move a conversation across the cursor. A matching conversation that is
 * active between pages is still listed on some page before the search says it is complete.
 */
it('search_past_work transcript pages keep a matching conversation that becomes active mid-search', () => {
  const w = world()
  const caller = 'fictional-caller'
  w.create(caller)
  for (let i = 0; i < 7; i++) {
    const id = `fictional-${i}`
    w.create(id)
    w.append(id, { type: 'assistant_message', text: 'movingquartz' }, 1_800_000_000_000 + i)
  }
  const words = 'movingquartz'
  const preview = searchPastWork(w.db, w.store, caller, words, {
    ...w.store.pastWorkSearchSource(caller, undefined, undefined, { after: null, preview: true })!,
    transcript: {},
  })
  if (!preview.ok || preview.next_cursor === null) throw new Error('no continuation')
  const seen = new Set(preview.hits.map((hit) => hit.conversation))
  expect(seen.size).toBe(5)
  // The oldest matching conversation gets one ordinary event before the caller continues.
  w.append('fictional-0', { type: 'status', state: 'working' }, 1_800_000_000_100)
  const point = pastWorkRecentStart(preview.next_cursor, words, null, {})
  if (point === undefined) throw new Error('cursor rejected')
  const next = searchPastWork(w.db, w.store, caller, words, {
    ...w.store.pastWorkSearchSource(caller, undefined, undefined, { after: point })!,
    transcript: {},
  })
  if (!next.ok) throw new Error('continuation failed')
  for (const hit of next.hits) seen.add(hit.conversation)
  expect({ seen: [...seen].sort(), complete: next.complete }).toEqual({
    seen: Array.from({ length: 7 }, (_, i) => `fictional-${i}`),
    complete: true,
  })
})
