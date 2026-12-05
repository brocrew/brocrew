import { expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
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

const first = (provider: Provider) => `${provider}:api-key`
const spareOf = (provider: Provider) => `${provider}:fictional-spare`

/** As the app answers when the agent's default is the first key, since removed, and a spare is saved. */
function answer(provider: Provider, connectionId?: string): ProviderLaunchChoices {
  const record = (id: string) =>
    ({
      id,
      provider,
      name: id,
      authMethod: 'api-key',
      credentialSource: 'provider-api-key',
      baseUrl: null,
      enabled: true,
      contractVersion: 1,
    }) as ProviderConnection
  const gone = connectionId !== spareOf(provider)
  const pair = { model: `fictional-${provider}-model`, effort: 'fictional-low' }
  return {
    list: {
      provider,
      models: gone
        ? []
        : [
            {
              id: pair.model,
              label: pair.model,
              addedBy: 'the-provider',
              isDefault: true,
              efforts: [{ id: pair.effort, label: 'low' }],
              defaultEffort: pair.effort,
            },
          ],
      // A list that could not be asked is asked again whenever the picker opens.
      notAsked: gone ? ({ ok: false, reason: 'No connection to ask.' } as never) : null,
      standIn: null,
      lastPicked: null,
      startsOn: gone ? null : { ...pair, from: 'the-providers-default' },
    },
    auth: gone
      ? { state: 'absent', reason: 'This connection was removed. Pick another.' }
      : { state: 'usable', login: 'api-key', expiresAt: null },
    ready: !gone,
    connections: [
      { ...record(first(provider)), auth: { state: 'absent' as const, reason: 'Removed.' } },
      ...offered([record(spareOf(provider))]),
    ],
    defaultConnectionId: connectionId ?? first(provider),
    defaultModel: gone ? null : pair,
    defaultModelToSend: null,
  }
}

it.each([
  ['claude', 'New conversation'],
  ['codex', 'New conversation'],
  ['claude', 'the Team popup'],
  ['codex', 'the Team popup'],
] as const)(
  '%s, %s: with the default removed, the picker opens, takes the spare key and starts',
  async (provider, door) => {
    const team =
      door === 'the Team popup' ? { profileId: 'fictional-fern', name: 'Fern' } : undefined
    const runtime = window.api.runtime
    const api: ClientProviderApi = {
      ...createDesktopProviderApi(
        () => runtime,
        () => undefined,
      ),
      // Answered a turn of the event loop later, so the reading in between is drawn.
      providerLaunchChoices: async (input) => {
        await new Promise((resolve) => setTimeout(resolve, 0))
        return answer(input.provider, input.connectionId)
      },
    }
    const lists = createModelLists(() => api)
    void lists.read(provider, team?.profileId)
    await settle()
    const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES, provider })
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
              providerReadiness: { claude: false, codex: false },
              defaultApprovalMode: 'ask',
              approvalDefaultChosen: true,
              draft: 'Keep these fictional words.',
              busy: false,
              error: null,
              handing: createAttachmentBook().handing(draftKey('fictional-removed-default')),
              capabilities: null,
              lists,
              onStart: started,
              ...(team === undefined ? {} : { team }),
            })
        },
      }),
      {},
      { width: 1000, height: 900 },
    )
    await settle()
    const face = m.q('model-picker-face')

    face.click()
    await settle()
    await settle()
    expect(m.q('model-picker-face')).toBe(face)
    expect(face.getAttribute('aria-expanded')).toBe('true')

    const spare = m
      .all('model-picker-connection')
      .find((one) => one.dataset.connection === spareOf(provider))
    spare!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    await settle()
    m.all('model-picker-row')[0]!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    m.q('model-picker-take').click()
    await settle()
    await settle()
    expect(choices.value).toMatchObject({ connectionId: spareOf(provider) })

    m.q('send-prompt').click()
    await settle()
    expect(started.mock.calls[0]?.[0]).toMatchObject({ connectionId: spareOf(provider) })
  },
)

it('a reading that fails as the picker opens leaves the composer where it is', async () => {
  const runtime = window.api.runtime
  let failing = false
  const api: ClientProviderApi = {
    ...createDesktopProviderApi(
      () => runtime,
      () => undefined,
    ),
    providerLaunchChoices: async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (failing) throw new Error('The fictional connections could not be read')
      return answer(input.provider, input.connectionId)
    },
  }
  const lists = createModelLists(() => api)
  void lists.read('codex')
  await settle()
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () =>
          h(NewConversation, {
            choices: { ...NO_LAUNCH_CHOICES, provider: 'codex' },
            defaultProvider: 'codex',
            providerReadiness: { claude: false, codex: false },
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            draft: '',
            busy: false,
            error: null,
            handing: createAttachmentBook().handing(draftKey('fictional-failed-reading')),
            capabilities: null,
            lists,
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  const face = m.q('model-picker-face')

  failing = true
  face.click()
  await settle()
  await settle()

  expect(m.q('model-picker-face')).toBe(face)
  expect(face.getAttribute('aria-expanded')).toBe('true')
})

it('a key notice, whose read then fails, leaves the composer where it is', async () => {
  const runtime = window.api.runtime
  let failing = false
  const api: ClientProviderApi = {
    ...createDesktopProviderApi(
      () => runtime,
      () => undefined,
    ),
    providerLaunchChoices: async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (failing) throw new Error('The fictional connections could not be read')
      return answer(input.provider, input.connectionId)
    },
  }
  const lists = createModelLists(() => api)
  void lists.read('codex')
  await settle()
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () =>
          h(NewConversation, {
            choices: { ...NO_LAUNCH_CHOICES, provider: 'codex' },
            defaultProvider: 'codex',
            providerReadiness: { claude: false, codex: false },
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            draft: '',
            busy: false,
            error: null,
            handing: createAttachmentBook().handing(draftKey('fictional-failed-reading')),
            capabilities: null,
            lists,
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  const face = m.q('model-picker-face')

  failing = true
  // What a "key" or "login" notice does: every held reading of the provider is retired.
  lists.forget(DEFAULT_PROFILE_ID, { retainAnswered: true, provider: 'codex' })
  await nextTick()
  expect(m.q('model-picker-face')).toBe(face)
  await lists.reread('codex')
  await settle()

  expect(m.q('model-picker-face')).toBe(face)
})
