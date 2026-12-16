import { LinkStateReads } from '../src/main/runtime/link-state'
import { afterEach, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { aServiceWorld } from './helpers/a-service-world'
import { snapshotWindowReads } from './helpers/snapshot-window-reads'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import { WindowReadUnavailable } from '../src/main/database/window-reads'

const worlds: ReturnType<typeof aServiceWorld>[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const world of worlds.splice(0)) await world.cleanUp()
})

it('prepares the first link off main, caches the answer and rejects a retitle during the read', async () => {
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
  gate = new Promise<void>((done) => {
    release = done
  })
  const started = new Promise<void>((done) => {
    entered = done
  })
  const pending = resolve()
  await started
  host.retitleForAPerson(root.piece, 'After wait')
  release!()
  expect(await pending).toMatchObject({ state: 'unavailable' })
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
  const root = world.store.rootOf('target')!
  world.store.recordGive(
    {
      piece: 'given',
      parent: root.piece,
      number: 1,
      owner: 'holder',
      givenBy: 'target',
      title: 'Nonempty work',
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
      title: 'Nonempty work',
      brief: 'Do it',
    },
    world.clock++,
  )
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
  const reads = snapshotWindowReads(join(world.folder, 'brobot2.sqlite'), world.db)
  const host = world.aHost({
    ...reads,
    deferStartupUntilFirstList: true,
    limitsWriterStamp: limitsWriterSampler(
      world.db,
      () => world.store.canReadFreshSnapshot?.() === true,
    ),
  })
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
