import { expect } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { aPhoneWhoseLaunchChoicesFail, linked } from '../../test/dom/phone-fake-mac'
import { scene, crop, boxOf } from '../capture'
import { wearTheme } from '../fixtures/themes'
import { providersBridge } from '../fixtures/providers'

scene('phone-launch-failure', async (stage) => {
  wearTheme('crew-night')
  providersBridge()
  localStorage.clear()
  const mac = aPhoneWhoseLaunchChoicesFail('The Mac could not list the models.')
  const { host } = stage.mount(PhoneBrowser, {})
  const found = (selector: string) => expect.poll(() => host.querySelector(selector)).not.toBeNull()
  await found('nav button:last-child')
  host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await linked(mac)
  await found('.phone-new')
  host.querySelector<HTMLElement>('.phone-new')!.click()
  // Said before and after the change, so the picture is taken once the failure is on the page.
  await expect.poll(() => host.textContent).toContain('Could not read launch choices.')
  await crop('phone-launch-failure', boxOf(host))
})
