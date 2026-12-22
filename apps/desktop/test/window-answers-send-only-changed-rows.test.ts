import { serialize } from 'node:v8'
import { describe, expect, it } from 'vitest'
import { ReceivedAnswers, type Posting } from '../src/shared/answer-repeats'
import { PostedAnswers } from '../src/main/window-answer-postings'
import { WindowReaderLifetime, WindowWorkerReader } from '../src/main/db/window-worker-reader'
import { ReadWorker, routesResult } from './helpers/window-read-worker-double'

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

  // 1586 · a publication's states are the routing snapshot too, and leave out rows the same way.
  it('publications send their states the same way, and one with no states goes whole', () => {
    const post = wire()
    const publication = (titles: Record<string, string>) => ({
      kind: 'publication' as const,
      states: { ...listing(titles), kind: 'routes' as const },
      files: [],
      failedFiles: [],
      roster: null,
    })
    const titles = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`s${String(i)}`, 't']))
    const first = post(publication(titles))
    const again = post(publication({ ...titles, s3: 'renamed' }))
    expect(again.whole).toEqual(publication({ ...titles, s3: 'renamed' }))
    expect(again.bytes).toBeLessThan(first.bytes / 5)
    const none = { ...publication({}), states: null }
    expect(post(none).whole).toEqual(none)
  })

  it('main validates only the rows posted: a row put back is the one it already holds', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    worker.emit('message', { type: 'ready' })
    const row = (sessionId: string, requests = 0) => ({
      sessionId,
      requests: Array.from({ length: requests }, (_, i) => ({ id: String(i) })),
      skipped: [],
    })
    const posted = new PostedAnswers()
    const answer = async (routes: ReturnType<typeof row>[]) => {
      const asked = reader.read({ kind: 'routes' })
      await new Promise((resolve) => setImmediate(resolve))
      const { id } = worker.sent.at(-1) as { id: number }
      const whole = { ...routesResult, routes }
      const sent = posted.shrink(whole)
      posted.posted(whole, sent.seq)
      worker.emit('message', {
        type: 'read',
        id,
        ...structuredClone({ result: sent.answer, seq: sent.seq, repeats: sent.repeats }),
      })
      return (await asked) as unknown as typeof whole
    }
    try {
      const first = await answer([row('a'), row('b')])
      const second = await answer([row('a'), row('b', 2), row('c')])
      expect(second.routes).toEqual([row('a'), row('b', 2), row('c')])
      expect(second.routes[0]).toBe(first.routes[0])
      expect(second.routes[1]).not.toBe(first.routes[1])
      // A posted row that is not a valid row fails the reader, as a whole answer would.
      const third = answer([row('a'), { sessionId: '', requests: [], skipped: [] }])
      await expect(third).rejects.toMatchObject({ why: 'unavailable' })
    } finally {
      worker.emit('exit', 0)
    }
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

  it('takes in an answer nobody waits for, so the next one can name its rows', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    worker.emit('message', { type: 'ready' })
    const row = (sessionId: string) => ({ sessionId, requests: [], skipped: [] })
    const first = { ...routesResult, routes: [row('a'), row('b')] }
    const second = { ...routesResult, routes: [row('a'), row('b'), row('c')] }
    const posted = new PostedAnswers()
    const one = posted.shrink(first)
    posted.posted(first, one.seq)
    const two = posted.shrink(second)
    expect(two.repeats).toBeDefined()
    try {
      const asked = reader.read({ kind: 'routes' })
      await new Promise((resolve) => setImmediate(resolve))
      const { id } = worker.sent.at(-1) as { id: number }
      // An answer for a read this reader no longer waits on, then the one it does wait on.
      worker.emit('message', { type: 'read', id: id + 1, result: one.answer, seq: one.seq })
      worker.emit('message', {
        type: 'read',
        id,
        result: structuredClone(two.answer),
        seq: two.seq,
        repeats: structuredClone(two.repeats),
      })
      await expect(asked).resolves.toEqual(second)
    } finally {
      worker.emit('exit', 0)
    }
  })
})

/**
 * 1579 · Both ends hand the rows they keep back into later answers, so an edit made in place to a
 * kept answer would never be posted. Test builds freeze what each end keeps, so every window suite
 * that reads through the worker fails on such an edit.
 */
describe('a kept answer cannot be edited in place', () => {
  it('on the worker end, once posted', () => {
    const posted = new PostedAnswers()
    const answer = listing({ a: '1', b: '2' })
    posted.posted(answer, posted.shrink(answer).seq)
    expect(() => {
      answer.work.owners[0]!.naming.value.named.title = 'renamed'
    }).toThrow(TypeError)
    expect(() => answer.routes.push(route('c', 1))).toThrow(TypeError)
    expect(() => {
      answer.routes[1]!.requests[0]!.id = 'moved'
    }).toThrow(TypeError)
  })

  it('on main, once taken in', () => {
    const post = wire()
    post(listing({ a: '1' }))
    const { whole } = post(listing({ a: '1', b: '2' }))
    const taken = whole as ReturnType<typeof listing>
    expect(() => {
      taken.work.owners[0]!.naming.value.named.title = 'renamed'
    }).toThrow(TypeError)
    expect(() => taken.work.raised.splice(0, 1)).toThrow(TypeError)
  })
})

describe('a gap in the numbered answers starts the reader again', () => {
  const settle = async () => {
    for (let turn = 0; turn < 4; turn++) await Promise.resolve()
  }
  const row = (sessionId: string) => ({ sessionId, requests: [], skipped: [] })
  const routes = (...ids: string[]) => ({ ...routesResult, routes: ids.map(row) })
  /** The id of the last read of this kind sent to the worker. */
  const idOf = (worker: ReadWorker, kind: string) =>
    (worker.sent as { id: number; query?: { kind: string } }[])
      .filter((one) => one.query?.kind === kind)
      .at(-1)!.id
  /** What a worker numbering with `posting` posts for `answer`, copied as postMessage copies it. */
  const wireOf = (posting: PostedAnswers, answer: ReturnType<typeof routes>) => {
    const sent = posting.shrink(answer)
    posting.posted(answer, sent.seq)
    return structuredClone({ result: sent.answer, seq: sent.seq, repeats: sent.repeats })
  }

  it.each(['the read it answers', 'a read nobody waits for'])(
    'fails every read in flight when the gap comes on %s, and the next reader takes a whole answer numbered 1',
    async (on) => {
      const workers: ReadWorker[] = []
      const lifetime = new WindowReaderLifetime(() => {
        const worker = new ReadWorker()
        workers.push(worker)
        return new WindowWorkerReader(worker)
      })
      const posting = new PostedAnswers()
      const post = (answer: ReturnType<typeof routes>) => wireOf(posting, answer)

      const first = lifetime.read({ kind: 'routes' })
      const worker = workers[0]!
      worker.emit('message', { type: 'ready' })
      await settle()
      worker.emit('message', {
        type: 'read',
        id: idOf(worker, 'routes'),
        ...post(routes('a', 'b')),
      })
      await expect(first).resolves.toEqual(routes('a', 'b'))

      const heavy = lifetime.read({ kind: 'routes' })
      const small = lifetime.read({ kind: 'reconciliation-owners' })
      await settle()
      // Answer 2 never reaches main, so answer 3 names rows main does not hold.
      post(routes('a', 'b', 'c'))
      const third = post(routes('a', 'b', 'c', 'd'))
      expect(third.seq).toBe(3)
      expect(third.repeats).toBeDefined()
      const id = on === 'the read it answers' ? idOf(worker, 'routes') : worker.sent.length + 10
      worker.emit('message', { type: 'read', id, ...third })
      await expect(heavy).rejects.toMatchObject({ why: 'unavailable' })
      await expect(small).rejects.toMatchObject({ why: 'unavailable' })
      expect(worker.sent).toContainEqual({ type: 'close' })
      worker.emit('exit', 0)
      await settle()

      // A new worker numbers its answers from 1 again, and the new reader holds nothing yet.
      const again = lifetime.read({ kind: 'routes' })
      expect(workers).toHaveLength(2)
      const next = workers[1]!
      next.emit('message', { type: 'ready' })
      await settle()
      const fresh = new PostedAnswers()
      const whole = wireOf(fresh, routes('a', 'b', 'c', 'd'))
      expect(whole.seq).toBe(1)
      expect(whole.repeats).toBeUndefined()
      next.emit('message', { type: 'read', id: idOf(next, 'routes'), ...whole })
      await expect(again).resolves.toEqual(routes('a', 'b', 'c', 'd'))

      // And the one after it names rows of that answer, which the new reader puts back.
      const after = lifetime.read({ kind: 'routes' })
      await settle()
      const named = wireOf(fresh, routes('a', 'b', 'c', 'd', 'e'))
      expect(named.repeats).toBeDefined()
      next.emit('message', { type: 'read', id: idOf(next, 'routes'), ...named })
      await expect(after).resolves.toEqual(routes('a', 'b', 'c', 'd', 'e'))
      next.emit('exit', 0)
    },
  )
})
