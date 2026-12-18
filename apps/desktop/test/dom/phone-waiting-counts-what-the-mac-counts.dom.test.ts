import { afterEach, expect, it, vi } from 'vitest'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { aPhoneWhoseMacAlsoAnswers, linked } from './phone-fake-mac'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

it('the phone counts an agent whose provider must be chosen, as the Mac does', async () => {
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
})
