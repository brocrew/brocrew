import { createModelLists } from '../lib/provider-launch-fixture'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import CapabilitiesSheet from '../../src/renderer/src/components/CapabilitiesSheet.vue'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'
import type {
  AgentIdentities,
  AgentIdentity,
  AgentProviderSet,
  RuntimeBridge,
} from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'
import { deferred } from '../helpers/test-timing'

afterEach(unmountAll)

const words = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()
const button = (m: Mounted, cy: string): HTMLButtonElement => m.q(cy) as HTMLButtonElement
const person = (): AgentIdentity => ({
  id: 'aid:fictional-worker',
  slug: 'fictional-worker',
  displayName: 'Fictional Worker',
  createdAt: 1_700_000_000_000,
  createdBy: null,
  provider: 'codex',
  externalMcpServerIds: [],
})

function sheetHost(externalMcpServers: AgentIdentities['externalMcpServers'] = []) {
  let identity = person()
  const host = {
    agentIdentities: vi.fn(async (): Promise<AgentIdentities> => ({
      identities: [identity],
      foldersWithoutARow: [],
      use: [],
      defaultApprovalMode: 'ask',
      externalMcpServers,
    })),
    setExternalMcpServers: vi.fn(
      async (input: Parameters<RuntimeBridge['setExternalMcpServers']>[0]) => {
        structuredClone(input)
        identity = { ...identity, externalMcpServerIds: [...input.externalMcpServerIds] }
        return identity
      },
    ),
    setAgentProvider: vi.fn(
      async (
        input: Parameters<RuntimeBridge['setAgentProvider']>[0],
      ): Promise<AgentProviderSet> => {
        structuredClone(input)
        identity = { ...identity, provider: input.provider }
        return { ...identity, modelChoiceCleared: null } satisfies AgentProviderSet
      },
    ),
    agentModelAndEffort: vi.fn(async () => null),
    agentInstructions: vi.fn(async () => ({
      own: { identity: 'fictional-worker', versions: [] },
      waiting: [],
      readAt: 1_700_000_000_000,
    })),
    modelList: vi.fn(async (): Promise<ModelList> => ({
      provider: 'codex',
      models: [],
      notAsked: null,
      standIn: null,
      lastPicked: null,
      startsOn: null,
    })),
    addHandAddedModel: vi.fn(async () => []),
    deleteHandAddedModel: vi.fn(async () => []),
  }
  const store = createAgentStore(host as unknown as RuntimeBridge)
  const close = vi.fn()
  const m = mount(CapabilitiesSheet, {
    profileSlug: 'fictional-worker',
    runsOn: 'codex',
    capabilities: { codex: { externalMcpServers: { state: 'available' } } },
    store,
    lists: createModelLists(() => host),
    onClose: close,
  })
  return { m, host, store, close }
}

async function pick(m: Mounted, cy: string, value: string): Promise<void> {
  const select = m.q(cy) as HTMLSelectElement
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
}

describe('capabilities sheet pending actions', () => {
  it('shows a pending read, a refused read, and the recovered controls without offering actions early', async () => {
    const { m, host, store } = sheetHost()
    const pending = deferred<AgentIdentities>()
    host.agentIdentities.mockImplementationOnce(() => pending.promise)
    const reading = store.load()
    await nextTick()
    expect(words(m.q('capabilities-loading'))).toBe('Reading the agent identities…')
    expect(m.all('capabilities-cancel')).toHaveLength(0)
    expect(m.all('capabilities-provider-select')).toHaveLength(0)
    pending.reject(new Error('The fictional roster could not be read.'))
    await reading
    await nextTick()
    expect(words(m.q('capabilities-load-error'))).toBe('The fictional roster could not be read.')
    expect(m.all('capabilities-cancel')).toHaveLength(0)
    await store.load()
    await nextTick()
    expect(words(m.q('capabilities-title'))).toBe('Fictional Worker')
    expect(button(m, 'capabilities-cancel').disabled).toBe(false)
    expect(m.all('capabilities-load-error')).toHaveLength(0)
    expect(host.setExternalMcpServers).not.toHaveBeenCalled()
  })

  it('disables the provider control while writing and restores the saved provider after a refusal', async () => {
    const { m, host, store } = sheetHost()
    await store.load()
    await nextTick()
    const pending = deferred<AgentProviderSet>()
    host.setAgentProvider.mockImplementationOnce((input) => {
      structuredClone(input)
      return pending.promise
    })
    await pick(m, 'capabilities-provider-select', 'claude')
    const select = m.q('capabilities-provider-select') as HTMLSelectElement
    expect(select.disabled).toBe(true)
    expect(select.value).toBe('claude')
    expect(host.setAgentProvider).toHaveBeenCalledExactlyOnceWith({
      profileId: 'fictional-worker',
      provider: 'claude',
    })
    expect(host.setExternalMcpServers).not.toHaveBeenCalled()
    pending.reject(new Error('The fictional host kept the previous provider.'))
    await expect.poll(() => m.all('capabilities-provider-error').length).toBe(1)
    expect(words(m.q('capabilities-provider-error'))).toBe(
      'The fictional host kept the previous provider.',
    )
    expect(select.disabled).toBe(false)
    expect(select.value).toBe('codex')
    await pick(m, 'capabilities-provider-select', 'claude')
    await expect.poll(() => m.all('capabilities-provider-error').length).toBe(0)
    expect(select.disabled).toBe(false)
    expect(select.value).toBe('claude')
    expect(host.setAgentProvider).toHaveBeenCalledTimes(2)
    expect(host.setExternalMcpServers).not.toHaveBeenCalled()
  })
})

it('shows the provider another window saved when the same profile is refreshed', async () => {
  const { m, host, store } = sheetHost()
  await store.load()
  await nextTick()
  const select = m.q('capabilities-provider-select') as HTMLSelectElement
  expect(select.value).toBe('codex')

  const otherWindow = createAgentStore(host as unknown as RuntimeBridge)
  await otherWindow.load()
  expect(await otherWindow.chooseProviderFor('fictional-worker', 'claude')).toEqual({
    ok: true,
    cleared: null,
  })
  await store.load()
  await nextTick()

  expect(store.identities.value?.identities[0]?.provider).toBe('claude')
  expect(select.value).toBe('claude')
})
