import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { composeRuntimeHost } from '../src/main/runtime-host-composition'
import { openScratchApp, wiringOver } from './helpers/composed-app'

/**
 * Host tests stand in for the connections, so they cannot see what the app itself hands the host.
 * This one runs the app's own composition and reads exactly that: a door over the app's
 * connections, and none of the pieces a host once launched with on no connection.
 */

/** What the composition handed each host it built; the host itself is the product's. */
const composed = vi.hoisted(() => ({ deps: [] as object[] }))
vi.mock('../src/main/runtime/runtime-host', async (original) => {
  const product = await original<typeof import('../src/main/runtime/runtime-host')>()
  return {
    ...product,
    RuntimeHost: class extends product.RuntimeHost {
      constructor(deps: RuntimeHostDeps) {
        composed.deps.push(deps)
        super(deps)
      }
    },
  }
})

vi.mock('electron', async () => (await import('./helpers/composed-app')).electronStandIn)
vi.mock('../src/main/db/start-window-reader', () => ({ startWindowReader: () => undefined }))
vi.mock('../src/main/db/start-limits-reader', () => ({ startLimitsReader: () => undefined }))

let app: ReturnType<typeof openScratchApp>

beforeEach(() => {
  composed.deps.length = 0
  app = openScratchApp()
})

afterEach(() => app.close())

it('the app hands its host a door over its own connections, and no launch on no connection', async () => {
  const host = await composeRuntimeHost(app.database, wiringOver(app.database))
  expect(composed.deps).toHaveLength(1)
  const deps = composed.deps[0] as RuntimeHostDeps

  expect(deps.door, 'the app supplies the door').toBeDefined()
  const door = deps.door as NonNullable<RuntimeHostDeps['door']>
  expect(door.chosen('claude').id).toBe('claude:sign-in')
  expect(door.chosen('codex').id).toBe('codex:sign-in')
  // A connection the app records is one the door knows: it reads the app's own database.
  const added = deps.addConnection!({ provider: 'codex', name: 'Fern work key' })
  expect(door.recorded().map((one) => one.id)).toContain(added.id)

  for (const fallback of [
    'createRuntime',
    'prepareProviderHome',
    'connectionFor',
    'removedConnection',
    'listConnections',
    'prepareProviderLaunch',
  ]) {
    expect(deps, `${fallback} is a launch outside the door`).not.toHaveProperty(fallback)
  }
  await host.closeAll()
})
