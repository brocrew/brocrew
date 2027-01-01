import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { filesLibraryFixture } from './helpers/files-library-fixture'
import { snapshotWindowReads } from './helpers/snapshot-window-reads'

const closed = 'closed-history'
const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

function questionHistory(owner: string) {
  const world = filesLibraryFixture()
  cleanups.push(() => world.close())
  world.owner(owner)
  const append = (event: TranscriptEvent) =>
    world.store.append(owner, world.store.nextOrdinal(owner), event, 1)
  append({ type: 'launched' })
  const route = (requestId: string) => append({ type: 'request_routed', requestId, to: 'a-person' })
  const settle = (unread = rowsUnreadOnce()) =>
    world.store.settleStrandedRequests(2, new Set(), unread, new Set([owner]))
  return { world, append, route, settle }
}

it.each([false, true])(
  'the listing counts a damaged answered question even when startup skips its body (unread routing: %s)',
  async (uncertain) => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, append, route, settle } = questionHistory(closed)
    const ordinal = world.store.nextOrdinal(closed)
    world.db
      .prepare(
        `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
         VALUES ('damaged-question', ?, 0, ?, 'question_asked', ?, 1)`,
      )
      .run(
        closed,
        ordinal,
        JSON.stringify({
          type: 'question_asked',
          requestId: 'settled',
          prompt: 42,
          questions: [],
        }),
      )
    route('settled')
    append({ type: 'request_resolved', id: 'settled' })
    if (uncertain) {
      world.db
        .prepare(
          `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
           VALUES ('damaged-route', ?, 0, ?, 'request_routed', 'not JSON', 1)`,
        )
        .run(closed, world.store.nextOrdinal(closed))
    }

    const unread = rowsUnreadOnce()
    expect(settle(unread)).toBe(0)
    expect(unread.count).toBe(uncertain ? 2 : 0)
    expect(
      warnings.mock.calls.some(([message]) =>
        String(message).includes('not a well-formed question'),
      ),
    ).toBe(uncertain)
    const listing = snapshotWindowReads(
      join(world.directory, 'fictional.sqlite'),
      world.db,
    ).windowReader!
    cleanups.push(() => listing.close())
    const result = await listing.read({ kind: 'listing' })
    if (result.kind !== 'listing') throw new Error('Expected a listing')
    expect(result.work.raised.find(([owner]) => owner === closed)?.[1].skipped).toEqual([
      [closed, [ordinal]],
    ])
  },
)

it('repairs only open provider questions in their existing order and leaves app questions waiting', () => {
  const owner = 'mixed-history'
  const { world, append, route, settle } = questionHistory(owner)
  const questions = [{ id: 'choice', prompt: 'Which fictional step?', options: [] }]
  append({ type: 'question_asked', requestId: 'ours', prompt: 'Choose a step', questions })
  route('ours')
  for (const id of ['already-answered', 'second', 'first']) {
    append({ type: 'user_input_request', id, prompt: 'Choose a step', questions })
    route(id)
    if (id === 'already-answered') append({ type: 'request_resolved', id })
  }

  expect(settle()).toBe(2)
  expect(settle()).toBe(0)
  expect(
    world.store
      .events(owner)
      .flatMap(({ event }) => (event.type === 'request_stranded' ? [event.requestId] : [])),
  ).toEqual(['second', 'first'])
  expect(
    world.store.routedRequestsOf(owner).find(({ requestId }) => requestId === 'ours'),
  ).toHaveProperty('state', 'open')
})
