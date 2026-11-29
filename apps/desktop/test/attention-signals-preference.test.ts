import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
  return values
}

function mainKeeps(initial: boolean) {
  let saved = initial
  const writes: boolean[] = []
  return {
    bridge: {
      read: async () => saved,
      write: async (signals: boolean) => {
        writes.push(signals)
        saved = signals
        return signals
      },
    },
    writes,
    saved: () => saved,
  }
}

const settled = async () => {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('the attention-signals choice, kept by the main process', () => {
  it('is on until main says otherwise, and shows what main keeps', async () => {
    storage()
    const { useAttentionSignals } =
      await import('../src/renderer/src/composables/useAttentionSignals')
    const main = mainKeeps(false)
    const enabled = useAttentionSignals(main.bridge)
    expect(enabled.value).toBe(true)
    await settled()
    expect(enabled.value).toBe(false)
    expect(main.writes).toEqual([])
    expect(useAttentionSignals(main.bridge)).toBe(enabled)
  })

  it('saves a change in main, and keeps no copy in the window', async () => {
    const values = storage()
    const { useAttentionSignals } =
      await import('../src/renderer/src/composables/useAttentionSignals')
    const main = mainKeeps(true)
    const enabled = useAttentionSignals(main.bridge)
    await settled()
    enabled.value = false
    await settled()
    expect(main.writes).toEqual([false])
    expect(main.saved()).toBe(false)
    expect(values.has('brobot2.attentionSignals')).toBe(false)
  })

  it('carries a window "off" from an earlier build to main once, and forgets the window copy', async () => {
    const values = storage({ 'brobot2.attentionSignals': 'false' })
    const { useAttentionSignals } =
      await import('../src/renderer/src/composables/useAttentionSignals')
    const main = mainKeeps(true)
    const enabled = useAttentionSignals(main.bridge)
    await settled()
    expect(main.writes).toEqual([false])
    expect(enabled.value).toBe(false)
    expect(values.has('brobot2.attentionSignals')).toBe(false)
  })

  it('does not move a window "on", which is what main already says by default', async () => {
    const values = storage({ 'brobot2.attentionSignals': 'true' })
    const { useAttentionSignals } =
      await import('../src/renderer/src/composables/useAttentionSignals')
    const main = mainKeeps(true)
    useAttentionSignals(main.bridge)
    await settled()
    expect(main.writes).toEqual([])
    expect(values.has('brobot2.attentionSignals')).toBe(false)
  })

  it('works as a plain switch when the window has no main to ask', async () => {
    storage()
    const { useAttentionSignals } =
      await import('../src/renderer/src/composables/useAttentionSignals')
    const enabled = useAttentionSignals(undefined)
    expect(enabled.value).toBe(true)
    enabled.value = false
    await nextTick()
    expect(useAttentionSignals(undefined).value).toBe(false)
  })
})
