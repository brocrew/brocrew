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
