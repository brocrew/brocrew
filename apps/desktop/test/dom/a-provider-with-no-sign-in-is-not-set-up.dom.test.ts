import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import type { Provider } from '../../src/shared/runtime-ipc'
import {
  connectionKindFixtures,
  endpointKindFixture,
  localKindFixture,
} from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { createModelLists } from '../lib/provider-launch-fixture'
import { drawnReady } from './drawn'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

const needsSetup = (provider: Provider): ModelList => ({
  provider,
  notAsked: { ok: false, reason: 'refused', setupRequired: true, detail: 'Nothing is set up.' },
  standIn: null,
  models: [],
  lastPicked: null,
  startsOn: null,
})

it('says a provider that offers no sign-in is not set up', async () => {
  providersBridge()
  // Codex stands for a provider whose kinds take an address or a key, never a sign-in.
  window.api.runtime.connectionKinds = async (provider) =>
    provider === 'claude'
      ? connectionKindFixtures(provider)
      : [localKindFixture(provider), endpointKindFixture(provider)]
  const lists = createModelLists(() => ({
    modelList: async ({ provider }) => needsSetup(provider),
    addHandAddedModel: async () => [],
    deleteHandAddedModel: async () => [],
  }))
  // The page says why from what each provider's list read answered.
  await lists.read('claude')
  await lists.read('codex')
  const m = mount(NewConversation, {
    busy: false,
    error: null,
    draft: '',
    defaultProvider: 'codex',
    providerReadiness: { claude: false, codex: false },
    defaultApprovalMode: 'ask',
    approvalDefaultChosen: true,
    capabilities: null,
    choices: NO_LAUNCH_CHOICES,
    lists,
  })
  await new Promise((done) => setTimeout(done, 0))
  await nextTick()
  await drawnReady()

  const lines = m.all('provider-readiness-failure').map((line) => line.textContent?.trim())
  expect(lines).toContain("Claude isn't signed in.")
  expect(lines).toContain("Codex isn't set up.")
})
