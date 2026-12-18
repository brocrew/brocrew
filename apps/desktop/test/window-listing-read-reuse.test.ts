import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { aServiceWorld } from './helpers/a-service-world'
import { aLibraryHost } from './helpers/files-library-fixture'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import {
  type WindowReadQuery,
  type WindowReadResult,
} from '../src/main/database/window-read-protocol'
import { WindowReadUnavailable } from '../src/main/database/window-reads'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'

/** A host whose window reads go through `read`, over the world's own database file. */
function aWorkerHost(
  world: ReturnType<typeof aServiceWorld>,
  engine: WindowReadEngine,
  read: (query: WindowReadQuery) => Promise<WindowReadResult>,
) {
  return aLibraryHost(world.folder, {
    store: world.store,
    windowReader: { read, close: async () => engine.close() },
    afterFirstWindowLoad: new Promise<void>(() => {}),
    windowWriterStamp: windowWriterSampler(world.db, () => true),
    limitsWriterStamp: limitsWriterSampler(world.db, () => true),
  })
}

function aRoutingWorld() {
  const world = aServiceWorld()
  const sessionId = 'own-root'
  world.store.create({
    id: sessionId,
    provider: 'codex',
    profileId: 'brobot',
    cwd: world.folder,
    approvalMode: 'ask',
  })
  const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
  const read = vi.fn(async (query: WindowReadQuery) => engine.read(query))
  return { world, sessionId, engine, read }
}

function heldListingReads(rejectListing = false) {
  const world = aServiceWorld()
  const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const failure = new WindowReadUnavailable('failed', undefined, 'Fictional worker read failed')
  const read = vi.fn(async (query: WindowReadQuery) => {
    if (query.kind === 'listing') {
      await held
      if (rejectListing) throw failure
    }
    return engine.read(query)
  })
  const host = aWorkerHost(world, engine, read)
  const active = Promise.allSettled(
    Array.from({ length: 16 }, () => host.readForWindow(() => 'listing', 'listing')),
  )
  return {
    host,
    read,
    active,
    release,
    async close() {
      release()
      await active
      await host.closeAll()
      await world.cleanUp()
    },
  }
}

/** Every queued caller has already been rejected, one macrotask after the quit. */
async function expectRejectedAtOnce(
  queued: Promise<PromiseSettledResult<unknown>[]>,
  count: number,
) {
  const pending = Symbol('still waiting')
  const result = await Promise.race([
    queued,
    new Promise<typeof pending>((resolve) => setImmediate(() => resolve(pending))),
  ])
  expect(result).toEqual(
    Array.from({ length: count }, () => ({
      status: 'rejected',
      reason: expect.any(WindowReadUnavailable),
    })),
  )
}

it('admits the seventeenth window caller and those behind it in arrival order', async () => {
  const f = heldListingReads()
  const order: string[] = []
  const overflow = ['first', 'second', 'third'].map((label) =>
    f.host.readForWindow(() => order.push(label)),
  )
  const settled = Promise.allSettled(overflow)
  try {
    expect(f.host['windowReads'].callers).toBe(16)
    expect(f.read.mock.calls.map(([query]) => query.kind)).toEqual(['listing'])
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(order).toEqual([])
    f.release()
    expect(await f.active).toEqual(
      Array.from({ length: 16 }, () => ({ status: 'fulfilled', value: 'listing' })),
    )
    expect(await settled).toEqual([1, 2, 3].map((value) => ({ status: 'fulfilled', value })))
    expect(order).toEqual(['first', 'second', 'third'])
    expect(f.host['windowReads'].callers).toBe(0)
    expect(f.read.mock.calls.map(([query]) => query.kind)).toEqual(['listing', 'routes'])
  } finally {
    await f.close()
    await settled
  }
})

it('queues incidents and the initial people-queue reconciliation under the same limit', async () => {
  const f = heldListingReads()
  let finishReconciliation!: () => void
  f.host['initialReconciliation'] = new Promise<void>((resolve) => {
    finishReconciliation = resolve
  })
  const queue = f.host.personsQueue()
  const incidents = f.host.workIncidentsForWindow()
  const settled = Promise.allSettled([queue, incidents])
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(f.host['windowReads'].callers).toBe(16)
    expect(f.read).toHaveBeenCalledOnce()
    f.release()
    await f.active
    expect(f.host['windowReads'].callers).toBeGreaterThan(0)
    finishReconciliation()
    expect(await queue).not.toHaveProperty('refused')
    expect((await incidents).rows).toEqual([])
    expect(f.host['windowReads'].callers).toBe(0)
  } finally {
    finishReconciliation()
    await f.close()
    await settled
  }
})

it('hands off caller slots after a genuine worker failure', async () => {
  const f = heldListingReads(true)
  const queued = Promise.allSettled([
    f.host.readForWindow(() => 'routes'),
    f.host.readForWindow(() => 'must not compose', 'listing'),
  ])
  try {
    f.release()
    const failed = {
      status: 'rejected',
      reason: expect.objectContaining({ missed: 'worker-read-failed' }),
    }
    expect(await f.active).toEqual(Array.from({ length: 16 }, () => failed))
    expect(await queued).toEqual([{ status: 'fulfilled', value: 'routes' }, failed])
    expect(f.host['windowReads'].callers).toBe(0)
  } finally {
    await f.close()
    await queued
  }
})

it('rejects every queued caller at quit before the active read settles', async () => {
  const f = heldListingReads()
  const compose = vi.fn()
  const first = f.host.readForWindow(compose, 'listing')
  const second = f.host.readForWindow(compose, 'listing')
  const queued = Promise.allSettled([first, second])
  try {
    f.host.recordOpenForQuit()
    await expectRejectedAtOnce(queued, 2)
    expect(compose).not.toHaveBeenCalled()
    expect(f.read).toHaveBeenCalledOnce()
    f.release()
    expect(await f.active).toEqual(
      Array.from({ length: 16 }, () => ({
        status: 'rejected',
        reason: expect.any(WindowReadUnavailable),
      })),
    )
    expect(f.host['windowReads'].callers).toBe(0)
  } finally {
    await f.close()
    await queued
  }
})

it('rejects every queued caller at quit even when recording the quit throws', async () => {
  const f = heldListingReads()
  const compose = vi.fn()
  const queued = Promise.allSettled([
    f.host.readForWindow(compose, 'listing'),
    f.host.readForWindow(compose, 'listing'),
  ])
  try {
    vi.spyOn(f.host['usageReadings'], 'keepTheUsage').mockImplementation(() => {
      throw new Error('Fictional usage write failed')
    })
    expect(() => f.host.recordOpenForQuit()).toThrow('Fictional usage write failed')
    await expectRejectedAtOnce(queued, 2)
    expect(compose).not.toHaveBeenCalled()
  } finally {
    await f.close()
    await queued
  }
})

it('legacy listing callers share admission, warm reads and failures at the same writer stamp', async () => {
  const world = aServiceWorld()
  world.store.create({
    id: 'own-root',
    provider: 'codex',
    profileId: 'brobot',
    cwd: world.folder,
    approvalMode: 'ask',
  })
  const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
  const read = vi.fn(async (query: WindowReadQuery) => {
    const result = engine.read(query)
    return result.kind === 'listing' ? { ...result, startedHereCounts: [] } : result
  })
  const host = aWorkerHost(world, engine, read)
  const listing = async () => {
    const result = await host.listConversations()
    if ('refused' in result) throw new Error(result.refused)
    expect(result.resumable).toEqual([])
    expect(result.unresumable.map((row) => row.sessionId)).toEqual(['own-root'])
    expect(result.unresumable[0]).not.toHaveProperty('startedHereCount')
    expect(result.unresumable[0]).not.toHaveProperty('namingTaskStatus')
    return result
  }
  const move = () =>
    world.store.append(
      'own-root',
      world.store.nextOrdinal('own-root'),
      { type: 'status', state: 'idle' },
      world.clock++,
    )
  try {
    const concurrent = await Promise.all(Array.from({ length: 40 }, listing))
    expect(read).toHaveBeenCalledOnce()
    for (const answer of concurrent) expect(answer.unresumable).toBe(concurrent[0]!.unresumable)
    for (let n = 0; n < 50; n++) await listing()
    expect(read).toHaveBeenCalledOnce()
    move()
    await listing()
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls[1]![0]).toMatchObject({
      kind: 'listing',
      reuse: { token: expect.any(String) },
    })
    move()
    read.mockRejectedValueOnce(new WindowReadUnavailable('failed'))
    for (let n = 0; n < 6; n++) expect(await host.listConversations()).toHaveProperty('refused')
    expect(read).toHaveBeenCalledTimes(3)
    move()
    await listing()
    expect(read).toHaveBeenCalledTimes(4)
    expect((await host.readForWindow(() => host.questionsForAPerson())).rows).toEqual([])
    expect(read).toHaveBeenCalledTimes(5)
    await listing()
    expect(read).toHaveBeenCalledTimes(5)
  } finally {
    await host.closeAll()
    await world.cleanUp()
  }
})

it('reuses the person’s queue after an activity-only write between looks', async () => {
  const { world, sessionId, engine, read } = aRoutingWorld()
  const host = aWorkerHost(world, engine, read)
  try {
    const first = await host.personsQueue()
    if ('refused' in first) throw new Error(first.refused)
    expect(read).toHaveBeenCalledOnce()

    world.store.append(
      sessionId,
      world.store.nextOrdinal(sessionId),
      { type: 'activity', phase: 'thinking' },
      world.clock++,
    )
    const afterActivity = await host.personsQueue()
    expect(read).toHaveBeenCalledOnce()
    expect(afterActivity).toMatchObject({
      questions: first.questions,
      decisions: first.decisions,
    })

    world.store.append(
      sessionId,
      world.store.nextOrdinal(sessionId),
      { type: 'status', state: 'idle' },
      world.clock++,
    )
    expect(await host.personsQueue()).not.toHaveProperty('refused')
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    await host.closeAll()
    await world.cleanUp()
  }
})

it.each([
  { label: 'a cache miss', warm: false },
  { label: 'a warm answer', warm: true },
])('serves routes during an incident read with $label', async ({ warm }) => {
  const { world, sessionId, engine, read } = aRoutingWorld()
  let begin!: () => void
  let release!: () => void
  const started = new Promise<void>((resolve) => (begin = resolve))
  const held = new Promise<void>((resolve) => (release = resolve))
  const host = aWorkerHost(world, engine, read)
  const questions = () => host.readForWindow(() => host.questionsForAPerson())
  const advance = () =>
    world.store.append(
      sessionId,
      world.store.nextOrdinal(sessionId),
      { type: 'status', state: 'idle' },
      world.clock++,
    )
  try {
    await questions() // Warm the worker so cold-fold coordination cannot satisfy the test.
    read.mockClear()
    if (!warm) advance()
    read.mockImplementationOnce(async (query) => {
      const snapshot = engine.read(query)
      begin()
      await held
      return snapshot
    })
    const incidents = host.personsQueue()
    await started
    let answered = false
    const routes = questions().then((answer) => {
      answered = true
      return answer
    })
    await new Promise<void>((resolve) => setImmediate(resolve))
    const answeredWhileHeld = answered
    release()
    expect(await incidents).not.toHaveProperty('refused')
    expect((await routes).rows).toEqual([])
    expect(answeredWhileHeld).toBe(warm)
    expect(read.mock.calls.map(([query]) => query.kind)).toEqual(['incidents'])

    advance()
    expect((await questions()).rows).toEqual([])
    expect(read.mock.calls.map(([query]) => query.kind)).toEqual(['incidents', 'routes'])
  } finally {
    release()
    await host.closeAll()
    await world.cleanUp()
  }
})

it('keeps a routes answer through activity writes during and after its read', async () => {
  const { world, sessionId, engine, read } = aRoutingWorld()
  const writeActivity = () =>
    world.store.append(
      sessionId,
      world.store.nextOrdinal(sessionId),
      { type: 'activity', phase: 'thinking' },
      world.clock++,
    )
  read.mockImplementationOnce(async (query) => {
    const result = engine.read(query)
    writeActivity()
    return result
  })
  const host = aWorkerHost(world, engine, read)
  const questions = () => host.readForWindow(() => host.questionsForAPerson())
  try {
    expect((await questions()).rows).toEqual([])
    expect(read).toHaveBeenCalledOnce()

    writeActivity()
    expect((await questions()).rows).toEqual([])
    expect(read).toHaveBeenCalledOnce()

    world.store.append(
      sessionId,
      world.store.nextOrdinal(sessionId),
      { type: 'status', state: 'idle' },
      world.clock++,
    )
    expect((await questions()).rows).toEqual([])
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    await host.closeAll()
    await world.cleanUp()
  }
})

it('carries the last worker fold token across listing and routing reads', async () => {
  const world = aServiceWorld()
  for (const id of ['alpha', 'beta'])
    world.store.create({
      id,
      provider: 'codex',
      profileId: 'brobot',
      cwd: world.folder,
      approvalMode: 'ask',
    })
  const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
  const tokens: string[] = []
  const read = vi.fn(async (query: WindowReadQuery) => {
    const result = engine.read(query)
    if (result.kind === 'listing' || result.kind === 'routes') tokens.push(result.cacheToken!)
    return result
  })
  const host = aWorkerHost(world, engine, read)
  try {
    const first = await host.listConversations()
    expect('refused' in first).toBe(false)
    expect((await host.readForWindow(() => host.questionsForAPerson())).rows).toEqual([])
    const routingToken = tokens.at(-1)!
    world.store.append(
      'alpha',
      world.store.nextOrdinal('alpha'),
      {
        type: 'work_retitled',
        piece: world.store.rootOf('alpha')!.piece,
        title: 'Changed alpha',
        by: null,
      },
      world.clock++,
    )
    const changed = await host.listConversations()
    if ('refused' in changed) throw new Error(changed.refused)
    expect(changed.unresumable).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sessionId: 'alpha',
          named: expect.objectContaining({ title: 'Changed alpha' }),
        }),
        expect.objectContaining({ sessionId: 'beta' }),
      ]),
    )
    // The fold carries the retitle forward, and routing refreshes only the touched owner.
    expect(read.mock.calls.at(-1)![0]).toEqual({
      kind: 'listing',
      reuse: {
        token: routingToken,
        changed: [],
        touched: ['alpha'],
        routing: { snapshot: expect.any(String), touched: ['alpha'] },
      },
    })
    const listingToken = tokens.at(-1)!
    expect((await host.readForWindow(() => host.questionsForAPerson())).rows).toEqual([])
    expect(read.mock.calls.at(-1)![0]).toEqual({
      kind: 'routes',
      reuse: {
        token: listingToken,
        changed: [],
        touched: [],
        routing: { snapshot: expect.any(String), touched: ['alpha'] },
      },
    })
  } finally {
    await host.closeAll()
    await world.cleanUp()
  }
})

it('passes the fold token of a read a writer overtook on to the next read', async () => {
  const world = aServiceWorld()
  world.store.create({
    id: 'alpha',
    provider: 'codex',
    profileId: 'brobot',
    cwd: world.folder,
    approvalMode: 'ask',
  })
  const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
  const read = vi.fn(async (query: WindowReadQuery) => {
    const result = engine.read(query)
    world.store.append(
      'alpha',
      world.store.nextOrdinal('alpha'),
      { type: 'status', state: 'idle' },
      world.clock++,
    )
    return result
  })
  const host = aWorkerHost(world, engine, read)
  try {
    expect((await host.readForWindow(() => host.questionsForAPerson())).rows).toEqual([])
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls[1]![0]).toEqual({
      kind: 'routes',
      reuse: { token: expect.any(String), changed: [], touched: ['alpha'] },
    })
  } finally {
    await host.closeAll()
    await world.cleanUp()
  }
})

it.each([false, true])(
  'shares incident routing after the first listing settles, reusing its folds if it succeeded (it fails: %s)',
  async (fails) => {
    const world = aServiceWorld()
    const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const read = vi.fn(async (query: WindowReadQuery) => {
      if (query.kind === 'listing') {
        await held
        if (fails) throw new WindowReadUnavailable('failed', undefined, 'Fictional failure')
      }
      return engine.read(query)
    })
    const host = aWorkerHost(world, engine, read)
    const asked = () =>
      read.mock.calls.map(([query]) => [query.kind, 'reuse' in query && query.reuse !== undefined])
    const answered = Promise.allSettled([
      host.readForWindow(() => 'listing', 'listing'),
      host.workIncidentsForWindow(),
      host.readForWindow(() => 'routes'),
    ])
    try {
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(asked()).toEqual([['listing', false]])
      release()
      const [listing, incidents, routes] = await answered
      expect(listing.status).toBe(fails ? 'rejected' : 'fulfilled')
      expect([incidents.status, routes.status]).toEqual(['fulfilled', 'fulfilled'])
      expect(asked()).toEqual([
        ['listing', false],
        ['incidents', !fails],
      ])
    } finally {
      release()
      await answered
      await host.closeAll()
      await world.cleanUp()
    }
  },
)
