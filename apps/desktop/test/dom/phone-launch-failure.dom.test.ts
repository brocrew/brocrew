import { afterEach, expect, it, vi } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { aPhoneWhoseLaunchChoicesFail, linked } from './phone-fake-mac'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

it("shows a failed launch read in the Mac's status block: the error, Try again, then Details", async () => {
  localStorage.clear()
  const mac = aPhoneWhoseLaunchChoicesFail('The Mac could not list the models.')
  const { host } = mount(PhoneBrowser, {}, { width: 390, height: 844 })
  await expect.poll(() => host.querySelector('nav button:last-child')).not.toBeNull()
  host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await linked(mac)
  await expect.poll(() => host.querySelector('.phone-new')).not.toBeNull()
  host.querySelector<HTMLElement>('.phone-new')!.click()
  // The block first reads "Reading launch choices…"; Try again means the failure is on the page.
  await expect.poll(() => host.querySelector('[data-cy="overlay-provider-retry"]')).not.toBeNull()
  const block = host.querySelector<HTMLElement>('[data-cy="overlay-provider-status"]')!
  expect(block.getAttribute('role')).toBe('status')
  expect([...block.children].map((part) => part.tagName)).toEqual(['P', 'BUTTON', 'DETAILS'])
  expect(block.children[0]!.textContent).toBe('Could not read launch choices.')
  expect(block.children[1]!.textContent?.trim()).toBe('Try again')
  expect(block.querySelector('[data-cy="error-details-toggle"]')?.textContent).toBe('Details')
  expect(block.querySelector('[data-cy="error-details-text"]')?.textContent).toBe(
    'The Mac could not list the models.',
  )
  const before = mac.asked()
  block.querySelector<HTMLElement>('[data-cy="overlay-provider-retry"]')!.click()
  await expect.poll(mac.asked).toBeGreaterThan(before)
})
