import { defineComponent, h, nextTick } from 'vue'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { phoneConversationRows } from '../../test/dom/phone-conversation-rows'
import { throughTheClient } from '../../test/dom/through-the-client'
import { unmountAll } from '../../test/dom/harness'
import type { ProcessMemory } from '../../src/shared/runtime-ipc'
import { scene, crop, boxOf } from '../capture'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'

scene('phone-status-memory', async (stage) => {
  wearTheme('crew-night')
  providersBridge()
  localStorage.clear()
  const rows = phoneConversationRows(3)
  async function totals(name: string, reading: () => Promise<ProcessMemory | null>) {
    const surface = defineComponent({
      setup: () => () =>
        h(PhoneCompanion, {
          mac: 'Mac',
          connected: true,
          coverageComplete: true,
          minute: 0,
          waitingCount: 0,
          conversations: rows,
          running: rows,
          conversation: null,
        }),
    })
    const mounted = stage.mount(throughTheClient(surface, { processMemory: reading }), {})
    mounted.host.querySelector<HTMLElement>('.phone-status-link')!.click()
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
    await crop(name, boxOf(mounted.host.querySelector<HTMLElement>('.phone-totals')!))
    unmountAll()
  }
  await totals('phone-memory-measured', async () => ({
    conversations: rows.map(({ sessionId }) => ({
      conversation: sessionId,
      bytes: 314 * 1024 ** 2,
    })),
  }))
  await totals('phone-memory-not-measured', async () => ({
    conversations: [],
    unmeasured: 'Not listed just now.',
  }))
  await totals('phone-memory-not-read', async () => null)
})
