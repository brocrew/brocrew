import { afterEach, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, provide } from 'vue'
import { SUPPORTED_PROVIDERS, providerDescriptor } from '@brobot2/shared'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import AgentModelChoice from '../../src/renderer/src/components/AgentModelChoice.vue'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'
import type { AuthState, RuntimeBridge } from '../../src/shared/runtime-ipc'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { createModelLists } from '../lib/provider-launch-fixture'
import { mount, unmountAll } from './harness'

const GONE: AuthState = { state: 'absent', reason: 'This connection was removed. Pick another.' }
const USABLE: AuthState = { state: 'usable', login: 'api-key', expiresAt: null }

const catalogueClient = Object.create(desktopProviderApi, {
  providerCatalogue: { value: async () => SUPPORTED_PROVIDERS.map(providerDescriptor) },
})

afterEach(async () => {
  unmountAll()
  await page.viewport(1100, 900)
})

async function sheetRow(auth: AuthState) {
  const list: ModelList = {
    provider: 'claude',
    notAsked: null,
    standIn: null,
    models: [],
    lastPicked: null,
    startsOn: null,
  }
  const bridge = {
    agentIdentities: async () => ({
      identities: [
        {
          id: 'aid:worker',
          slug: 'worker',
          displayName: null,
          role: null,
          createdAt: 1,
          createdBy: null,
          provider: 'claude',
          externalMcpServerIds: [],
        },
      ],
      foldersWithoutARow: [],
      use: [],
      defaultApprovalMode: 'ask',
    }),
    profiles: async () => ['brobot', 'worker'],
    modelList: async () => list,
    checkProviderAuth: async () => auth,
    agentModelAndEffort: async () => ({
      provider: 'claude',
      model: 'fictional-model',
      effort: null,
      connectionId: 'claude:fictional-held',
    }),
    addHandAddedModel: async () => undefined,
    deleteHandAddedModel: async () => undefined,
  } as unknown as RuntimeBridge
  const store = createAgentStore(bridge)
  await store.load()
  const lists = createModelLists(() => bridge)
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, catalogueClient)
        return () =>
          h(AgentModelChoice, {
            profileSlug: 'worker',
            runsOn: 'claude',
            itsProvider: 'claude',
            store,
            lists,
          })
      },
    }),
    {},
    { width: 620, height: 400 },
  )
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
  return m
}

const said = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

it('a default whose connection was removed says so, as the Team popup does', async () => {
  const m = await sheetRow(GONE)
  expect(said(m.q('agent-model'))).not.toContain('start on this')
  expect(said(m.q('agent-model-cannot-start'))).toBe('This connection was removed. Pick another.')
})

it('a default whose connection works draws no warning', async () => {
  const m = await sheetRow(USABLE)
  expect(m.all('agent-model-cannot-start')).toHaveLength(0)
  expect(said(m.q('agent-model'))).toContain('Model and effort')
})
