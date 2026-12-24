import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import type { AuthState, Provider, RuntimeBridge } from '../../src/shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import type { OfferedConnection, ProviderLaunchChoices } from '../../src/shared/provider-launch'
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

const ready: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const unchecked: AuthState = { state: 'unknown', reason: 'No fictional answer.' }

describe.each(['claude', 'codex'] as const)('with a key and no working subscription: %s', (on) => {
  const [SIGN_IN, KEY, SERVER] = [`${on}:sign-in`, `${on}:api-key`, `${on}:fictional-server`]
  const row = (id: string, name: string, more: object = {}): ProviderConnection => ({
    id,
    provider: on,
    name,
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
    ...more,
  })
  let records: ProviderConnection[]
  let listeners: Set<Parameters<RuntimeBridge['onProvidersChanged']>[0]>

  const kindOf = (id: string) =>
    id === SERVER ? `${on}-server` : id === KEY ? `${on}-api-key` : `${on}-subscription`
  const authOf = (id: string) => (id === SIGN_IN ? unchecked : ready)
  const offered = (): OfferedConnection[] =>
    records.map((one) => ({ ...one, kind: kindOf(one.id), auth: authOf(one.id) }))
  /** As the host answers it: judged on the connection named, else on the subscription. */
  const choices = (provider: Provider, id?: string): ProviderLaunchChoices =>
    provider === on
      ? launchChoicesOn(on, id ?? SIGN_IN, authOf(id ?? SIGN_IN), offered())
      : launchChoicesOn(provider, id ?? `${provider}:sign-in`, unchecked, [])
  const moved = () => {
    for (const listener of listeners) listener({ what: 'connections', provider: on })
  }

  beforeEach(() => {
    installRuntimeScreenFixture()
    records = [
      row(SIGN_IN, 'Subscription'),
      row(KEY, 'This computer', { authMethod: 'api-key', credentialSource: 'saved-key' }),
    ]
    listeners = new Set()
    for (const provider of ['claude', 'codex'] as const)
      useProfileSignIn(provider, DEFAULT_PROFILE_ID).auth = unchecked
    Object.assign(window.api.runtime, {
      providerLaunchChoices: async (input: { provider: Provider; connectionId?: string }) =>
        choices(input.provider, input.connectionId),
      checkProviderAuth: async (input: { connectionId?: string }) =>
        authOf(input.connectionId ?? SIGN_IN),
      connectionKinds: async (provider: Provider) => [
        ...connectionKindFixtures(provider),
        serverKindFixture(provider),
      ],
      connectionViews: async () => [],
      providerConnections: async () => records,
      onProvidersChanged: (listener: Parameters<RuntimeBridge['onProvidersChanged']>[0]) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    })
    runtime.createSession.mockResolvedValue({ refused: 'Fictional stop after the start.' } as never)
  })
  afterEach(disposeRuntimeScreenFixture)

  /** The page as this computer's key was last chosen on it, a server added since and chosen now. */
  async function choosesTheNewServer() {
    const screen = mount(RuntimeScreen, {}, { width: 1200, height: 900 })
    const face = () => screen.q('model-picker-face').textContent
    await expect.poll(() => screen.all('model-picker-face').length).toBe(1)
    await pickOn(screen, on, KEY)
    await expect.poll(face).toContain('This computer')
    records = [...records, row(SERVER, 'Build box', { sshHost: 'build-box' })]
    moved()
    await pickOn(screen, on, SERVER)
    return { screen, face }
  }

  it('a server added since BroCrew started stays chosen, and the conversation starts there', async () => {
    const { screen, face } = await choosesTheNewServer()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(face()).toContain('Build box')
    typeAPrompt(screen)
    await expect.poll(() => (screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
    screen.q('send-prompt').click()
    await expect.poll(() => runtime.createSession.mock.calls.length).toBe(1)
    expect(runtime.createSession.mock.calls[0]![0]).toMatchObject({
      provider: on,
      connectionId: SERVER,
    })
  })

  it('a chosen server that is removed is no longer chosen', async () => {
    const { face } = await choosesTheNewServer()
    records = records.filter(({ id }) => id !== SERVER)
    moved()
    await expect.poll(face).not.toContain('Build box')
  })
})
