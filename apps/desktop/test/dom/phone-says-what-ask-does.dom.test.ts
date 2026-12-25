import { afterEach, expect, it, vi } from 'vitest'
import { allProviderCapabilities } from '../../../../packages/runtime/src/capabilities'
import { connectionKindFixtures } from '../../look/fixtures/connection-reads'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import type { Provider } from '@brobot2/shared'
import { aPhoneWhoseMacAlsoAnswers, linked } from './phone-fake-mac'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

const FIRST = 'Asks before acting.'
const NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }

it.each([
  [
    'codex',
    `${FIRST} On a Mac or a Linux server, Codex works in the conversation's folder without asking.`,
  ],
  ['claude', FIRST],
] as const)('says what Ask does for %s, wherever the computer is', async (provider, said) => {
  localStorage.clear()
  const signIn = `${provider}:sign-in`
  const usable = { state: 'usable', login: 'account', expiresAt: null }
  const answers: Record<string, (body: Record<string, unknown>) => unknown> = {
    resolveProviderLaunch: () => ({
      provider,
      pickerProvider: provider,
      connectionId: signIn,
      readiness: [{ provider, ready: true }],
    }),
    capabilities: () => allProviderCapabilities(),
    providerCatalogue: () =>
      Object.entries(NAMES).map(([id, displayName]) => ({ id, displayName })),
    providerConnections: () => [],
    connectionKinds: ({ provider: asked }) => connectionKindFixtures(asked as Provider),
    providerLaunchChoices: ({ provider: asked }) => ({
      list: {
        provider: asked,
        models: [],
        notAsked: null,
        standIn: null,
        lastPicked: null,
        startsOn: null,
      },
      auth: usable,
      ready: true,
      defaultConnectionId: `${String(asked)}:sign-in`,
      defaultModel: null,
      defaultModelToSend: null,
    }),
    agentIdentities: () => ({
      identities: [],
      foldersWithoutARow: [],
      defaultApprovalMode: 'ask',
      defaultApprovalModeChosen: false,
    }),
  }
  const mac = aPhoneWhoseMacAlsoAnswers((body) => {
    const answer = answers[body.kind]
    return answer && Promise.resolve(Response.json({ value: answer(body) }))
  })
  const { host } = mount(PhoneBrowser, {}, { width: 390, height: 844 })
  await expect.poll(() => host.querySelector('nav button:last-child')).not.toBeNull()
  host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await linked(mac)
  await expect.poll(() => host.querySelector('.phone-new')).not.toBeNull()
  host.querySelector<HTMLElement>('.phone-new')!.click()
  // Off until the phone knows where a new conversation starts.
  await expect.poll(() => host.querySelector('[data-cy="choose-ask"]:enabled')).not.toBeNull()
  host.querySelector<HTMLElement>('[data-cy="choose-ask"]')!.click()
  await expect
    .poll(() => host.querySelector('[data-cy="first-approval-description"]')?.textContent?.trim())
    .toBe(`${said} Your choice stays for new conversations; change it on your computer.`)
})
