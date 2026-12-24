import { afterEach, expect, it, vi } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import {
  aPhoneWhoseLaunchChoicesFail,
  aPhoneWhoseLaunchChoicesNeverArrive,
  linked,
} from './phone-fake-mac'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

it.each([
  ['while the launch choices load', aPhoneWhoseLaunchChoicesNeverArrive, 'Reading launch choices…'],
  [
    'after the launch choices fail',
    () => aPhoneWhoseLaunchChoicesFail('The Mac could not list the models.'),
    'Could not read launch choices.',
  ],
])(
  'the New conversation page keeps its heading and a usable Back %s, and when the link drops',
  async (_when, aPhone, said) => {
    localStorage.clear()
    const mac = aPhone()
    const { host } = mount(PhoneBrowser, {}, { width: 390, height: 844 })
    await expect.poll(() => host.querySelector('nav button:last-child')).not.toBeNull()
    host.querySelector<HTMLElement>('nav button:last-child')!.click()
    await linked(mac)
    await expect.poll(() => host.querySelector('.phone-new')).not.toBeNull()
    host.querySelector<HTMLElement>('.phone-new')!.click()
    const page = () => host.querySelector<HTMLElement>('[data-screen="new"]')
    await expect
      .poll(() => page()?.querySelector('[data-cy="overlay-provider-status"]')?.textContent)
      .toContain(said)
    const heading = () => page()?.querySelector<HTMLElement>('.session-header')
    const back = () => heading()?.querySelector<HTMLElement>('.header-back')
    expect(heading()?.textContent).toContain('New conversation')
    expect(back()?.textContent).toContain('Back')
    expect(back()?.closest('[inert]')).toBeNull()

    mac.drop()
    await expect.poll(() => page()?.querySelector('[data-held-while-away]')).not.toBeNull()
    expect(heading()?.textContent).toContain('New conversation')
    expect(back()?.closest('[data-held-while-away]')).toBeNull()
  },
)
