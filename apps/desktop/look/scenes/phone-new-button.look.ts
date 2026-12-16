import { nextTick } from 'vue'
import { expect } from 'vitest'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { scene, crop, boxOf } from '../capture'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'
import { throughTheClient } from '../../test/dom/through-the-client'

scene('phone-new-button', async (stage) => {
  wearTheme('brocrew')
  providersBridge()
  const mounted = stage.mount(
    throughTheClient(PhoneCompanion, { processMemory: async () => null }),
    {
      mac: 'Mac',
      connected: true,
      coverageComplete: true,
      minute: 0,
      waitingCount: 0,
      conversations: [],
      running: [],
      conversation: null,
    },
  )
  mounted.host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await nextTick()
  expect(mounted.host.querySelector('.phone-new')?.textContent?.trim()).toBe('New')
  await crop('phone-new-button-control', boxOf(mounted.host.querySelector('.phone-head')!))
})
