import { afterEach, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import type { ConnectionView } from '../../src/shared/connection-views'
import type { Provider } from '../../src/shared/runtime-ipc'
import { connectionKindFixtures, serverKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { drawnReady } from './drawn'
import { mount, unmountAll, type Mounted } from './harness'
import { PROGRAM_NOT_HERE } from './program-not-here-fixture'

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }
afterEach(async () => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})

const SERVER = 'claude:fictional-server'
const server: ConnectionView = {
  id: SERVER,
  provider: 'claude',
  kind: 'claude-server',
  name: 'Build box',
  host: 'build-box',
  status: { state: 'usable', expiresAt: null },
}

/** The Providers page on a computer without Claude Code, with the Claude connections given. */
async function screen(claude: readonly ConnectionView[]): Promise<Mounted> {
  await page.viewport(1180, 900)
  providersBridge()
  const runtime = window.api.runtime
  const versions = runtime.providerVersions.bind(runtime)
  Object.assign(runtime, {
    providerVersions: async () => ({ ...(await versions()), claude: PROGRAM_NOT_HERE }),
    connectionKinds: async (provider: Provider) => [
      ...connectionKindFixtures(provider),
      serverKindFixture(provider, true),
    ],
    connectionViews: async (provider: Provider) => (provider === 'claude' ? claude : []),
  })
  const m = mount(
    SettingsScreen,
    { capabilities: null, warnings: null, clock: Date.now() },
    { width: 1180, height: 900 },
  )
  await settled()
  m.q('provider-tile-claude').click()
  await settled()
  return m
}
async function settled(): Promise<void> {
  await new Promise((done) => setTimeout(done, 80))
  await nextTick()
  await drawnReady()
}

it('draws a server connection with its models, and no "Not installed", without Claude Code here', async () => {
  const m = await screen([server])
  await expect.poll(() => m.q('provider-tile-claude').textContent).not.toContain('Not installed')
  const pane = () =>
    m.host.querySelector(`[data-cy="provider-connection"][data-connection="${SERVER}"]`)
  await expect.poll(pane).not.toBeNull()
  await expect.poll(() => pane()!.querySelector('[data-cy="provider-models-fold"]')).not.toBeNull()
})

it('says what a server needs, and the local kinds still say install, with no connections', async () => {
  const m = await screen([])
  await expect.poll(() => m.q('provider-tile-claude').textContent).toContain('Not installed')
  const empty = () => m.q('connections-empty')
  await expect.poll(() => empty().textContent).toContain('No connections yet. Add one to start.')
  expect(empty().textContent).not.toContain('then add a connection')
  expect((m.q('connection-add-claude-server') as HTMLButtonElement).disabled).toBe(false)
  for (const local of ['connection-add-sign-in', 'connection-add-api-key']) {
    const tile = m.q(local) as HTMLButtonElement
    expect(tile.disabled).toBe(true)
    expect(tile.textContent).toMatch(/Install Claude( Code)? first\./)
  }
})
