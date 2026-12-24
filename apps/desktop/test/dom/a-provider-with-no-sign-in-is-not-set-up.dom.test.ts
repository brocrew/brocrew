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
import { PROGRAM_NOT_HERE } from './program-not-here-fixture'

afterEach(unmountAll)

const needsSetup = (provider: Provider): ModelList => ({
  provider,
  notAsked: { ok: false, reason: 'refused', setupRequired: true, detail: 'Nothing is set up.' },
  standIn: null,
  models: [],
  lastPicked: null,
  startsOn: null,
})

/** What the start page says of each provider when neither can start. */
async function startPageSays(programs: object | null = null) {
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
    programs,
  })
  await new Promise((done) => setTimeout(done, 0))
  await nextTick()
  await drawnReady()
  return m.all('provider-readiness-failure').map((line) => line.textContent?.trim())
}

it('says a provider that offers no sign-in is not set up', async () => {
  providersBridge()
  // Codex stands for a provider whose kinds take an address or a key, never a sign-in.
  window.api.runtime.connectionKinds = async (provider) =>
    provider === 'claude'
      ? connectionKindFixtures(provider)
      : [localKindFixture(provider), endpointKindFixture(provider)]
  const lines = await startPageSays()
  expect(lines).toContain("Claude isn't signed in.")
  expect(lines).toContain("Codex isn't set up.")
})

it.each([
  ['missing', "Claude isn't set up."],
  ['tested', "Claude isn't signed in."],
])('says of a provider whose program is %s here: %s', async (standing, said) => {
  providersBridge()
  const lines = await startPageSays({ claude: { ...PROGRAM_NOT_HERE.program, standing } })
  expect(lines).toContain(said)
})
