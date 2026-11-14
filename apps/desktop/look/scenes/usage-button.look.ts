import { vi } from 'vitest'
import { computed, defineComponent, h, inject, provide } from 'vue'
import { crop, scene } from '../capture'
import { settle } from '../fixtures/window'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import AppTitleBar from '../../src/renderer/src/components/AppTitleBar.vue'
import type { ProviderUsage } from '../../src/renderer/src/composables/useProviderUsage'

// Preview data projection only. All title-bar/popover markup and styles are the real components.
vi.mock('../../src/renderer/src/composables/useUsageCells', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/renderer/src/composables/useUsageCells')>()
  return {
    ...original,
    useUsageCells(...args: Parameters<typeof original.useUsageCells>) {
      const context = inject<{ after: boolean; usage: ProviderUsage }>('usage-presence-preview')!
      const before = original.useUsageCells(...args)
      if (!context.after) return before
      const supplied = computed(() => Object.entries(context.usage).flatMap(([provider, readings]) =>
        readings.flatMap((reading) => {
          const period = reading.period
          if (!period || period.bucket) return []
          const short = period.word === '5-hour' ? '5h' : period.word === 'weekly' ? 'week' : null
          return short === null ? [] : [{ provider, short, reading, key: `${provider}-${short}` }]
        }),
      ))
      const cells = computed(() => before.cells.value.filter((cell) =>
        original.TOTALS.has(cell.key) || supplied.value.some((window) => window.key === cell.key),
      ))
      const line = computed(() => {
        const seen = new Set<string>()
        const windows = supplied.value.map(({ provider, short, reading }) => {
          const prefix = seen.has(provider) ? '' : `${args[1]?.()[provider as keyof ProviderUsage] ?? 'Provider'} `
          seen.add(provider)
          return `${prefix}${short} ${reading.usedPercent === null ? '?' : `${Math.round(reading.usedPercent)}%`}`
        })
        // This scene deliberately leaves the unrelated agent and memory readings unread.
        return [...windows, '? agents', '?'].join(' · ')
      })
      return { cells, line, description: computed(() => cells.value.map((cell) => cell.name).join('. ')) }
    },
  }
})

scene('usage-button', async (stage) => {
  const now = Date.now()
  const hour = 3_600_000
  const reading = (word: string, usedPercent: number | null) => ({
    window: word === '5-hour' ? 'five_hour' : 'seven_day',
    period: { word, durationMs: word === '5-hour' ? 5 * hour : 168 * hour, bucket: false, bucketName: null },
    usedPercent, resetsAt: now + (word === '5-hour' ? 3 : 48) * hour, at: now,
  })
  const examples: { key: string; usage: ProviderUsage }[] = [
    { key: 'omitted', usage: { claude: [reading('weekly', 61)], codex: [reading('weekly', 35)] } },
    { key: 'reported-unknown', usage: { claude: [reading('5-hour', null), reading('weekly', 61)], codex: [reading('weekly', 35)] } },
    { key: 'populated', usage: { claude: [reading('5-hour', 28), reading('weekly', 61)], codex: [reading('weekly', 35)] } },
  ]
  for (const example of examples) {
    for (const after of [false, true]) {
      ;(window as { api?: unknown }).api = {
        runtime: {
          providerCatalogue: async () => PROVIDER_DESCRIPTORS,
          providerUsage: async () => example.usage,
          onProvidersChanged: () => () => {},
        },
      }
      const Surface = defineComponent({
        setup() {
          provide('usage-presence-preview', { after: true, usage: example.usage })
          return () => h(AppTitleBar, { info: null, error: null, style: { width: '100%' } })
        },
      })
      const mounted = stage.mount(Surface, {}, { width: stage.width, height: 32 })
      await settle()
      const trigger = mounted.q('app-usage')
      if (after) {
        // Proposed label and affordance only, on the real native-popover trigger.
        trigger.textContent = 'Usage ▾'
        Object.assign(trigger.style, { height: '24px', padding: '0 9px', border: '1px solid var(--line-strong)', borderRadius: '6px', background: 'var(--panel-2)', fontWeight: '600', cursor: 'pointer', flex: 'none' })
      }
      trigger.click()
      await settle()
      await crop(`${example.key}-${after ? 'button' : 'text'}`, { x: 0, y: 0, width: stage.width, height: 280 })
      mounted.unmount()
    }
  }
})
