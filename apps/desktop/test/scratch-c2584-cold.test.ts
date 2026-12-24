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

  it('timing: a giver of many owners, first and later reads on a second store', async () => {
    await world.bringIdentityIntoBeing('worker-1')
    const pm = await world.personOpens('pm-1')
    const N = Number(process.env.SCRATCH_OWNERS ?? 200)
    const tools = agentToolsFor(world.host, pm)
    for (let n = 0; n < N; n++) {
      const given = await callOn(tools, 'give_work', newConversationGive('worker-1', `task ${String(n)}`, `brief ${String(n)}`))
      if (given.outcome !== 'ok') throw new Error(JSON.stringify(given))
    }
    await world.host.close(pm, world.window)
    const store = createSessionStore(world.db, world.tick)
    const ms = (run: () => unknown): string => {
      const t = performance.now()
      run()
      return (performance.now() - t).toFixed(1)
    }
    const times: string[] = []
    for (let n = 0; n < 4; n++) times.push(ms(() => store.piecesGivenBy(pm, undefined, 'open')))
    const again = createSessionStore(world.db, world.tick)
    const fresh = ms(() => again.piecesGivenBy(pm, undefined, 'open'))
    console.log(`TIMING owners=${String(N)} pieces=${String(store.piecesGivenBy(pm).length)} calls on one store (ms): ${times.join(', ')}; first call on another new store: ${fresh}`)
  }, 600_000)
})
