import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import NewConversationButton from '../../src/renderer/src/components/NewConversationButton.vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import { throughTheClient } from './through-the-client'
import { mount, unmountAll } from './harness'
import { providersBridge } from '../../look/fixtures/providers'

afterEach(unmountAll)

it('uses one New component for the rail and phone, with each label and action', async () => {
  providersBridge()
  const railNew = vi.fn()
  const rail = mount(SideRail, {
    open: [],
    activeId: null,
    place: null,
    onNewConversation: railNew,
  })
  const phoneNew = vi.fn()
  const phone = mount(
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
      onNew: phoneNew,
    },
    { width: 390, height: 680 },
  )
  phone.host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await nextTick()
  for (const host of [rail.host, phone.host]) {
    const button = host.querySelector<HTMLElement>('.new-conversation-button')!
    const instance = (button as HTMLElement & { __vueParentComponent: { type: unknown } })
      .__vueParentComponent
    expect(instance.type).toBe(NewConversationButton)
    expect(button.querySelector('use')?.getAttribute('href')).toBe('#i-chat')
  }
  const railButton = rail.q('new-conversation')
  expect(railButton.textContent).toContain('New conversation')
  expect(railButton.querySelector('span')).not.toBeNull()
  const phoneButton = phone.host.querySelector<HTMLButtonElement>('.phone-new')!
  expect(phoneButton.textContent?.trim()).toBe('New')
  expect(phoneButton.querySelector('span')).toBeNull()
  expect(phoneButton.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  railButton.click()
  phoneButton.click()
  expect(railNew).toHaveBeenCalledTimes(1)
  expect(phoneNew).toHaveBeenCalledTimes(1)
})
