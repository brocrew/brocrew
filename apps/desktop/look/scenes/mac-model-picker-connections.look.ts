import type { ProviderConnection } from '@brobot2/shared'
import ModelPicker from '../../src/renderer/src/components/ModelPicker.vue'
import { createModelLists } from '../../test/lib/model-lists-fixture'
import { offered } from '../../test/dom/provider-launch.fixture'
import { scene, crop, boxOf } from '../capture'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'

/**
 * 🎨 **The model picker's Connection list** — each connection's status beside its name: ChatGPT
 * ready, an API key that needs attention. Fake data only.
 */
const connections: (ProviderConnection & { description: string })[] = [
  {
    id: 'codex:sign-in',
    provider: 'codex',
    name: 'ChatGPT',
    description: 'Writing and research',
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
  },
  {
    id: 'codex:api-key',
    provider: 'codex',
    name: 'API key',
    description: 'Metered experiments',
    authMethod: 'api-key',
    credentialSource: 'provider-api-key',
    enabled: true,
  },
]

scene('mac-model-picker-connections', async (stage) => {
  wearTheme('crew-night')
  providersBridge()
  window.api.runtime.providerConnections = async () => connections
  const lists = createModelLists(() => ({
    providerLaunchChoices: async ({ provider }) => ({
      list: {
        provider,
        notAsked: null,
        standIn: null,
        startsOn: null,
        lastPicked: null,
        models: [
          { id: 'sample-model', label: 'Sample model', efforts: [], addedBy: 'the-provider' },
        ],
      },
      auth: { state: 'usable', login: 'account', expiresAt: null },
      ready: true,
      connections: offered(connections).map((row) =>
        row.id === 'codex:api-key'
          ? {
              ...row,
              auth: {
                state: 'absent' as const,
                reason: 'No fictional API key is saved.',
                why: 'no-login' as const,
              },
            }
          : row,
      ),
      defaultConnectionId: 'codex:sign-in',
      defaultModel: { model: 'sample-model', effort: null },
      defaultModelToSend: { model: 'sample-model', effort: null },
    }),
    resolveProviderLaunch: async (input) => ({
      provider: 'codex',
      pickerProvider: 'codex',
      connectionId: input.askedConnectionId ?? 'codex:sign-in',
      readiness: input.providers.map(({ provider }) => ({ provider, ready: true })),
    }),
    addHandAddedModel: window.api.runtime.addHandAddedModel,
    deleteHandAddedModel: window.api.runtime.deleteHandAddedModel,
  }))
  const mounted = stage.mount(ModelPicker, {
    providers: ['codex'],
    chooseConnection: true,
    shown: { provider: 'codex', model: 'sample-model', effort: null },
    takeWords: 'Use this model',
    take: async () => null,
    lists,
  })
  mounted.host.querySelector<HTMLElement>('[data-cy="model-picker-face"]')!.click()
  for (let i = 0; i < 5; i++) {
    await new Promise((done) => setTimeout(done, 0))
  }
  const fieldset = mounted.host.querySelector('.connection-choices')!
  await crop('mac-model-picker-connections', boxOf(fieldset))
})
