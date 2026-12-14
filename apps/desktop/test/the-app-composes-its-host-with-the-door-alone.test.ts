import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { providerHomesRoot } from '../src/main/profiles'
import type { RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { composeRuntimeHost } from '../src/main/runtime-host-composition'
import { openScratchApp, wiringOver } from './helpers/composed-app'

/**
 * Host tests stand in for the connections, so they cannot see what the app itself hands the host.
 * These run the app's own composition and read exactly that: a door over the app's connections,
 * which chooses by the app's own saved keys and sign-ins, and none of the pieces a host once
 * launched with on no connection.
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

// A Mac would ask its keychain; every platform here reads the scratch login file instead.
vi.mock('../src/main/connections/claude/subscription', async (original) => {
  const product = await original<typeof import('../src/main/connections/claude/subscription')>()
  return { ...product, machineLoginHeld: () => product.machineLoginHeld('linux') }
})
vi.mock('electron', async () => (await import('./helpers/composed-app')).electronStandIn)
vi.mock('../src/main/db/start-window-reader', () => ({ startWindowReader: () => undefined }))
vi.mock('../src/main/db/start-limits-reader', () => ({ startLimitsReader: () => undefined }))

let app: ReturnType<typeof openScratchApp>

beforeEach(() => {
  composed.deps.length = 0
  app = openScratchApp()
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(app.folder, 'claude-config'))
  vi.stubEnv('CLAUDE_SECURESTORAGE_CONFIG_DIR', undefined)
})

afterEach(() => app.close())

/** The app composed once, with what it handed its host. */
async function composedApp() {
  const wiring = wiringOver(app.database)
  const host = await composeRuntimeHost(app.database, wiring)
  expect(wiring.pluginController.receiveMessages).toHaveBeenCalledWith(host.messageFromPlugin)
  expect(composed.deps).toHaveLength(1)
  const deps = composed.deps[0] as RuntimeHostDeps
  expect(deps.door, 'the app supplies the door').toBeDefined()
  return { host, deps, door: deps.door as NonNullable<RuntimeHostDeps['door']> }
}

/** A new key connection of the app's own, with a made-up key. */
async function addedKey(door: NonNullable<RuntimeHostDeps['door']>, provider: 'claude' | 'codex') {
  const key = 'sk-fictional-added-key-0000' // gitleaks:allow — a made-up key
  const added = await door.keys.add({ provider, name: 'Fern work key', key })
  if ('refused' in added) throw new Error(added.refused)
  return added.connection
}

it('the app hands its host a door over its own connections, and no launch on no connection', async () => {
  const { host, deps, door } = await composedApp()
  expect(door.chosen('claude').id).toBe('claude:sign-in')
  expect(door.chosen('codex').id).toBe('codex:sign-in')
  // A connection the app records is one the door knows: it reads the app's own database.
  const added = await addedKey(door, 'codex')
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

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: Settings treats a sealed-only key as missing and leaves the old row alone`, async () => {
    const row = { provider, sealed: 'fictional-sealed-key', updated_at: 1 }
    app.database
      .prepare('INSERT INTO provider_api_key (provider, sealed, updated_at) VALUES (?, ?, ?)')
      .run(row.provider, row.sealed, row.updated_at)
    const { host, door } = await composedApp()
    const missing = { set: false, inUse: false, setAt: null }
    try {
      const status = await host.apiKeyStatus(provider)
      expect(status).toMatchObject(missing)
      expect(status).not.toHaveProperty('unreadableReason')

      const saved = await door.keys.set(provider, 'sk-fictional-built-in-key-0000')
      expect(saved).not.toHaveProperty('refused')
      expect(saved.status).toMatchObject({ set: true, inUse: true })
      expect((await door.keys.forget(provider)).status).toMatchObject(missing)
      expect(
        app.database.prepare('SELECT * FROM provider_api_key WHERE provider = ?').get(provider),
      ).toEqual(row)
    } finally {
      await host.closeAll()
    }
  })

  it(`${provider}: with a saved key and no sign-in, the app's door picks the key connection`, async () => {
    const { host, door } = await composedApp()
    expect(door.chosen(provider).id).toBe(`${provider}:sign-in`)

    const added = await addedKey(door, provider)
    expect(door.chosen(provider).id, 'an added connection with its own key').toBe(added.id)

    expect(await door.keys.set(provider, 'sk-fictional-built-in-key-0000')).not.toHaveProperty(
      'refused',
    )
    expect(door.chosen(provider).id, 'the built-in key').toBe(`${provider}:api-key`)
    await host.closeAll()
  })

  it(`${provider}: with a sign-in here, a saved key is not taken unasked`, async () => {
    const signIn = {
      claude: join(app.folder, 'claude-config', '.credentials.json'),
      codex: join(providerHomesRoot(app.folder), 'codex-sign-ins', 'workspace', 'auth.json'),
    }[provider]
    mkdirSync(dirname(signIn), { recursive: true })
    writeFileSync(signIn, '{}')
    const { host, door } = await composedApp()

    expect(await door.keys.set(provider, 'sk-fictional-built-in-key-0000')).not.toHaveProperty(
      'refused',
    )
    expect(door.chosen(provider).id).toBe(`${provider}:sign-in`)
    await host.closeAll()
  })
}
