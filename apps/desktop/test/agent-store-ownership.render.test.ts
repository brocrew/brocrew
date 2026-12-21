import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { toRaw, watchSyncEffect, type Ref } from 'vue'
import type { AgentIdentities, RuntimeBridge } from '../src/shared/runtime-ipc'
import { useAgentStore } from '../src/renderer/src/composables/useAgentStore'
import { createAgentStore, type AgentStore } from '../src/renderer/src/lib/agent-store'

const roster = (): AgentIdentities => ({
  identities: [],
  foldersWithoutARow: ['worker'],
  use: [],
  defaultApprovalMode: 'ask',
  externalMcpServers: [],
})

function world() {
  const list = roster()
  const read = vi.fn<RuntimeBridge['agentIdentities']>().mockResolvedValue(list)
  const approval = vi.fn<RuntimeBridge['setDefaultApprovalMode']>()
  const store = createAgentStore({
    agentIdentities: read,
    setDefaultApprovalMode: approval,
  } as unknown as RuntimeBridge)
  return { list, read, approval, store }
}

describe('agent store ownership', () => {
  it('exposes readonly state refs through both the factory and the singleton', () => {
    expectTypeOf<Pick<AgentStore, 'identities' | 'loaded' | 'loadError'>>().toEqualTypeOf<{
      readonly identities: Readonly<Ref<AgentIdentities | null>>
      readonly loaded: Readonly<Ref<boolean>>
      readonly loadError: Readonly<Ref<string | null>>
    }>()
    expectTypeOf<ReturnType<typeof createAgentStore>>().toEqualTypeOf<AgentStore>()
    expectTypeOf<ReturnType<typeof useAgentStore>>().toEqualTypeOf<AgentStore>()
  })

  it('keeps ref and roster identity, reactive updates and the last list after a failed read', async () => {
    const { store, list, read } = world()
    const { identities, loaded, loadError } = store
    const seen: boolean[] = []
    const stop = watchSyncEffect(() => {
      seen.push(store.loaded.value)
    })
    try {
      expect(store.identities.value).toBeNull()
      expect(store.loadError.value).toBeNull()
      await store.load()
      const held = store.identities.value
      expect(toRaw(held)).toBe(list)
      await store.load()
      expect(store.identities.value).toBe(held)
      read.mockRejectedValueOnce(new Error('roster unavailable'))
      await store.load()
      expect(store.identities.value).toBe(held)
      expect(store.loadError.value).toBe('roster unavailable')
      await store.load()
      expect(store.loadError.value).toBeNull()
      expect(store.identities).toBe(identities)
      expect(store.loaded).toBe(loaded)
      expect(store.loadError).toBe(loadError)
      expect(seen).toEqual([false, true])
      expect(read).toHaveBeenCalledTimes(4)
    } finally {
      stop()
    }
  })

  it('patches only through the operation and preserves list identity when the write fails', async () => {
    const { store, approval, read } = world()
    await store.load()
    const held = store.identities.value
    const seen: ('ask' | 'auto' | undefined)[] = []
    const stop = watchSyncEffect(() => {
      seen.push(store.identities.value?.defaultApprovalMode)
    })
    try {
      approval.mockResolvedValueOnce({ defaultApprovalMode: 'auto' })
      expect(await store.setApprovalDefault('auto')).toBeNull()
      const changed = store.identities.value
      expect(changed).not.toBe(held)
      expect(changed?.identities).toBe(held?.identities)
      expect(changed?.foldersWithoutARow).toBe(held?.foldersWithoutARow)
      expect(changed?.defaultApprovalMode).toBe('auto')
      approval.mockRejectedValueOnce(new Error('write unavailable'))
      expect(await store.setApprovalDefault('ask')).toBe('write unavailable')
      expect(store.identities.value).toBe(changed)
      expect(seen).toEqual(['ask', 'auto'])
      expect(approval.mock.calls).toEqual([[{ mode: 'auto' }], [{ mode: 'ask' }]])
      expect(read).toHaveBeenCalledTimes(1)
    } finally {
      stop()
    }
  })

  // 1579 · main reads the profile folders off its thread, so two reads can finish in reverse order.
  it('keeps the newer list when the bridge answers two loads in reverse order', async () => {
    const { store, read, approval } = world()
    const answers: ((list: AgentIdentities) => void)[] = []
    read.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const older = { ...roster(), foldersWithoutARow: ['older'] }
    const newer = { ...roster(), foldersWithoutARow: ['newer'] }

    const first = store.load()
    const second = store.load()
    answers[1]!(newer)
    await second
    answers[0]!(older)
    await first
    expect(toRaw(store.identities.value)).toBe(newer)

    // A read asked before a local write does not undo it, and what else it was asked for is read
    // again after the write.
    const stale = store.load()
    approval.mockResolvedValueOnce({ defaultApprovalMode: 'auto' })
    const setting = store.setApprovalDefault('auto')
    await vi.waitFor(() => expect(answers).toHaveLength(4))
    answers[2]!(older)
    await stale
    expect(store.identities.value?.defaultApprovalMode).toBe('auto')
    expect(store.identities.value?.foldersWithoutARow).toEqual(['newer'])
    answers[3]!({ ...roster(), defaultApprovalMode: 'auto', foldersWithoutARow: ['newest'] })
    expect(await setting).toBeNull()
    expect(store.identities.value?.foldersWithoutARow).toEqual(['newest'])
  })

  it('shows a list read before a newer failed read, with that failure', async () => {
    const { store, read } = world()
    const answers: { ok: (list: AgentIdentities) => void; no: (error: Error) => void }[] = []
    read.mockImplementation(
      () => new Promise((ok, no) => answers.push({ ok, no })),
    )
    const older = store.load()
    const newer = store.load()
    answers[1]!.no(new Error('folders unavailable'))
    await newer
    answers[0]!.ok({ ...roster(), foldersWithoutARow: ['read first'] })
    await older
    expect(store.identities.value?.foldersWithoutARow).toEqual(['read first'])
    expect(store.loadError.value).toBe('folders unavailable')

    // An older failure never shows over a newer list.
    const failing = store.load()
    const fine = store.load()
    answers[3]!.ok({ ...roster(), foldersWithoutARow: ['read last'] })
    await fine
    answers[2]!.no(new Error('late failure'))
    await failing
    expect(store.identities.value?.foldersWithoutARow).toEqual(['read last'])
    expect(store.loadError.value).toBeNull()
  })
})
