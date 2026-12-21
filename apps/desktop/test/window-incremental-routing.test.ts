import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, it, vi } from 'vitest'
import { WindowReadCache } from '../src/main/database/window-read-cache'
import {
  windowReadResult,
  type WindowReadQuery,
  type WindowReadResult,
  type WindowRoutes,
} from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { aServiceWorld } from './helpers/a-service-world'
import { deferredRelease } from './helpers/test-timing'

function routesIn(result: WindowReadResult): WindowRoutes {
  const routes =
    result.kind === 'incidents'
      ? result.routing
      : result.kind === 'publication'
        ? result.states
        : result
  if (routes?.kind !== 'routes') throw new Error('Expected a routing answer')
  return routes
}

function compareFacts(actual: WindowRoutes, expected: WindowRoutes) {
  expect(actual.routes).toEqual(expected.routes)
  expect(actual.work).toEqual(expected.work)
  expect(actual.questions).toEqual(expected.questions)
  expect(actual.decisions).toEqual(expected.decisions)
}

it('advances complete routing answers through successive incident and publication reads', async () => {
  const world = aServiceWorld()
  const file = join(world.folder, 'brobot2.sqlite')
  let worker = new WindowReadEngine(file)
  const cold = new WindowReadEngine(file)
  const append = (id: string, event: TranscriptEvent) =>
    world.store.append(id, world.store.nextOrdinal(id), event, world.clock++)
  /** Each worker read: what it was asked, and its answer before postMessage would copy it. */
  const reads: { query: WindowReadQuery; raw: WindowReadResult }[] = []
  /** Each routing snapshot's rows as the worker answered them. */
  const snapshots = new Map<string, readonly unknown[]>()
  const readRaw = (query: WindowReadQuery) => {
    const raw = worker.read(query)
    reads.push({ query, raw })
    if (raw.kind === 'routes' || raw.kind === 'incidents' || raw.kind === 'publication') {
      const { snapshot, routes } = routesIn(raw)
      if (snapshot !== undefined) snapshots.set(snapshot, routes)
    }
    return raw
  }
  /** The conversations whose routes a read read again, or null when it kept none from a snapshot. */
  const readAgain = ({ query, raw }: (typeof reads)[number]): string[] | null => {
    const asked = 'reuse' in query ? query.reuse : undefined
    const snapshot = (asked as { routing?: { snapshot: string } } | undefined)?.routing?.snapshot
    const base = snapshot === undefined ? undefined : snapshots.get(snapshot)
    const rows = routesIn(raw).routes
    if (base === undefined || !rows.some((row) => base.includes(row))) return null
    return rows.filter((row) => !base.includes(row)).map(({ sessionId }) => sessionId)
  }
  const read = vi.fn(
    async (query: WindowReadQuery) =>
      windowReadResult.parse(structuredClone(readRaw(query))) as WindowReadResult,
  )
  let wallTime = 1_000
  const stamp = windowWriterSampler(
    world.db,
    () => true,
    () => wallTime,
  )
  const checkCommitted = vi.fn()
  const cache = new WindowReadCache({
    windowReader: () => ({ read, close: async () => worker.close() }),
    windowWriterStamp: () => stamp,
    limitsWriterStamp: () => undefined,
    checkCommitted,
    closed: () => false,
    now: () => world.clock,
    publicationEpoch: () => ({ run: 'fictional', n: 0 }),
    publicationSeq: () => 0,
    keepWindowFoldCheckpoint: async () => true,
  })
  const ids = ['an-asker', 'another-asker', 'old-parent', 'new-parent']
  const raise = (id: string, requestId: string, parent: string | null) => {
    append(id, {
      type: 'question_asked',
      requestId,
      prompt: 'A fictional question',
      questions: [
        { id: 'choice', prompt: 'Which?', options: [{ label: 'Keep' }, { label: 'Change' }] },
      ],
    })
    append(id, {
      type: 'request_routed',
      requestId,
      to: parent === null ? 'a-person' : 'an-agent',
      ...(parent === null ? {} : { parent }),
    })
  }
  async function check(query: WindowReadQuery, sent: readonly string[] | null) {
    const actual = await cache.query(query, routesIn)
    compareFacts(actual, routesIn(cold.read(query)))
    expect(readAgain(reads.at(-1)!)).toEqual(sent)
    return actual
  }
  async function checkListing() {
    const listing = { kind: 'listing' } as const
    const actual = await cache.query(listing, (answer) => answer)
    const expected = cold.read(listing)
    if (actual.kind !== 'listing' || expected.kind !== 'listing')
      throw new Error('Expected a listing answer')
    expect(actual.routes).toEqual(expected.routes)
    expect(actual.work).toEqual(expected.work)
    expect(actual.startedHereCounts).toEqual(expected.startedHereCounts)
  }
  try {
    for (const id of ids)
      world.store.create({
        id,
        provider: 'codex',
        profileId: 'brobot',
        cwd: world.folder,
        approvalMode: 'ask',
      })
    const incidents = { kind: 'incidents' } as const
    const publication: WindowReadQuery = { kind: 'publication', kept: [] }
    raise('an-asker', 'first', null)
    const first = await check(incidents, null)
    expect(first.questions.rows.some(({ requestId }) => requestId === 'first')).toBe(true)

    raise('another-asker', 'to-parent', 'old-parent')
    await check(publication, ['another-asker'])
    append('an-asker', { type: 'request_resolved', id: 'first' })
    const settled = await check(incidents, ['an-asker'])
    expect(settled.questions.rows.some(({ requestId }) => requestId === 'first')).toBe(false)
    expect(first.questions.rows.some(({ requestId }) => requestId === 'first')).toBe(true)

    append('old-parent', { type: 'replaced_by', sessionId: 'new-parent' })
    append('new-parent', { type: 'replaces', sessionId: 'old-parent' })
    await check(publication, [])
    append('another-asker', {
      type: 'request_routed',
      requestId: 'to-parent',
      to: 'an-agent',
      parent: 'new-parent',
    })
    await check({ kind: 'routes' }, ['another-asker'])

    raise('an-asker', 'for-listing', null)
    const listingMayReply = deferredRelease()
    read.mockImplementationOnce(async (query) => {
      const patch = windowReadResult.parse(structuredClone(readRaw(query))) as WindowReadResult
      await listingMayReply.promise
      return patch
    })
    const firstListing = checkListing()
    wallTime += 10
    const secondListing = checkListing()
    // Both calls share the reply, which lands between their two wall-clock samples.
    wallTime -= 5
    listingMayReply.release()
    await Promise.all([firstListing, secondListing])
    wallTime += 5
    append('an-asker', { type: 'request_resolved', id: 'for-listing' })
    read.mockImplementationOnce(async (query) => {
      const patch = readRaw(query)
      raise('another-asker', 'while-listing', null)
      return patch
    })
    const readsBefore = read.mock.calls.length
    await cache.query({ kind: 'listing' }, (answer) => answer)
    // A write landing during a listing read is answered from that one read, not asked for twice,
    // and the next look reads the write.
    expect(read.mock.calls.length - readsBefore).toBe(1)
    await checkListing()

    const torn = world.store.nextOrdinal('another-asker')
    append('another-asker', { type: 'request_resolved', id: 'torn' })
    world.db
      .prepare('UPDATE events SET payload = ? WHERE session_id = ? AND ordinal = ?')
      .run('{', 'another-asker', torn)
    await check(incidents, null)
    world.db
      .prepare("DELETE FROM events WHERE session_id = ? AND type = 'request_routed'")
      .run('another-asker')
    const removed = await check(incidents, null)
    expect(removed.routes.some(({ sessionId }) => sessionId === 'another-asker')).toBe(false)

    worker.close()
    worker = new WindowReadEngine(file)
    raise('another-asker', 'after-restart', null)
    await check(incidents, null)

    raise('another-asker', 'in-flight', null)
    read.mockImplementationOnce(async (query) => {
      const result = readRaw(query)
      append('an-asker', { type: 'question_withdrawn', requestId: 'first' })
      return result
    })
    await check(incidents, null)
    // The overtaken read kept rows from the snapshot; its retry read every conversation again.
    expect(readAgain(reads.at(-2)!)).not.toBeNull()

    raise('an-asker', 'first-overlap', null)
    let overlapping: Promise<WindowRoutes> | undefined
    read.mockImplementationOnce(async (query) => {
      const firstPatch = readRaw(query)
      expect(readAgain(reads.at(-1)!)).not.toBeNull()
      append('an-asker', { type: 'request_resolved', id: 'first-overlap' })
      checkCommitted.mockImplementationOnce(() => {
        read.mockImplementationOnce(async (other) => {
          expect('reuse' in other && other.reuse?.routing).toBeTruthy()
          append('another-asker', { type: 'request_resolved', id: 'in-flight' })
          // Model a second in-flight patch leaving the worker just before the write.
          return firstPatch
        })
        overlapping = cache.query(incidents, routesIn)
      })
      return firstPatch
    })
    await check(incidents, null)
    expect(overlapping).toBeDefined()
    compareFacts((await overlapping)!, routesIn(cold.read(incidents)))

    const foreign = new Database(file)
    try {
      foreign
        .prepare("DELETE FROM events WHERE session_id = ? AND type = 'request_routed'")
        .run('another-asker')
      const foreignRemoval = await check(incidents, null)
      expect(foreignRemoval.routes.some(({ sessionId }) => sessionId === 'another-asker')).toBe(
        false,
      )

      raise('another-asker', 'after-the-overlap', null)
      const { cacheToken, snapshot } = foreignRemoval
      if (cacheToken === undefined || snapshot === undefined)
        throw new Error('Expected tokens for the routing base')
      const reuse = {
        token: cacheToken,
        changed: [],
        routing: { snapshot, touched: ['another-asker'] },
      }
      // These reads advance the worker before main can accept either new snapshot.
      readRaw({ kind: 'routes', reuse })
      readRaw({ kind: 'incidents', reuse })
      expect(readAgain(reads.at(-1)!)).toEqual(['another-asker'])
      await check({ kind: 'routes' }, ['another-asker'])
      compareFacts(
        routesIn(worker.read({ kind: 'routes', reuse })),
        routesIn(cold.read({ kind: 'routes' })),
      )
      // A listing is always whole: a routing base on it is refused, by type and by the worker.
      // @ts-expect-error a listing carries no routing base
      expect(() => worker.read({ kind: 'listing', reuse })).toThrow()
      const listing = worker.read({ kind: 'listing', reuse: { token: cacheToken, changed: [] } })
      const whole = cold.read({ kind: 'listing' })
      if (listing.kind !== 'listing' || whole.kind !== 'listing') throw new Error('Not a listing')
      expect(listing.routes).toEqual(whole.routes)
    } finally {
      foreign.close()
    }
  } finally {
    worker.close()
    cold.close()
    await world.cleanUp()
  }
})
