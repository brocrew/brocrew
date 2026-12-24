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
  const framesOf = (): string => {
    Error.stackTraceLimit = 100
    return (new Error().stack ?? '')
      .split('\n')
      .slice(2, 40)
      .filter((line) => line.includes('/src/main/'))
      .map((line) => line.trim().replace(/^at /, '').replace(/\(.*\/src\/main\//, '(').replace(/^.*\/src\/main\//, ''))
      .join(' < ')
  }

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
    const real = store.piecesGivenBy.bind(store)
    const seen: string[] = []
    const foldedOnMain = vi.spyOn(store, 'piecesGivenBy').mockImplementation((...args) => {
      seen.push(`${String(args[0])}${args[2] === 'open' ? ' open' : ' all'} :: ${framesOf()}`)
      return real(...args)
    })
    asked.length = 0
    return { pm, worker, next: world.buildHost(store), foldedOnMain, seen }
  }

  const probeOne = async (label: string, run: (ctx: Awaited<ReturnType<typeof theAppDiesHoldingTheWork>>) => Promise<void>, workerGivesToo: boolean) => {
    const ctx = await theAppDiesHoldingTheWork(workerGivesToo)
    const seen = ctx.seen
    await run(ctx)
    await new Promise((resolve) => setTimeout(resolve, 600))
    console.log(`PROBE ${label}: ${seen.length} main calls\n` + seen.map((line) => '  ' + line).join('\n'))
  }

  it('probe: resume the giver', async () => {
    await probeOne('resume giver', async ({ pm, next }) => { await next.resumeSession(pm, world.window) }, true)
  })
  it('probe: resume the worker', async () => {
    await probeOne('resume worker', async ({ worker, next }) => { await next.resumeSession(worker, world.window) }, true)
  })
  it('probe: resume the giver and send', async () => {
    await probeOne('giver send', async ({ pm, next }) => {
      await next.resumeSession(pm, world.window)
      await next.startAndSend(pm, 'hello', world.window)
    }, true)
  })
})
