import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref } from 'vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { createDesktopProviderApi } from '../../src/renderer/src/client-provider/desktop'
import { createModelLists } from '../lib/model-lists-fixture'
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

const key = (provider: Provider, name: string): ProviderConnection => ({
  id: `${provider}:${name}`,
  provider,
  name,
  authMethod: 'api-key',
  credentialSource: 'provider-api-key',
  baseUrl: null,
  enabled: true,
  contractVersion: 1,
})

it.each(['claude', 'codex'] as const)(
  '%s: a key picked with Start on this and then removed is no longer picked',
  async (provider) => {
    const kept = key(provider, 'fictional-kept')
    const picked = key(provider, 'fictional-picked')
    let saved = [kept, picked]
    const pair = { model: `fictional-${provider}-model`, effort: 'fictional-low' }
    const answer = (connectionId?: string): ProviderLaunchChoices => ({
      list: {
        provider,
        models: [
          {
            id: pair.model,
            label: pair.model,
            addedBy: 'the-provider',
            isDefault: true,
            efforts: [{ id: pair.effort, label: 'low' }],
            defaultEffort: pair.effort,
          },
        ],
        notAsked: null,
        standIn: null,
        lastPicked: null,
        startsOn: { ...pair, from: 'the-providers-default' },
      },
      auth: { state: 'usable', login: 'api-key', expiresAt: null },
      ready: true,
      connections: offered(saved),
      defaultConnectionId: connectionId ?? kept.id,
      defaultModel: pair,
      defaultModelToSend: null,
    })
    const runtime = window.api.runtime
    const api: ClientProviderApi = {
      ...createDesktopProviderApi(
        () => runtime,
        () => undefined,
      ),
      providerLaunchChoices: async (input) => answer(input.connectionId),
    }
    const lists = createModelLists(() => api)
    void lists.read(provider)
    await settle()
    const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
    const started = vi.fn()
    const m = mount(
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
              handing: createAttachmentBook().handing(draftKey('fictional-picked-then-removed')),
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

    m.q('model-picker-face').click()
    await settle()
    m.all('model-picker-connection')
      .find((one) => one.dataset.connection === picked.id)!
      .querySelector<HTMLInputElement>('input')!
      .click()
    await settle()
    m.all('model-picker-row')[0]!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    m.q('model-picker-take').click()
    await settle()
    expect(choices.value.connectionId).toBe(picked.id)

    // The key is removed elsewhere; the app says the connections changed.
    saved = [kept]
    lists.forget(DEFAULT_PROFILE_ID, { retainAnswered: true, provider })
    await lists.reread(provider)
    await settle()
    await settle()

    expect(choices.value.connectionId).toBeUndefined()
    m.q('send-prompt').click()
    await settle()
    expect(started.mock.calls[0]?.[0]?.connectionId).not.toBe(picked.id)
  },
)
