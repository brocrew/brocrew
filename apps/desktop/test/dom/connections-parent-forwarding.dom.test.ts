import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import { connectionKindsOf } from '../../src/renderer/src/lib/connection-kinds'
import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref } from 'vue'
import type { Provider } from '@brobot2/shared'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { theList } from '../../src/shared/model-choice'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { asClient, desktopClient } from '../lib/desktop-client'
import { createModelLists } from '../lib/model-lists-fixture'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import NewAgent from '../../src/renderer/src/components/NewAgent.vue'
import type { ClientAgentApi } from '../../src/shared/client-agent-api'
import { TeamLauncherFixture } from './team-launcher.fixture'
import { mount, type Mounted } from './harness'
import {
  providerLaunchFixture,
  settleProviderLaunch as settle,
  offered,
} from './provider-launch.fixture'

providerLaunchFixture()

async function fixture(provider: Provider) {
  const runtime = window.api.runtime
  const local = desktopClient(
    () => runtime,
    () => undefined,
  )
  const rows = await runtime.providerConnections()
  const api: ClientProviderApi = {
    ...local,
    providerLaunchChoices: async (input) => ({
      ...(await local.providerLaunchChoices(input)),
      list: {
        provider: input.provider,
        notAsked: null,
        standIn: null,
        startsOn: null,
        lastPicked: { model: 'fictional-small', effort: null },
        models: theList([{ id: 'fictional-small', label: 'Fictional small', efforts: [] }], []),
      },
      ready: true,
      defaultModel: { model: 'fictional-small', effort: null },
      defaultModelToSend: { model: 'fictional-small', effort: null },
      connections: offered(
        rows
          .filter((row) => row.provider === input.provider)
          .flatMap((row) => [
            row,
            {
              ...row,
              id: `${input.provider}:api-key`,
              name: 'Fictional key',
              authMethod: 'api-key' as const,
              credentialSource: 'provider-api-key' as const,
            },
          ]),
      ),
      defaultConnectionId: `${input.provider}:sign-in`,
    }),
    resolveProviderLaunch: async (input) => ({
      provider: input.askedProvider ?? provider,
      pickerProvider: input.askedProvider ?? provider,
      connectionId: input.askedConnectionId ?? `${input.askedProvider ?? provider}:sign-in`,
      readiness: input.providers.map(({ provider }) => ({ provider, ready: true })),
    }),
  }
  const store = createAgentStore(runtime)
  // The title bar has read the kinds by the time a person starts anything.
  for (const one of SUPPORTED_PROVIDERS)
    void connectionKindsOf(api)
      .read(one)
      .catch(() => {})
  const lists = createModelLists(() => api)
  return { api, store, lists }
}

async function pickKey(m: Mounted, provider: Provider) {
  m.q('model-picker-face').click()
  await settle()
  const row = m
    .all('model-picker-connection')
    .find((one) => one.dataset.connection === `${provider}:api-key`)
  expect(row).toBeDefined()
  row!.querySelector<HTMLInputElement>('input')!.click()
  await settle()
  m.q('model-picker-take').click()
  await settle()
}

it.each(['sign-in', 'api-key'] as const)(
  'the new service form sends the %s connection and model it shows',
  async (route) => {
    const provider = 'codex'
    const out = await fixture(provider)
    const create = vi
      .fn<ClientAgentApi['createAgent']>()
      .mockRejectedValue(new Error('Fixture stop'))
    const lastPicked = { model: 'fictional-last-pick', effort: 'low' }
    const api = asClient({
      ...out.api,
      providerLaunchChoices: async (input) => {
        const answer = await out.api.providerLaunchChoices(input)
        return {
          ...answer,
          list: {
            ...answer.list,
            lastPicked,
            models: [
              ...answer.list.models,
              ...theList(
                [
                  {
                    id: lastPicked.model,
                    label: 'Fictional last pick',
                    efforts: [{ id: 'low', label: 'Low' }],
                    defaultEffort: 'low',
                  },
                ],
                [],
              ),
            ],
          },
          defaultModel: lastPicked,
          defaultModelToSend: lastPicked,
          defaultConnectionId: input.connectionId ?? `${provider}:sign-in`,
        }
      },
    })
    const frame = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, { ...api, agents: { ...api.agents, createAgent: create } })
        return () => h(NewAgent)
      },
    })
    const m = mount(frame, {}, { width: 1000, height: 900 })
    const slug = m.q('new-agent-slug') as HTMLInputElement
    slug.value = 'fictional-service'
    slug.dispatchEvent(new Event('input'))
    m.q('new-agent-kind-service').click()
    await settle()
    expect(m.q('model-picker-face').textContent).toContain(lastPicked.model)
    if (route === 'api-key') await pickKey(m, provider)
    expect(m.q('model-picker-face').textContent).toContain(lastPicked.model)
    m.q('new-agent-create').click()
    await settle()
    expect(create).toHaveBeenCalledExactlyOnceWith({
      slug: 'fictional-service',
      displayName: null,
      asAService: true,
      provider,
      connectionId: `${provider}:${route}`,
      model: lastPicked.model,
      effort: lastPicked.effort,
    })
  },
)

function typeFirstMessage(m: Mounted) {
  const prompt = m.q('prompt-input') as HTMLTextAreaElement
  prompt.value = 'Keep these fictional words.'
  prompt.dispatchEvent(new Event('input'))
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: a front-door pick reaches the actual first-message settings`, async () => {
    const out = await fixture(provider)
    const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
    const started = vi.fn()
    const shownProvider = ref<Provider>(provider)
    const handing = createAttachmentBook().handing(draftKey('fictional-connection-launch'))
    const frame = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(out.api))
        return () =>
          h(NewConversation, {
            choices: choices.value,
            'onUpdate:choices': (next: LaunchChoices) => {
              choices.value = next
            },
            defaultProvider: shownProvider.value,
            providerReadiness: { claude: true, codex: true },
            draft: 'Keep these fictional words.',
            busy: false,
            error: null,
            handing,
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            capabilities: null,
            lists: out.lists,
            onStart: started,
          })
      },
    })
    const m = mount(frame, {}, { width: 1000, height: 900 })
    await pickKey(m, provider)
    expect(Reflect.get(choices.value, 'connectionId')).toBe(`${provider}:api-key`)
    m.q('send-prompt').click()
    await settle()
    expect(started).toHaveBeenCalledExactlyOnceWith(
      {
        provider,
        profileId: DEFAULT_PROFILE_ID,
        approvalMode: 'ask',
        model: 'fictional-small',
        connectionId: `${provider}:api-key`,
      },
      'Keep these fictional words.',
      [],
    )
    started.mockClear()
    const other = provider === 'claude' ? 'codex' : 'claude'
    shownProvider.value = other
    await settle()
    typeFirstMessage(m)
    await settle()
    m.q('send-prompt').click()
    await settle()
    expect(started).toHaveBeenCalledExactlyOnceWith(
      {
        provider: other,
        profileId: DEFAULT_PROFILE_ID,
        approvalMode: 'ask',
        model: 'fictional-small',
        connectionId: `${other}:sign-in`,
      },
      'Keep these fictional words.',
      [],
    )
  })

  it(`${provider}: Start as agent carries the picked connection`, async () => {
    const out = await fixture(provider)
    const started = vi.fn()
    const frame = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(out.api))
        return () =>
          h(TeamLauncherFixture, {
            profileSlug: 'fern',
            provider,
            defaultApprovalMode: 'ask',
            capabilities: null,
            lists: out.lists,
            agents: out.store,
            onStart: started,
          })
      },
    })
    const m = mount(frame, {}, { width: 900, height: 900 })
    await pickKey(m, provider)
    typeFirstMessage(m)
    await settle()
    m.q('send-prompt').click()
    await settle()
    expect(started).toHaveBeenCalledExactlyOnceWith(
      {
        provider,
        profileId: 'fern',
        approvalMode: 'ask',
        model: 'fictional-small',
        connectionId: `${provider}:api-key`,
      },
      'Keep these fictional words.',
      [],
    )
  })
}
