import { afterEach, beforeEach, expect, it } from 'vitest'
import { launchChoicesOn, pickOn, typeAPrompt } from './server-pick-fixture'
import type { ProviderConnection } from '@brobot2/shared'
import type { AuthState, Provider, ProviderVersion } from '../../src/shared/runtime-ipc'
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

// Register the fixture's mocks before loading the root's composable imports.
const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const HERE = 'claude:sign-in'
const SERVER = 'claude:fictional-server'
const signedOut: AuthState = { state: 'absent', reason: 'No fictional login.' }
const ready: AuthState = { state: 'usable', login: 'account', expiresAt: null }

/** Claude Code is not installed on this computer. */
const NOT_HERE: ProviderVersion = {
  version: null,
  reason: 'No fictional installed program.',
  program: {
    standing: 'missing',
    from: null,
    path: null,
    version: null,
    tested: null,
    said: 'No fictional Claude Code on this computer.',
    help: null,
    update: null,
    others: [],
    updatedFrom: null,
  },
}

/** This computer's own Claude sign-in, as its check answers. */
let localAuth: AuthState

const here = (): ProviderConnection & { kind: string; auth: AuthState } => ({
  id: HERE,
  provider: 'claude',
  name: 'Subscription',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  enabled: true,
  kind: 'claude-subscription',
  auth: localAuth,
})
const server: ProviderConnection = {
  id: SERVER,
  provider: 'claude',
  name: 'Build box',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  sshHost: 'build-box',
  enabled: true,
}
const view = (): ConnectionView => ({
  id: SERVER,
  provider: 'claude',
  kind: 'claude-server',
  name: 'Build box',
  host: 'build-box',
  status: { state: 'usable', expiresAt: null },
})

const authOf = (provider: Provider, connectionId?: string): AuthState =>
  connectionId === SERVER ? ready : provider === 'claude' ? localAuth : signedOut

/** The launch read as the host answers it: judged on the connection named, else the sign-in. */
const launchChoices = (provider: Provider, connectionId?: string): ProviderLaunchChoices =>
  launchChoicesOn(
    provider,
    connectionId ?? `${provider}:sign-in`,
    authOf(provider, connectionId),
    provider === 'claude' ? [here(), { ...server, kind: 'claude-server', auth: ready }] : [],
  )

beforeEach(() => {
  installRuntimeScreenFixture()
  localAuth = signedOut
  for (const provider of ['claude', 'codex'] as const)
    useProfileSignIn(provider, DEFAULT_PROFILE_ID).auth = signedOut
  Object.assign(window.api.runtime, {
    providerVersions: async () => ({ claude: NOT_HERE }),
    providerLaunchChoices: async (input: { provider: Provider; connectionId?: string }) =>
      launchChoices(input.provider, input.connectionId),
    checkProviderAuth: async (input: { provider: Provider; connectionId?: string }) =>
      authOf(input.provider, input.connectionId),
    connectionKinds: async (provider: Provider) => [
      ...connectionKindFixtures(provider),
      serverKindFixture(provider),
    ],
    connectionViews: async (provider: Provider) => (provider === 'claude' ? [view()] : []),
    providerConnections: async () => [server],
    onProvidersChanged: () => () => {},
  })
  runtime.createSession.mockResolvedValue({ refused: 'Fictional stop after the start.' } as never)
})
afterEach(disposeRuntimeScreenFixture)

/** Picks the Claude connection named in the New conversation picker and types a prompt. */
async function pickAndType(screen: ReturnType<typeof mount>, connectionId: string) {
  await expect.poll(() => screen.all('model-picker-face').length).toBe(1)
  await pickOn(screen, 'claude', connectionId)
  await expect.poll(() => screen.all('prompt-input').length).toBe(1)
  typeAPrompt(screen)
}

it('starts on a ready Claude server when this computer has no Claude Code', async () => {
  const screen = mount(RuntimeScreen, {}, { width: 1200, height: 900 })
  await pickAndType(screen, SERVER)
  await expect.poll(() => screen.q('model-picker-face').textContent).toContain('Build box')
  await expect.poll(() => (screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  expect(screen.host.textContent).not.toContain("Claude isn't set up")
  expect(screen.host.textContent).not.toContain('No fictional Claude Code on this computer.')
  screen.q('send-prompt').click()
  await expect.poll(() => runtime.createSession.mock.calls.length).toBe(1)
  expect(runtime.createSession.mock.calls[0]![0]).toMatchObject({
    provider: 'claude',
    connectionId: SERVER,
  })
})

it('keeps this computer’s own signed-in Claude from sending while Claude Code is not installed', async () => {
  localAuth = ready
  const screen = mount(RuntimeScreen, {}, { width: 1200, height: 900 })
  await pickAndType(screen, HERE)
  await expect.poll(() => screen.host.textContent).toContain("Claude isn't set up")
  expect(screen.host.textContent).toContain('No fictional Claude Code on this computer.')
  expect((screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(true)
  expect(runtime.createSession).not.toHaveBeenCalled()
})
