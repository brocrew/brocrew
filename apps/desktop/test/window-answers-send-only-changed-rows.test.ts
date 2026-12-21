import { serialize } from 'node:v8'
import { describe, expect, it } from 'vitest'
import {
  PostedAnswers,
  ReceivedAnswers,
  sameValue,
  type Posting,
} from '../src/main/db/window-answer-repeats'

/**
 * 1516 · a listing, routes or incidents answer posts only the rows main does not already hold, and
 * main puts the answer back together before anything reads it, so what is read is unchanged.
 */

const owner = (id: string, title: string) => ({
  id,
  rootless: false,
  openWork: { value: [], skipped: [] },
  given: { value: [], skipped: [] },
  naming: { value: { named: { label: id, title } }, skipped: [] },
})
const route = (sessionId: string, requests: number) => ({
  sessionId,
  requests: Array.from({ length: requests }, (_, i) => ({ id: `${sessionId}-${String(i)}` })),
  skipped: [],
})
const listing = (titles: Record<string, string>) => ({
  kind: 'listing' as const,
  startedHereCounts: [['a', 1]],
  routes: Object.keys(titles).map((id) => route(id, 3)),
  work: {
    owners: Object.entries(titles).map(([id, title]) => owner(id, title)),
    namesUnder: Object.keys(titles).map((id) => [
      id,
      `${id}.1`,
      { value: { label: id }, skipped: [] },
    ]),
    raised: Object.keys(titles).map((id) => [id, { value: [], skipped: [] }]),
    instructionAskers: { value: [], skipped: [] },
    routedTo: [],
  },
})

/** Posts as the worker does, and takes in as main does. */
function wire() {
  const posted = new PostedAnswers()
  const received = new ReceivedAnswers()
  return (answer: { kind: string }) => {
    const sent: Posting<typeof answer> = posted.shrink(answer)
    // Copied as postMessage copies it.
    const message = structuredClone({ result: sent.answer, seq: sent.seq, repeats: sent.repeats })
    posted.posted(answer, sent.seq)
    const whole = received.restore(message.result, message.seq, message.repeats)
    if (whole !== undefined) received.received(whole as { kind: string }, message.seq)
    return { whole, bytes: serialize(message).length }
  }
}

describe('only changed rows cross to main', () => {
  it('main reads the same answer, and a second answer with one row changed is a small fraction', () => {
    const post = wire()
    const titles = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [`sess_${String(i)}`, `work ${String(i)}`]),
    )
    const first = listing(titles)
    const once = post(first)
    expect(once.whole).toEqual(first)

    const second = listing({ ...titles, sess_7: 'renamed' })
    const again = post(second)
    expect(again.whole).toEqual(second)
    expect(sameValue(again.whole, second)).toBe(true)
    // Only sess_7's owner row crosses again; the rest are named by place.
    expect(again.bytes).toBeLessThan(once.bytes / 10)
  })

  it('a row added, removed or moved is still read right', () => {
    const post = wire()
    post(listing({ a: '1', b: '2', c: '3' }))
    const moved = { ...listing({ c: '3', x: 'new', a: '1' }) }
    expect(post(moved).whole).toEqual(moved)
  })

  it('incidents send their owner rows and routing the same way; other kinds go whole', () => {
    const post = wire()
    const incidents = (n: number) => ({
      kind: 'incidents' as const,
      owners: Array.from({ length: n }, (_, i) => ({
        sessionId: `s${String(i)}`,
        history: { roots: [] },
      })),
      reported: [],
      routing: { ...listing({ a: '1' }), kind: 'routes' as const },
      reads: 1,
    })
    post(incidents(50))
    expect(post(incidents(51)).whole).toEqual(incidents(51))
    const other = { kind: 'files', rows: [1, 2] }
    expect(post(other).whole).toEqual(other)
  })

  it('refuses to put an answer back when the one before it was not the last taken in', () => {
    const posted = new PostedAnswers()
    const received = new ReceivedAnswers()
    const first = posted.shrink(listing({ a: '1', b: '2' }))
    posted.posted(listing({ a: '1', b: '2' }), first.seq)
    received.received(listing({ a: '1', b: '2' }), first.seq)
    // An answer main never took in.
    const missed = posted.shrink(listing({ a: '1', b: '3' }))
    posted.posted(listing({ a: '1', b: '3' }), missed.seq)
    const next = posted.shrink(listing({ a: '1', b: '3' }))
    expect(next.repeats).toBeDefined()
    expect(received.restore(next.answer, next.seq, next.repeats)).toBeUndefined()
  })
})
