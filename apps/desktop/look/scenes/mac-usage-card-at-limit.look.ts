import UsageCards from '../../src/renderer/src/components/UsageCards.vue'
import { scene, crop, boxOf } from '../capture'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'

/**
 * 🎨 **An open usage card of a provider at its limit** — the limit and when it ends, with no
 * conversations running. Fake data only.
 */
scene('mac-usage-card-at-limit', async (stage) => {
  wearTheme('crew-night')
  providersBridge()
  const mounted = stage.mount(
    UsageCards,
    {
      groups: [
        {
          connectionId: 'claude:subscription',
          key: 'claude:subscription',
          provider: 'claude',
          connectionName: 'Claude',
          kind: 'subscription',
          onServer: false,
          atItsLimit: 'At its limit until 4:00 PM',
          noWindows: 'Usage not read yet',
          windows: [],
          tightest: null,
          agents: [],
          working: [],
          onThePreviousAccount: new Set(),
          words: 'Claude',
        },
      ],
      totals: { open: 0, working: 0, memory: null, unmeasured: null },
      clock: 0,
      openKey: 'claude:subscription',
    },
    { width: 420, height: 200 },
  )
  await new Promise((done) => setTimeout(done, 50))
  await crop('mac-usage-card-at-limit', boxOf(mounted.host.querySelector('details')!))
})
