import { effectScope, nextTick } from 'vue'
import { describe, expect, it } from 'vitest'
import type { WaitingCountBridge } from '../src/shared/attention-signals'
import { useWaitingCount } from '../src/renderer/src/composables/useWaitingCount'

function main(first: number | null) {
  const listeners = new Set<Parameters<WaitingCountBridge['onWaitingCount']>[0]>()
  return {
    bridge: {
      read: async () => (first === null ? null : { count: first, byConversation: { own: first } }),
      onWaitingCount: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    } satisfies WaitingCountBridge,
    push: (count: number) => listeners.forEach((listener) => listener(count, { helper: count })),
    listening: () => listeners.size,
  }
}

describe('the number the window shows for what waits on the person', () => {
  it('is what main read, then every number main pushes, and null until main has said', async () => {
    const m = main(4)
    const scope = effectScope()
    const count = scope.run(() => useWaitingCount(m.bridge))!
    expect(count.value).toBeNull()
    await nextTick()
    await Promise.resolve()
    expect(count.value).toEqual({ count: 4, byConversation: { own: 4 } })
    m.push(6)
    expect(count.value).toEqual({ count: 6, byConversation: { helper: 6 } })
    scope.stop()
    expect(m.listening()).toBe(0)
  })

  it('takes a number pushed while the read was out as the newer one', async () => {
    const m = main(2)
    const count = useWaitingCount(m.bridge)
    m.push(9)
    await Promise.resolve()
    await Promise.resolve()
    expect(count.value).toEqual({ count: 9, byConversation: { helper: 9 } })
  })
})
