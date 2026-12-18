import { LinkStateReads } from '../src/main/runtime/link-state'
import { afterEach, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { aServiceWorld } from './helpers/a-service-world'
import { snapshotWindowReads } from './helpers/snapshot-window-reads'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import { WindowReadUnavailable } from '../src/main/database/window-reads'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'

const giveHeldWork = (world: ReturnType<typeof aServiceWorld>, title: string) => {
  const root = world.store.rootOf('target')!
  world.store.recordGive(
    {
      piece: 'given',
      parent: root.piece,
      number: 1,
      owner: 'holder',
      givenBy: 'target',
      title,
      brief: 'Do it',
      folder: null,
      inputs: [],
    },
    world.store.nextOrdinal('holder'),
    {
      type: 'work_given',
      piece: 'given',
      label: `${root.label}.1`,
      parent: root.piece,
      givenBy: 'target',
      title,
      brief: 'Do it',
    },
    world.clock++,
  )
}

const aHostWithSnapshotReads = (world: ReturnType<typeof aServiceWorld>) =>
  world.aHost({
    ...snapshotWindowReads(join(world.folder, 'brobot2.sqlite'), world.db),
    deferStartupUntilFirstList: true,
    limitsWriterStamp: limitsWriterSampler(
      world.db,
      () => world.store.canReadFreshSnapshot?.() === true,
    ),
  })

const worlds: ReturnType<typeof aServiceWorld>[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const world of worlds.splice(0)) await world.cleanUp()
})

it('prepares the first link off main, caches the answer and answers a read overtaken by a write', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('fictional', 'normal')
  world.store.create({
    id: 'target',
    provider: 'claude',
    cwd: world.folder,
    approvalMode: 'ask',
    profileId: 'fictional',
  })
  const root = world.store.rootOf('target')!
  const reads = snapshotWindowReads(join(world.folder, 'brobot2.sqlite'), world.db)
  let release: (() => void) | undefined
  let entered: (() => void) | undefined
  let gate = Promise.resolve()
  const read = vi.fn(
    async (query: Parameters<NonNullable<typeof reads.windowReader>['read']>[0]) => {
      if (query.kind !== 'link-state') throw new WindowReadUnavailable()
      const result = await reads.windowReader!.read(query)
      entered?.()
      await gate
      return result
    },
  )
  const host = world.aHost({
    ...reads,
    limitsWriterStamp: limitsWriterSampler(
      world.db,
      () => world.store.canReadFreshSnapshot?.() === true,
    ),
    windowReader: { read, close: () => reads.windowReader!.close() },
  })
  while (host['workReconciler']?.currentPass() != null) await host['workReconciler']?.currentPass()
  const given = vi.spyOn(world.store, 'piecesGivenBy').mockImplementation(() => {
    throw new Error('main given read')
  })
  const routes = vi.spyOn(world.store, 'routedRequestsOf').mockImplementation(() => {
    throw new Error('main routing read')
  })
  const named = vi.spyOn(world.store, 'workThatNames').mockImplementation(() => {
    throw new Error('main target naming read')
  })
  const resolve = () =>
    executeRuntimeCommand(host, world.window, {
      kind: 'resolveLink',
      target: 'brocrew://conversation/target',
    })
  expect(await resolve()).toMatchObject({ state: 'available', opens: { sessionId: 'target' } })
  const count = read.mock.calls.length
  await resolve()
  expect(read).toHaveBeenCalledTimes(count)
  expect(given).not.toHaveBeenCalled()
  expect(routes).not.toHaveBeenCalled()
  expect(named).not.toHaveBeenCalled()
  host.retitleForAPerson(root.piece, 'Before wait')
  const saveADraft = (slot: string) =>
    world.db.prepare('INSERT OR REPLACE INTO draft (slot, entry) VALUES (?, ?)').run(slot, '{}')
  const duringTheRead = async (write: () => void) => {
    // A write since the last draw makes this draw read again rather than answer from the cache.
    saveADraft('before the read')
    gate = new Promise<void>((done) => {
      release = done
    })
    const started = new Promise<void>((done) => {
      entered = done
    })
    const pending = resolve()
    await started
    write()
    release!()
    return pending
  }
  // Card 1355: any write during the read, even an unrelated draft save, leaves the link answered
  // on its first draw; the answer is not kept, so the next draw reads again.
  expect(await duringTheRead(() => saveADraft('elsewhere'))).toMatchObject({
    state: 'available',
    opens: { sessionId: 'target' },
  })
  const afterTheDraft = read.mock.calls.length
  expect(await resolve()).toMatchObject({ state: 'available', opens: { sessionId: 'target' } })
  expect(read.mock.calls.length).toBeGreaterThan(afterTheDraft)
  expect(await duringTheRead(() => host.retitleForAPerson(root.piece, 'After wait'))).toMatchObject(
    { state: 'available', opens: { sessionId: 'target' } },
  )
  expect(await resolve()).toMatchObject({ state: 'available', title: 'After wait' })
})

it('keeps represented-parent order for equal-time owed questions', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('fictional', 'normal')
  const represented = ['current', 'previous']
  const host = world.aHost()
  const routes = ['old-asker', 'new-asker'].map((askedBy, index) => ({
    askedBy,
    requestId: askedBy,
    parent: index === 0 ? 'previous' : 'current',
    went: { is: 'the-parent' as const, to: 'the-parent' as const },
    at: 100,
    state: 'open' as const,
    endedAt: null,
    escalatedAt: null,
  }))
  const prepared = new LinkStateReads({
    kind: 'link-state',
    named: null,
    given: { value: [], skipped: [] },
    routedTo: routes.map((one) => ({ asker: one.askedBy, parent: one.parent })),
    ledgers: routes.map((one) => [
      one.askedBy,
      {
        skipped: [],
        value: {
          routings: [one],
          raised: [[one.requestId, { piece: null, raisedBy: 'this-app', passedUpFrom: null }]],
        },
      },
    ]),
  })
  const owed = host['perAnswerReads'].oneOwedReadPerAnswer(
    (id) => prepared.ledger(id),
    () => represented,
    (id) => prepared.askersOf(id),
  )
  expect(owed('current').map((one) => one.askedBy)).toEqual(['new-asker', 'old-asker'])
})

it('keeps already-held same-parent asker order and appends worker-only members', () => {
  const world = aServiceWorld()
  worlds.push(world)
  const host = world.aHost()
  host['routedTo'] = new Map([['target', new Set(['z-asker', 'removed', 'a-asker'])]])
  const askers = ['a-asker', 'z-asker', 'worker-only']
  const prepared = new LinkStateReads({
    kind: 'link-state',
    named: null,
    given: { value: [], skipped: [] },
    routedTo: askers.map((asker) => ({ asker, parent: 'target' })),
    ledgers: askers.map((asker) => [
      asker,
      {
        skipped: [],
        value: {
          routings: [
            {
              askedBy: asker,
              requestId: asker,
              parent: 'target',
              went: { is: 'the-parent', to: 'the-parent' },
              at: 100,
              state: 'open',
              endedAt: null,
              escalatedAt: null,
            },
          ],
          raised: [[asker, { piece: null, raisedBy: 'this-app', passedUpFrom: null }]],
        },
      },
    ]),
  })
  const owed = host['movesAndAnswers']['host'].oneLinkOwedRead(prepared)
  expect(owed('target').map((one) => one.askedBy)).toEqual(['z-asker', 'a-asker', 'worker-only'])
})

it('matches nonempty given and stalled owed work, and rejects unread stalled evidence', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('fictional', 'normal')
  for (const id of ['target', 'holder', 'asker', 'unconsulted'])
    world.store.create({
      id,
      provider: 'claude',
      cwd: world.folder,
      approvalMode: 'ask',
      profileId: 'fictional',
    })
  giveHeldWork(world, 'Nonempty work')
  const append = (id: string, event: Parameters<typeof world.store.append>[2]) =>
    world.store.append(id, world.store.nextOrdinal(id), event, world.clock++)
  append('asker', { type: 'launched' })
  append('asker', {
    type: 'question_asked',
    requestId: 'ask',
    prompt: 'Choose',
    questions: [{ id: 'choice', prompt: 'Choose', options: [{ label: 'Yes' }] }],
  })
  append('asker', { type: 'request_routed', requestId: 'ask', to: 'the-parent', parent: 'target' })
  append('unconsulted', {
    type: 'question_asked',
    requestId: 'other',
    prompt: 'Other',
    questions: [{ id: 'choice', prompt: 'Other', options: [{ label: 'Yes' }] }],
  })
  append('unconsulted', {
    type: 'request_routed',
    requestId: 'other',
    to: 'the-parent',
    parent: 'target',
  })
  vi.spyOn(world.store, 'queuedPromptProgress').mockReturnValue('turn-ended')
  const baseline = world.aHost({ deferStartupUntilFirstList: true })
  const host = aHostWithSnapshotReads(world)
  const expected = await baseline.resolveLink('brocrew://conversation/target')
  expect(expected.state).toBe('available')
  const stalled = vi.spyOn(host['questionDelivery'], 'questionHasStalled')
  const given = vi.spyOn(world.store, 'piecesGivenBy').mockImplementation(() => {
    throw new Error('main given')
  })
  const routes = vi.spyOn(world.store, 'routedRequestsOf').mockImplementation(() => {
    throw new Error('main routing')
  })
  const raised = vi.spyOn(world.store, 'questionsRaisedIn').mockImplementation(() => {
    throw new Error('main questions')
  })
  const result = await executeRuntimeCommand(host, world.window, {
    kind: 'resolveLink',
    target: 'brocrew://conversation/target',
  })
  expect(result).toEqual(expected)
  expect(result).toMatchObject({
    status: 'stalled: 2 questions unanswered after a reminder (latest other)',
  })
  expect(stalled).toHaveReturnedWith(true)
  expect(host['waitsOnTheWorkOf'].get('target')).toContain('holder')
  expect(given).not.toHaveBeenCalled()
  expect(routes).not.toHaveBeenCalled()
  expect(raised).not.toHaveBeenCalled()
  const damageQuestion = (id: string) => {
    append(id, {
      type: 'question_asked',
      requestId: 'unread',
      prompt: 'Unread',
      questions: [{ id: 'choice', prompt: 'Choose', options: [{ label: 'Yes' }] }],
    })
    world.db
      .prepare(
        "UPDATE events SET payload = '{' WHERE session_id = ? AND type = 'question_asked' AND ordinal = ?",
      )
      .run(id, world.store.nextOrdinal(id) - 1)
  }
  stalled.mockClear()
  damageQuestion('unconsulted')
  expect(
    await executeRuntimeCommand(host, world.window, {
      kind: 'resolveLink',
      target: 'brocrew://conversation/target',
    }),
  ).toEqual(expected)
  expect(stalled).toHaveBeenCalledWith('asker', 'ask', ['target'], expect.any(Function))
  expect(stalled.mock.calls.map(([asker]) => asker)).not.toContain('unconsulted')
  damageQuestion('asker')
  expect(
    await executeRuntimeCommand(host, world.window, {
      kind: 'resolveLink',
      target: 'brocrew://conversation/target',
    }),
  ).toMatchObject({ state: 'unavailable' })
})

it.each(['conversation', 'piece'] as const)(
  'prepares rootless %s link names through open and ended work',
  async (kind) => {
    const world = aServiceWorld()
    worlds.push(world)
    world.anAgent('fictional', 'normal')
    expect(world.store.setAgentDisplayName('fictional', 'Fictional agent')).toBe(true)
    for (const id of ['giver', 'target'])
      world.store.create({
        id,
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'ask',
        profileId: 'fictional',
        ...(id === 'target' ? { parentSessionId: 'giver' } : {}),
      })
    expect(world.store.rootOf('target')).toBeNull()
    const root = world.store.rootOf('giver')!
    const host = aHostWithSnapshotReads(world)
    const target =
      kind === 'conversation' ? 'brocrew://conversation/target' : 'brocrew://piece/first'
    const original = world.store.workThatNames.bind(world.store)
    const resolve = () => executeRuntimeCommand(host, world.window, { kind: 'resolveLink', target })
    const check = async (title: string) => {
      const named = vi.spyOn(world.store, 'workThatNames').mockImplementation((id, unread) => {
        if (id === 'target' && unread !== undefined) throw new Error('main target naming')
        return original(id, unread)
      })
      try {
        expect(await resolve()).toMatchObject({ state: 'available', title })
        expect(
          named.mock.calls.filter(([id, unread]) => id === 'target' && unread !== undefined),
        ).toHaveLength(0)
      } finally {
        named.mockRestore()
      }
    }
    const give = (piece: string, number: number) =>
      world.store.recordGive(
        {
          piece,
          parent: root.piece,
          number,
          owner: 'target',
          givenBy: 'giver',
          title: piece,
          brief: piece,
          folder: null,
          inputs: [],
        },
        world.store.nextOrdinal('target'),
        {
          type: 'work_given',
          piece,
          label: `${root.label}.${number}`,
          parent: root.piece,
          givenBy: 'giver',
          title: piece,
          brief: piece,
        },
        world.clock++,
      )
    if (kind === 'conversation') await check('Fictional agent')
    give('first', 1)
    await check('first')
    give('second', 2)
    await check('second')
    for (const piece of ['second', 'first']) {
      world.store.append(
        'target',
        world.store.nextOrdinal('target'),
        { type: 'work_closed', piece, by: 'giver' },
        world.clock++,
      )
      await check('first')
    }
    const ordinal = world.store.nextOrdinal('target')
    world.store.append(
      'target',
      ordinal,
      { type: 'work_retitled', piece: 'first', title: 'Unread', by: null },
      world.clock++,
    )
    world.db
      .prepare("UPDATE events SET payload = '{' WHERE session_id = 'target' AND ordinal = ?")
      .run(ordinal)
    expect(await resolve()).toMatchObject({ state: 'unavailable' })
  },
)

it('retains dependencies on a failed name and ignores that fact when a service becomes excluded', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('fictional', 'normal')
  expect(world.store.setAgentDisplayName('fictional', 'Fictional agent')).toBe(true)
  for (const id of ['target', 'holder'])
    world.store.create({
      id,
      provider: 'claude',
      cwd: world.folder,
      approvalMode: 'ask',
      profileId: 'fictional',
    })
  const root = world.store.rootOf('target')!
  giveHeldWork(world, 'Held work')
  world.store.append(
    'target',
    world.store.nextOrdinal('target'),
    {
      type: 'work_rebriefed',
      piece: root.piece,
      brief: 'Do it',
      definitionOfDone: 'Done',
      by: root.owner,
    },
    world.clock++,
  )
  world.db
    .prepare(
      "UPDATE events SET payload = json_set(payload, '$.definitionOfDone', 42) WHERE session_id = 'target' AND type = 'work_rebriefed'",
    )
    .run()
  expect(() => world.store.workThatNames('target')).toThrow('unread done condition')
  const reads = snapshotWindowReads(join(world.folder, 'brobot2.sqlite'), world.db)
  let gate = Promise.resolve()
  let entered: (() => void) | undefined
  let prepared: unknown
  const read = vi.fn(
    async (query: Parameters<NonNullable<typeof reads.windowReader>['read']>[0]) => {
      const result = await reads.windowReader!.read(query)
      prepared = result
      entered?.()
      await gate
      return result
    },
  )
  const host = world.aHost({
    ...reads,
    deferStartupUntilFirstList: true,
    windowReader: { read, close: () => reads.windowReader!.close() },
    limitsWriterStamp: limitsWriterSampler(
      world.db,
      () => world.store.canReadFreshSnapshot?.() === true,
    ),
  })
  const resolve = () =>
    executeRuntimeCommand(host, world.window, {
      kind: 'resolveLink',
      target: 'brocrew://conversation/target',
    })
  expect(await resolve()).toMatchObject({ state: 'unavailable' })
  expect(prepared).toMatchObject({ kind: 'link-state', named: null })
  expect(host['waitsOnTheWorkOf'].get('target')).toContain('holder')
  host['waitsOnTheWorkOf'].delete('target')
  const previous = read.mock.calls.length
  let release!: () => void
  gate = new Promise<void>((done) => {
    release = done
  })
  const started = new Promise<void>((done) => {
    entered = done
  })
  const pending = resolve()
  try {
    await Promise.race([
      started,
      pending.then(() => {
        throw new Error('The link read finished before preparation.')
      }),
    ])
    expect(prepared).toMatchObject({ kind: 'link-state', named: null })
    const service = vi.spyOn(host['roster'], 'theServiceOf').mockReturnValue('unknown')
    try {
      release()
      expect(await pending).toMatchObject({ state: 'available', title: 'Fictional agent' })
      expect(read.mock.calls.length).toBeGreaterThan(previous)
      expect(host['waitsOnTheWorkOf'].get('target')).toContain('holder')
    } finally {
      service.mockRestore()
    }
  } finally {
    release()
  }
})

it('keeps none of what an overtaken link read found about who waits on whom', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('fictional', 'normal')
  for (const id of ['target', 'holder'])
    world.store.create({
      id,
      provider: 'claude',
      cwd: world.folder,
      approvalMode: 'ask',
      profileId: 'fictional',
    })
  giveHeldWork(world, 'Held work')
  const reads = snapshotWindowReads(join(world.folder, 'brobot2.sqlite'), world.db)
  let duringTheRead: (() => void) | undefined
  const host = world.aHost({
    ...reads,
    limitsWriterStamp: limitsWriterSampler(
      world.db,
      () => world.store.canReadFreshSnapshot?.() === true,
    ),
    windowReader: {
      read: async (query) => {
        const result = await reads.windowReader!.read(query)
        if (query.kind === 'link-state') duringTheRead?.()
        return result
      },
      close: () => reads.windowReader!.close(),
    },
  })
  const resolve = () => {
    // A write since the last draw makes this draw read again rather than answer from the cache.
    world.db.prepare('INSERT OR REPLACE INTO draft (slot, entry) VALUES (?, ?)').run('a', '{}')
    return executeRuntimeCommand(host, world.window, {
      kind: 'resolveLink',
      target: 'brocrew://conversation/target',
    })
  }
  expect(await resolve()).toMatchObject({ state: 'available' })
  expect(host['waitsOnTheWorkOf'].get('target')).toContain('holder')
  const whoWaitsOnWhom = () =>
    [host['waitsOnTheWorkOf'], host['waitsOnTheAnswerOf'], host['owesTheAnswersOf']].map(
      (relation) => structuredClone(relation.get('target')),
    )
  let asTheHostReadIt: ReturnType<typeof whoWaitsOnWhom> | undefined
  duringTheRead = () => {
    duringTheRead = undefined
    // Card 1355: the held work ends while the read is out, and the host reads the target as it is
    // now. The overtaken answer still draws, but its older relations must not replace these.
    world.store.append(
      'holder',
      world.store.nextOrdinal('holder'),
      { type: 'work_closed', piece: 'given', by: 'target' },
      world.clock++,
    )
    const cards = host['workCardReads']
    cards.stateOf('target', cards.cardReads(), rowsUnreadOnce())
    asTheHostReadIt = whoWaitsOnWhom()
  }
  expect(await resolve()).toMatchObject({ state: 'available', opens: { sessionId: 'target' } })
  expect(asTheHostReadIt?.[0]).toBeUndefined()
  expect(whoWaitsOnWhom()).toEqual(asTheHostReadIt)
})

it('reads a link again when a fold rewrite overtakes its reused read (card 1356)', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  world.anAgent('fictional', 'normal')
  for (const id of ['target', 'holder'])
    world.store.create({
      id,
      provider: 'claude',
      cwd: world.folder,
      approvalMode: 'ask',
      profileId: 'fictional',
    })
  giveHeldWork(world, 'Held work')
  // A fold row that the race rewrites in place: same ledger, same ordinal, so the newest ordinal
  // a reused fold is checked against does not move.
  const ordinal = world.store.nextOrdinal('holder')
  world.store.append(
    'holder',
    ordinal,
    { type: 'work_status_set', piece: 'given', line: 'Fictional line', by: 'holder' },
    world.clock++,
  )
  const file = join(world.folder, 'brobot2.sqlite')
  const engine = new WindowReadEngine(file)
  const link: WindowReadQuery = {
    kind: 'link-state',
    sessionId: 'target',
    represented: ['target'],
    nameNeeded: true,
  }
  let race = false
  const links: WindowReadQuery[] = []
  const read = vi.fn(async (query: WindowReadQuery) => {
    if (query.kind === 'link-state') {
      links.push(query)
      if (race && 'reuse' in query) {
        race = false
        // Commits after the link's dispatch sample, before the worker opens its snapshot.
        world.db
          .prepare(
            `UPDATE events SET type = 'work_closed', payload = ?
              WHERE session_id = 'holder' AND ordinal = ?`,
          )
          .run(JSON.stringify({ type: 'work_closed', piece: 'given', by: 'target' }), ordinal)
      }
    }
    return engine.read(query)
  })
  const host = world.aHost({
    windowWriterStamp: windowWriterSampler(world.db, () => true),
    windowReader: { read, close: async () => engine.close() },
  })
  expect('refused' in (await host.listConversations())).toBe(false)
  race = true
  links.length = 0
  const answer = await host['windowReads'].readAtStamp(link)
  const cold = new WindowReadEngine(file)
  try {
    expect(answer?.result).toEqual(cold.read(link))
  } finally {
    cold.close()
  }
  expect(answer?.result).toMatchObject({ kind: 'link-state', given: { value: [] } })
  // The overtaken read, then one again with the token and the rewritten owner.
  expect(links).toHaveLength(2)
  expect(links[1]).toMatchObject({ reuse: { changed: expect.arrayContaining(['holder']) } })
})
