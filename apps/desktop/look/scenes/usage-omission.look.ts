import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { crop, scene } from '../capture'
import { settle } from '../fixtures/window'
import AppTitleBar from '../../src/renderer/src/components/AppTitleBar.vue'

scene('usage-omission', async (stage) => {
  const now = Date.now()
  const reading = (word: string, usedPercent: number | null) => ({
    window: word,
    usedPercent,
    at: now,
    resetsAt: now + (word === '5-hour' ? 3 : 48) * 3_600_000,
    period: { word, durationMs: null, bucket: false, bucketName: null },
  })
  for (const state of ['omitted', 'unknown', 'populated'] as const) {
    const usage = {
      claude: [
        ...(state === 'omitted' ? [] : [reading('5-hour', state === 'unknown' ? null : 28)]),
        reading('weekly', 61),
      ],
      codex: [reading('weekly', 35)],
    }
    ;(window as { api?: unknown }).api = {
      runtime: {
        providerCatalogue: async () => PROVIDER_DESCRIPTORS,
        providerUsage: async () => usage,
        onProvidersChanged: () => () => {},
      },
    }
    const mounted = stage.mount(
      AppTitleBar,
      { info: null, error: null, style: { width: '100%' } },
      { height: 32 },
    )
    await settle()
    mounted.q('app-usage').click()
    await settle()
    await crop(state, { x: 0, y: 0, width: stage.width, height: 280 })
    mounted.unmount()
  }
})
