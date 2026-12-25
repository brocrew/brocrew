import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { allProviderCapabilities } from '../../../../packages/runtime/src/capabilities'
import { providersBridge } from '../../look/fixtures/providers'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import ProviderSetupAtLaunch from '../../src/renderer/src/components/ProviderSetupAtLaunch.vue'
import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import type { Provider } from '../../src/shared/runtime-ipc'
import { createModelLists } from '../lib/provider-launch-fixture'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { forgetProfileSignIns } from '../../src/renderer/src/composables/useProfileSignIn'
import { mount, unmountAll } from './harness'

/** Every module here loads as a released build's window does. */
vi.hoisted(() => Object.assign(globalThis, { __BROCREW_RELEASE_BUILD__: true }))

beforeEach(() => {
  providersBridge()
})
afterEach(() => {
  unmountAll()
  forgetProfileSignIns()
})

const list = (provider: Provider): ModelList => ({
  provider,
  notAsked: null,
  standIn: null,
  models: [{ id: `${provider}-model`, label: 'A model', isDefault: true, addedBy: 'the-provider' }],
  lastPicked: null,
  startsOn: null,
})

it('leaves OpenCode out of the New conversation picker', async () => {
  const m = mount(NewConversation, {
    busy: false,
    error: null,
    draft: 'Write a menu',
    handing: createAttachmentBook().handing(NEW_CONVERSATION),
    defaultProvider: 'claude',
    providerReadiness: { claude: true, codex: true, opencode: true },
    defaultApprovalMode: 'ask',
    approvalDefaultChosen: true,
    capabilities: null,
    choices: { ...NO_LAUNCH_CHOICES },
    lists: createModelLists(() => ({
      modelList: async ({ provider }: { provider: Provider }) => list(provider),
      addHandAddedModel: async () => [],
      deleteHandAddedModel: async () => [],
    })),
  })
  await vi.waitFor(() => m.q('model-picker-face').click())
  await vi.waitFor(() => expect(m.all('model-picker-choose-codex')).toHaveLength(1))
  expect(m.all('model-picker-choose-claude')).toHaveLength(1)
  expect(m.all('model-picker-choose-opencode')).toHaveLength(0)
})

it('leaves OpenCode out of Settings, Providers', async () => {
  const m = mount(
    SettingsScreen,
    { tab: 'providers', capabilities: CAPABILITY_FIXTURE, warnings: null, clock: 1 },
    { width: 1180, height: 1000 },
  )
  await vi.waitFor(() => expect(m.all('provider-tile-codex')).toHaveLength(1))
  expect(m.all('provider-tile-claude')).toHaveLength(1)
  expect(m.all('provider-tile-opencode')).toHaveLength(0)
})

it('starts in Settings when all that is set up is an OpenCode connection, which it does not offer', async () => {
  const runtime = window.api.runtime
  const kept = await runtime.providerConnections()
  runtime.checkProviderAuth = async () => ({ state: 'absent', reason: 'Never signed in here.' })
  runtime.providerConnections = async () => [
    ...kept,
    {
      id: 'kept-by-another-build',
      provider: 'opencode',
      name: 'Ollama',
      authMethod: 'none',
      credentialSource: 'none',
      baseUrl: 'http://127.0.0.1:11434/v1',
      enabled: true,
    },
  ]
  const open = vi.fn()
  mount(ProviderSetupAtLaunch, { onOpenProviders: open })
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1))
})

it('leaves OpenCode out of Settings, Tools', async () => {
  const capabilities = allProviderCapabilities()
  expect(capabilities.opencode.externalMcpServers.state).toBe('available')
  const m = mount(
    SettingsScreen,
    { tab: 'tools', capabilities, warnings: null, clock: 1 },
    { width: 1180, height: 1000 },
  )
  await vi.waitFor(() => expect(m.all('tools-provider-codex')).toHaveLength(1))
  expect(m.all('tools-provider-claude')).toHaveLength(1)
  expect(m.q('tools-register').textContent).not.toMatch(/opencode/i)
})
