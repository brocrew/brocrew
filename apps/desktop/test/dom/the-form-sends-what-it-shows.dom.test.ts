import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref } from 'vue'
import type { ClientApi } from '../../src/shared/client-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopClient } from '../lib/desktop-client'
import { createModelLists } from '../lib/model-lists-fixture'
import { modelListsForClient } from '../../src/renderer/src/client-provider/model-lists'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import NewAgent from '../../src/renderer/src/components/NewAgent.vue'
import { mount, type Mounted } from './harness'
import {
  offered,
  providerLaunchFixture,
  settleProviderLaunch as settle,
  typeInto,
} from './provider-launch.fixture'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'

const PROVIDER = 'codex'
const CONNECTION = 'codex:sign-in'
const OTHER_CONNECTION = 'codex:fictional-key'
const LAST_PICK = { model: 'fictional-second', effort: 'high' }
const auth = { state: 'usable', login: 'account', expiresAt: null } as const
const connections = offered(
  [CONNECTION, OTHER_CONNECTION].map((id) => ({
    id,
    name: id,
    provider: PROVIDER,
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
  })),
)

providerLaunchFixture()

function fixture(hasLastPick: boolean, cannotWork = new Set<string>()) {
  const createAgent = vi.fn<ClientApi['agents']['createAgent']>(async (input) => ({
    id: `aid:${input.slug}`,
    slug: input.slug,
    displayName: input.displayName,
    provider: input.provider,
    createdAt: 1,
    createdBy: null,
    externalMcpServerIds: [],
  }))
  const runtime = window.api.runtime
  const api: ClientApi = {
    ...desktopClient(() => runtime),
    agents: {
      ...runtime,
      createAgent,
      agentIdentities: async () => ({
        identities: [],
        foldersWithoutARow: [],
        use: [],
        defaultApprovalMode: 'ask',
        externalMcpServers: [],
      }),
    },
    async providerLaunchChoices({ provider, connectionId }): Promise<ProviderLaunchChoices> {
      const lastPicked =
        hasLastPick && provider === PROVIDER && connectionId !== OTHER_CONNECTION ? LAST_PICK : null
      return {
        list: {
          provider,
          notAsked: null,
          standIn: null,
          lastPicked,
          startsOn: null,
          models: [
            {
              id: 'fictional-first',
              label: 'First',
              efforts: [{ id: 'low', label: 'low' }],
              defaultEffort: 'low',
              isDefault: true,
              addedBy: 'the-provider',
            },
            {
              id: LAST_PICK.model,
              label: 'Second',
              efforts: [
                { id: 'low', label: 'Low' },
                { id: 'high', label: 'High' },
              ],
              defaultEffort: 'low',
              addedBy: 'the-provider',
              ...(cannotWork.has(LAST_PICK.model) && { unusable: 'No tool support' }),
            },
          ],
        },
        auth,
        ready: true,
        defaultConnectionId: CONNECTION,
        connections,
        defaultModel: lastPicked ?? { model: 'fictional-first', effort: 'low' },
        defaultModelToSend: null,
      }
    },
    async resolveProviderLaunch({ askedProvider, askedConnectionId, providers }) {
      const provider = askedProvider ?? PROVIDER
      return {
        provider,
        pickerProvider: provider,
        connectionId: askedConnectionId ?? CONNECTION,
        readiness: providers.map(({ provider }) => ({ provider, ready: true })),
      }
    },
  }
  return { api, createAgent }
}

async function launcher(hasLastPick: boolean, asAgent: boolean) {
  const { api } = fixture(hasLastPick)
  const team = asAgent ? { profileId: 'draft-reader', name: 'Draft Reader' } : undefined
  const lists = createModelLists(() => api)
  await lists.read(PROVIDER, team?.profileId)
  const start = vi.fn()
  const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
  const handing = createAttachmentBook().handing(draftKey('fictional-new-conversation'))
  const view = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () =>
          h(NewConversation, {
            busy: false,
            error: null,
            draft: 'Read the fictional draft.',
            handing,
            defaultProvider: PROVIDER,
            providerReadiness: { [PROVIDER]: true },
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            capabilities: null,
            choices: choices.value,
            'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
            lists,
            ...(team === undefined ? {} : { team }),
            onStart: start,
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  return { view, start }
}

async function service(hasLastPick: boolean, cannotWork?: Set<string>) {
  const { api, createAgent } = fixture(hasLastPick, cannotWork)
  const view = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () => h(NewAgent)
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await typeInto(view, 'new-agent-slug', 'draft-reader')
  view.q('new-agent-kind-service').click()
  await settle()
  return { view, createAgent, api }
}

async function chooseAnotherConnectionAndModel(view: Mounted) {
  view.q('model-picker-face').click()
  await settle()
  const panel = view.q('model-picker-panel')
  const route = panel.querySelector<HTMLInputElement>(
    `[data-connection="${OTHER_CONNECTION}"] input`,
  )
  expect(route).not.toBeNull()
  route!.click()
  await settle()
  const defaultRow = panel.querySelector<HTMLElement>('[data-model="fictional-first"]')
  expect(defaultRow?.textContent).toContain('default')
  expect(defaultRow?.querySelector('input')?.checked).toBe(false)
  expect((view.q('model-picker-take') as HTMLButtonElement).disabled).toBe(true)
  const model = panel.querySelector<HTMLInputElement>(`[data-model="${LAST_PICK.model}"] input`)
  expect(model).not.toBeNull()
  model!.click()
  await settle()
  view.q('model-picker-take').click()
  await settle()
  expect(view.q('model-picker-face').textContent).toContain(LAST_PICK.model)
}

for (const [label, asAgent] of [
  ['New conversation', false],
  ['Start as agent', true],
] as const) {
  it(`${label} waits for a model and connection when there is no last pick`, async () => {
    const { view, start } = await launcher(false, asAgent)
    expect(view.q('model-picker-face').textContent).toContain('Choose a model')
    const send = view.q('send-prompt') as HTMLButtonElement
    expect(send.disabled).toBe(true)
    send.click()
    await settle()
    expect(start).not.toHaveBeenCalled()
    await chooseAnotherConnectionAndModel(view)
    expect(send.disabled).toBe(false)
    send.click()
    await settle()
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      provider: PROVIDER,
      connectionId: OTHER_CONNECTION,
      model: LAST_PICK.model,
      reasoningEffort: 'low',
      ...(asAgent ? { profileId: 'draft-reader' } : {}),
    })
  })

  it(`${label} shows and sends the last pick`, async () => {
    const { view, start } = await launcher(true, asAgent)
    expect(view.q('model-picker-face').textContent).toContain(LAST_PICK.model)
    view.q('send-prompt').click()
    await settle()
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      provider: PROVIDER,
      connectionId: CONNECTION,
      model: LAST_PICK.model,
      reasoningEffort: LAST_PICK.effort,
      ...(asAgent ? { profileId: 'draft-reader' } : {}),
    })
  })
}

it('service creation waits for a model and connection when there is no last pick', async () => {
  const { view, createAgent } = await service(false)
  expect(view.q('model-picker-face').textContent).toContain('Choose a model')
  const create = view.q('new-agent-create') as HTMLButtonElement
  expect(create.disabled).toBe(true)
  create.click()
  expect(createAgent).not.toHaveBeenCalled()
  await chooseAnotherConnectionAndModel(view)
  expect(create.disabled).toBe(false)
  create.click()
  await settle()
  expect(createAgent).toHaveBeenCalledExactlyOnceWith({
    slug: 'draft-reader',
    displayName: null,
    provider: PROVIDER,
    asAService: true,
    connectionId: OTHER_CONNECTION,
    model: LAST_PICK.model,
    effort: 'low',
  })
})

it('service creation shows and sends the last pick', async () => {
  const { view, createAgent } = await service(true)
  expect(view.q('model-picker-face').textContent).toContain(LAST_PICK.model)
  view.q('new-agent-create').click()
  await settle()
  expect(createAgent).toHaveBeenCalledExactlyOnceWith({
    slug: 'draft-reader',
    displayName: null,
    provider: PROVIDER,
    asAService: true,
    connectionId: CONNECTION,
    model: LAST_PICK.model,
    effort: LAST_PICK.effort,
  })
})

it('service creation drops a held pick once the list says its model cannot work', async () => {
  const cannotWork = new Set<string>()
  const { view, createAgent, api } = await service(false, cannotWork)
  await chooseAnotherConnectionAndModel(view)
  cannotWork.add(LAST_PICK.model)
  await modelListsForClient(api, () => null as never).reread(PROVIDER)
  await settle()
  expect(view.q('model-picker-face').textContent).toContain('Choose a model')
  expect((view.q('new-agent-create') as HTMLButtonElement).disabled).toBe(true)
  view.q('new-agent-create').click()
  expect(createAgent).not.toHaveBeenCalled()
})
