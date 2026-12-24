import { afterEach, expect, it, vi } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { aPhoneWhoseMacAlsoAnswers, linked } from './phone-fake-mac'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

it('the phone counts and lists an agent whose provider must be chosen', async () => {
  localStorage.clear()
  const mac = aPhoneWhoseMacAlsoAnswers((body) => {
    if (body.kind !== 'agentIdentities') return undefined
    const value = {
      identities: [],
      foldersWithoutARow: [],
      defaultApprovalMode: 'ask',
      use: [
        {
          slug: 'designer',
          conversations: 2,
          thisAppMintsIt: true,
          isLaunching: false,
          isStarting: false,
          runsOn: {
            provider: null,
            from: 'its-conversations-differ',
            startedOn: { claude: 1, codex: 1 },
          },
        },
      ],
    }
    return Promise.resolve(Response.json({ value }))
  })
  const { host } = mount(PhoneBrowser, {}, { width: 390, height: 844 })
  await linked(mac)
  const badge = () =>
    [...host.querySelectorAll('nav button')]
      .find((tab) => tab.textContent?.includes('Waiting on you'))
      ?.querySelector('[data-cy="waiting-badge"]')
  await expect.poll(() => badge()?.textContent?.trim()).toBe('1')
  // The card the badge counts is on the list too, and pressing it says where to choose.
  const choose = () =>
    host.querySelector<HTMLElement>('[data-cy="waiting-provider-choose-designer"]')
  await expect.poll(() => choose()).not.toBeNull()
  choose()!.click()
  await expect
    .poll(() => host.querySelector('.phone-notice')?.textContent)
    .toContain('Set up a provider on your computer.')
})
