import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useRuntimeAttention } from '../../src/renderer/src/composables/useRuntimeAttention'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('reads the list as soon as its number changes', async () => {
  let push!: (count: number, byConversation: Record<string, number>) => void
  const personsQueue = vi.fn(async () => null)
  const scope = effectScope()
  const nothing = ref([])
  scope.run(() =>
    useRuntimeAttention({
      store: {
        live: nothing,
        get: () => undefined,
        personsQueue,
        readLimitsDisplay: async () => null,
      },
      agentStore: { identities: nothing },
      persons: {
        view: ref(null),
        limits: ref(null),
        stalled: ref(null),
        workWaits: ref({ incidents: { rows: [] }, recoveries: { rows: [] }, todos: { rows: [] } }),
      },
      rail: ref(null),
      agentHeadingFor: () => '',
      desktop: {
        waitingCount: {
          read: async () => null,
          onWaitingCount: (listener: typeof push) => {
            push = listener
            return () => undefined
          },
        },
      },
      activeId: ref(null),
    } as unknown as Parameters<typeof useRuntimeAttention>[0]),
  )
  push(1, { 'fictional-asker': 1 })
  await vi.advanceTimersByTimeAsync(1)
  expect(personsQueue).toHaveBeenCalledTimes(1)
  push(0, {})
  await vi.advanceTimersByTimeAsync(1)
  expect(personsQueue).toHaveBeenCalledTimes(2)
  scope.stop()
})
