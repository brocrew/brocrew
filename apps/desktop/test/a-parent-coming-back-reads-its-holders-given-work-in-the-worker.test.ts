import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'
import { createSessionStore } from '../src/main/db/session-store'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { callOn } from './helpers/call-tool'
import { permissionCardOn } from './helpers/permission-card-on'
import { snapshotWindowReads } from './helpers/snapshot-window-reads'
import { newConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'
import { ProviderDouble } from './lib/provider-double'
import { aToolWatchingWorld } from './lib/tool-watching-world'

/**
 * A parent coming back after the app died is told about the work it gave that nothing drives.
 * Whether a holder is waiting on work of its own decides that, and a holder's open given work folds
 * every ledger it gave to, so with a window worker it is read there and never on main.
 */
describe('a parent coming back reads its holders given work in the window worker', () => {
  const asked: WindowReadQuery['kind'][] = []
  const world = aToolWatchingWorld({
    prefix: 'parent-back-worker',
    clockStart: 9_000_000,
    resources: true,
    makeRuntime: (provider, { handles, issued }) => new ProviderDouble(provider, handles, issued),
    extraDeps: ({ userData, db }) => {
      const reads = snapshotWindowReads(join(userData, 'brobot2.sqlite'), db)
      const reader = reads.windowReader!
      return {
        ...reads,
        windowReader: {
          read: (query, signal) => {
            asked.push(query.kind)
            return reader.read(query, signal)
          },
          close: () => reader.close(),
        },
      }
    },
  })
  const events = (id: string) => world.store.events(id).map((entry) => entry.event)
  const cardOn = permissionCardOn(events)
  const toldAbout = (parent: string) =>
    events(parent).filter(
      (event) => event.type === 'user_turn' && event.text.includes('not being worked on'),
    )

  /** A parent gave a worker a piece, the worker is mid-turn, and the app dies. */
  const theAppDiesHoldingTheWork = async (workerGivesToo: boolean) => {
    for (const profile of ['worker-1', 'worker-2']) await world.bringIdentityIntoBeing(profile)
    const pm = await world.personOpens('pm-1')
    const given = await callOn(
      agentToolsFor(world.host, pm),
      'give_work',
      newConversationGive('worker-1', 'the work', 'the work'),
    )
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    const worker = given.agent as string
    await cardOn(worker)
    if (workerGivesToo) {
      const below = await callOn(
        agentToolsFor(world.host, worker),
        'give_work',
        newConversationGive('worker-2', 'below', 'below'),
      )
      expect(below.outcome, JSON.stringify(below)).toBe('ok')
    }
    await world.host.close(pm, world.window)
    world.window.alive = false
    // A second store object, as a new launch has.
    const store = createSessionStore(world.db, world.tick)
    const foldedOnMain = vi.spyOn(store, 'piecesGivenBy')
    asked.length = 0
    return { pm, worker, next: world.buildHost(store), foldedOnMain }
  }

  it('tells the parent about a holder that waits on nothing, with no holder fold on main', async () => {
    const { pm, worker, next, foldedOnMain } = await theAppDiesHoldingTheWork(false)
    await next.resumeSession(pm, world.window)
    await waitFor(() => toldAbout(pm).length === 1, 'the parent to be told')
    expect(foldedOnMain.mock.calls.filter(([giver]) => giver === worker)).toEqual([])
  })

  it('says nothing about a holder waiting on its own open work, with no holder fold on main', async () => {
    const { pm, worker, next, foldedOnMain } = await theAppDiesHoldingTheWork(true)
    await next.resumeSession(pm, world.window)
    await waitFor(
      () => asked.filter((kind) => kind === 'pieces-given').length >= 2,
      'the holders open given work to be read',
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(toldAbout(pm)).toEqual([])
    expect(foldedOnMain.mock.calls.filter(([giver]) => giver === worker)).toEqual([])
  })

  it('a conversation starting takes what it holds from a worker read of its own open given work, never from main', async () => {
    const { worker, next, foldedOnMain } = await theAppDiesHoldingTheWork(true)
    await next.resumeSession(worker, world.window)
    const held = (next as unknown as { heldAsLastRead: Map<string, ReadonlyMap<string, string>> })
      .heldAsLastRead
    await waitFor(() => held.has(worker), 'the start to take what the conversation holds')
    expect(foldedOnMain.mock.calls.filter(([giver]) => giver === worker)).toEqual([])
  })
})
