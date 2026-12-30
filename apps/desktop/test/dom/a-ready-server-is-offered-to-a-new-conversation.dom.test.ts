import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import type { AuthState, Provider, RuntimeBridge } from '../../src/shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import type { ConnectionView } from '../../src/shared/connection-views'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { connectionKindFixtures, serverKindFixture } from '../../look/fixtures/connection-reads'
import { useProfileSignIn } from '../../src/renderer/src/composables/useProfileSignIn'
import {
  runtime,
  installRuntimeScreenFixture,
  disposeRuntimeScreenFixture,
} from './runtime-screen-fixture'
import { mount } from './harness'
import { launchChoicesOn, pickOn, typeAPrompt } from './server-pick-fixture'

// Register the fixture's mocks before loading the root's composable imports.
const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const SERVER = 'codex:fictional-server'
const signedOut: AuthState = { state: 'absent', reason: 'No fictional login.' }
const ready: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const notSetUp: AuthState = {
  state: 'absent',
  server: 'not-signed-in',
  reason: 'Not signed in on the server.',
}

/** No sign-in or key on this computer; one server, absent until added. */
let server: { added: boolean; auth: AuthState }
let listeners: Set<Parameters<RuntimeBridge['onProvidersChanged']>[0]>
/** While set, the server's checks have not answered yet. */
let held: Promise<void> | null

const record: ProviderConnection = {
  id: SERVER,
  provider: 'codex',
  name: 'Build box',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  sshHost: 'build-box',
  enabled: true,
}
const view = (): ConnectionView => ({
  id: SERVER,
  provider: 'codex',
  kind: 'codex-server',
  name: 'Build box',
  host: 'build-box',
  status:
    server.auth.state === 'usable'
      ? { state: 'usable', expiresAt: null }
      : { state: 'absent', reason: 'Not signed in on the server.' },
})

/** The launch read as the host answers it: judged on the connection named, else the sign-in. */
function launchChoices(provider: Provider, connectionId?: string): ProviderLaunchChoices {
  const named = connectionId ?? `${provider}:sign-in`
  return launchChoicesOn(
    provider,
    named,
    named === SERVER ? server.auth : signedOut,
    provider === 'codex' && server.added
      ? [{ ...record, kind: 'codex-server', auth: server.auth }]
      : [],
  )
}

beforeEach(() => {
  installRuntimeScreenFixture()
  server = { added: false, auth: notSetUp }
  listeners = new Set()
  held = null
  for (const provider of ['claude', 'codex'] as const)
    useProfileSignIn(provider, DEFAULT_PROFILE_ID).auth = signedOut
  Object.assign(window.api.runtime, {
    providerLaunchChoices: async (input: { provider: Provider; connectionId?: string }) =>
      launchChoices(input.provider, input.connectionId),
    checkProviderAuth: async (input: { connectionId?: string }) => {
      if (input.connectionId !== SERVER) return signedOut
      await held
      return server.auth
    },
    connectionKinds: async (provider: Provider) => [
      ...connectionKindFixtures(provider),
      serverKindFixture(provider),
    ],
    connectionViews: async (provider: Provider) =>
      provider === 'codex' && server.added ? [view()] : [],
    providerConnections: async () => (server.added ? [record] : []),
    onProvidersChanged: (listener: Parameters<RuntimeBridge['onProvidersChanged']>[0]) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  runtime.createSession.mockResolvedValue({ refused: 'Fictional stop after the start.' } as never)
})
afterEach(disposeRuntimeScreenFixture)

/** The host registers the server and says its connections moved. */
function addServer(auth: AuthState): void {
  server = { added: true, auth }
  for (const listener of listeners) listener({ what: 'connections', provider: 'codex' })
}

async function windowWithNothingSetUp() {
  const screen = mount(RuntimeScreen, {}, { width: 1200, height: 900 })
  await expect.poll(() => screen.all('new-provider-setup').length).toBe(1)
  return screen
}

/** Picks the server in the New conversation picker and sends, as a person does. */
async function startsOnTheServer(screen: ReturnType<typeof mount>) {
  await expect.poll(() => screen.all('prompt-input').length).toBe(1)
  expect(screen.all('new-provider-setup')).toHaveLength(0)
  await pickOn(screen, 'codex', SERVER)
  await expect.poll(() => screen.q('model-picker-face').textContent).toContain('Build box')
  typeAPrompt(screen)
  await expect.poll(() => (screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  screen.q('send-prompt').click()
  await expect.poll(() => runtime.createSession.mock.calls.length).toBe(1)
  expect(runtime.createSession.mock.calls[0]![0]).toMatchObject({
    provider: 'codex',
    connectionId: SERVER,
  })
}

/** Opens Providers from the launcher and waits for the added server's own row. */
async function opensProviders(screen: ReturnType<typeof mount>) {
  screen.q('new-provider-setup').click()
  const check = () => screen.host.querySelector<HTMLButtonElement>('[data-cy="server-check"]')
  await expect.poll(check).not.toBeNull()
  await expect.poll(() => check()!.disabled).toBe(false)
  return check()!
}

async function saysReadyThenStartsThere(screen: ReturnType<typeof mount>) {
  await expect
    .poll(
      () =>
        screen.host.querySelector(`[data-cy="provider-connection"][data-connection="${SERVER}"]`)
          ?.textContent,
    )
    .toContain('Ready')
  screen.q('new-conversation').click()
  await startsOnTheServer(screen)
}

it('starts on a server that is ready when Providers first lists it', async () => {
  const screen = await windowWithNothingSetUp()
  addServer(ready)
  await opensProviders(screen)
  await saysReadyThenStartsThere(screen)
})

it('asks for a model where only the server is ready, also with one saved for this computer', async () => {
  const read = window.api.runtime.providerLaunchChoices
  window.api.runtime.providerLaunchChoices = async (input) => {
    const choices = await read(input)
    const lastPicked = { model: 'fictional-saved-model', effort: null }
    return { ...choices, list: { ...choices.list, lastPicked } } as ProviderLaunchChoices
  }
  const screen = await windowWithNothingSetUp()
  addServer(ready)
  await opensProviders(screen)
  screen.q('new-conversation').click()
  await expect
    .poll(() => screen.all('send-blocked')[0]?.querySelector('.notice-words')?.textContent?.trim())
    .toBe('Choose a model before sending.')
})

it('starts on a server once Check again in Providers finds it ready', async () => {
  const screen = await windowWithNothingSetUp()
  addServer(notSetUp)
  const check = await opensProviders(screen)
  server.auth = ready
  check.click()
  await saysReadyThenStartsThere(screen)
})

it('starts on a server whose check answered after Providers was left', async () => {
  const screen = await windowWithNothingSetUp()
  let answer!: () => void
  held = new Promise<void>((resolve) => {
    answer = resolve
  })
  addServer(notSetUp)
  screen.q('new-provider-setup').click()
  const check = () => screen.host.querySelector('[data-cy="server-connection"]')
  await expect.poll(check).not.toBeNull()
  expect(screen.q('server-line').textContent).toContain('Setting up on the server')
  screen.q('new-conversation').click()
  await expect.poll(check).toBeNull()
  expect(screen.q('new-provider-setup')).toBeTruthy()
  server.auth = ready
  answer()
  await new Promise((resolve) => setTimeout(resolve, 0))
  screen.q('new-provider-setup').click()
  await saysReadyThenStartsThere(screen)
})

it.each([
  [true, 'claude'],
  [false, 'codex'],
  // Only the provider picked on was refreshed. The other list still predates that pick.
  ['deleted', 'codex'],
] as const)('opens on the usable provider only before the first pick (%s)', async (first, tab) => {
  const box = { ...record, id: 'claude:box', provider: 'claude' as const }
  const local = {
    id: 'codex:sign-in',
    provider: 'codex',
    name: 'Subscription',
    kind: 'codex-subscription',
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
    auth: { state: 'stale', reason: 'This fictional sign-in expired.' },
  } as const
  window.api.runtime.providerLaunchChoices = async ({ provider, connectionId }) => ({
    ...launchChoicesOn(
      provider,
      connectionId ?? `${provider}:sign-in`,
      provider === local.provider ? local.auth : signedOut,
      provider === box.provider
        ? [{ ...box, kind: 'claude-server', auth: ready }]
        : provider === local.provider
          ? [local]
          : [],
    ),
    beforeFirstPick: first === true || (first === 'deleted' && provider === local.provider),
  })
  const screen = mount(RuntimeScreen, {}, { width: 1200, height: 900 })
  await expect.poll(() => screen.all('model-picker-face').length).toBe(1)
  screen.q('model-picker-face').click()
  const checked = (provider: string) =>
    (screen.q(`model-picker-choose-${provider}`) as HTMLInputElement).checked
  await expect.poll(() => checked(tab)).toBe(true)
  if (first === true) {
    await expect
      .poll(() => screen.q('model-picker-said').textContent)
      .toContain('Choose a connection.')
    const selected = screen.host.querySelector('[data-cy="model-picker-connection"] input:checked')
    expect(selected).toBeNull()
  }
  const other = tab === 'claude' ? 'codex' : 'claude'
  screen.q(`model-picker-choose-${other}`).click()
  await expect.poll(() => checked(other)).toBe(true)
})
