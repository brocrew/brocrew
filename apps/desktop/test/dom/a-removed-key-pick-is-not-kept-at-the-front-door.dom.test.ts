import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref } from 'vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { createDesktopProviderApi } from '../../src/renderer/src/client-provider/desktop'
import { createModelLists } from '../../src/renderer/src/lib/model-lists'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { mount } from './harness'
import {
  offered,
  providerLaunchFixture,
  settleProviderLaunch as settle,
} from './provider-launch.fixture'

providerLaunchFixture()

const saved = (provider: Provider, id: string, authMethod: 'api-key' | 'sign-in') =>
  ({
    id,
    provider,
    name: id,
    authMethod,
    credentialSource: authMethod === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
    baseUrl: null,
    enabled: true,
    contractVersion: 1,
  }) as ProviderConnection

/** As the app answers once the first key is removed and a second one is saved. */
function answer(provider: Provider, connectionId?: string): ProviderLaunchChoices {
  const first = `${provider}:api-key`
  const spare = saved(provider, `${provider}:fictional-spare`, 'api-key')
  const absent = connectionId === first
  const pair = { model: `fictional-${provider}-model`, effort: 'fictional-low' }
  return {
    list: {
      provider,
      models: [],
      notAsked: null,
      standIn: null,
      lastPicked: null,
      startsOn: { ...pair, from: 'the-providers-default' },
    },
    auth: absent
      ? { state: 'absent', reason: 'Save an API key.' }
      : { state: 'usable', login: 'api-key', expiresAt: null },
    ready: !absent,
    // The connection asked about is always offered, with or without its key.
    connections: [
      ...(absent
        ? [
            {
              ...saved(provider, first, 'api-key'),
              auth: { state: 'absent' as const, reason: 'x' },
            },
          ]
        : []),
      ...offered([spare]),
    ],
    defaultConnectionId: connectionId ?? spare.id,
    defaultModel: pair,
    defaultModelToSend: null,
  }
}

async function frontDoor(
  provider: Provider,
  held: string,
  saved: 'read' | 'failed' | 'pending' = 'read',
) {
  const runtime = window.api.runtime
  const api: ClientProviderApi = {
    ...createDesktopProviderApi(
      () => runtime,
      () => undefined,
    ),
    providerLaunchChoices: async (input) => {
      if (input.connectionId === undefined && saved === 'failed')
        throw new Error('The fictional connections could not be read')
      if (input.connectionId === undefined && saved === 'pending') return new Promise(() => {})
      return answer(provider, input.connectionId)
    },
  }
  const lists = createModelLists(() => api)
  void lists.read(provider)
  await settle()
  const choices = ref<LaunchChoices>({
    ...NO_LAUNCH_CHOICES,
    provider,
    connectionId: held,
    model: `fictional-${provider}-model`,
  })
  const started = vi.fn()
  mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () =>
          h(NewConversation, {
            choices: choices.value,
            'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
            defaultProvider: provider,
            providerReadiness: { [provider]: true },
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            draft: 'Keep these fictional words.',
            busy: false,
            error: null,
            handing: createAttachmentBook().handing(draftKey('fictional-removed-key-door')),
            capabilities: null,
            lists,
            onStart: started,
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  return { choices }
}

it.each(['claude', 'codex'] as const)(
  '%s: a held pick of a key that is gone is dropped, so the start falls to the saved one',
  async (provider) => {
    const door = await frontDoor(provider, `${provider}:api-key`)
    expect(door.choices.value).toMatchObject({ provider, model: '', reasoningEffort: '' })
    expect(door.choices.value.connectionId).toBeUndefined()
  },
)

it.each(['claude', 'codex'] as const)(
  '%s: a held pick that is still offered, or of the subscription, is kept',
  async (provider) => {
    for (const held of [`${provider}:fictional-spare`, `${provider}:sign-in`]) {
      const door = await frontDoor(provider, held)
      expect(door.choices.value.connectionId).toBe(held)
    }
  },
)

it.each(['failed', 'pending'] as const)(
  'while the read of the saved connections is %s, the pick is kept',
  async (saved) => {
    const door = await frontDoor('codex', 'codex:api-key', saved)
    expect(door.choices.value.connectionId).toBe('codex:api-key')
  },
)
