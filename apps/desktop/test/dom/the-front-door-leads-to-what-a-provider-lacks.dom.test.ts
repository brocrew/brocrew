import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref } from 'vue'
import type { Provider } from '@brobot2/shared'
import { OFFERED_PROVIDERS, providerDescriptor } from '@brobot2/shared/providers'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { OfferedConnection } from '../../src/shared/provider-launch'
import type { AuthState } from '../../src/shared/runtime-ipc'
import { KEY_CANNOT_PAY, KEY_REJECTED, SAVED_KEY_UNREADABLE } from '../../src/shared/api-key-error'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { asClient, desktopClient } from '../lib/desktop-client'
import { resolveProviderLaunch } from '../../src/main/models/launch'
import { useLaunchProvider } from '../../src/renderer/src/composables/useLaunchProvider'
import { createModelLists } from '../lib/model-lists-fixture'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { mount } from './harness'
import { providerLaunchFixture, settleProviderLaunch as settle } from './provider-launch.fixture'

providerLaunchFixture()

const NAMES = { claude: 'Claude', codex: 'Codex' } as const
type Named = keyof typeof NAMES

const REFUSED = { state: 'stale', reason: KEY_REJECTED } as const
const SIGNED_OUT: AuthState = {
  state: 'absent',
  reason: 'This fictional profile has no sign-in yet.',
}

const connection = (
  provider: Provider,
  authMethod: 'api-key' | 'sign-in',
  auth: AuthState,
): OfferedConnection => ({
  id: `${provider}:${authMethod}`,
  provider,
  name: authMethod,
  authMethod,
  credentialSource: authMethod === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
  enabled: true,
  kind: `${provider}-${authMethod === 'api-key' ? 'api-key' : 'subscription'}`,
  auth,
})

/** The start page on one connection that can't start, beside the provider's other ones. */
async function frontDoor(
  provider: Provider,
  on: OfferedConnection,
  others: readonly OfferedConnection[] = [],
  touch = false,
  /** Whether the app chooses the provider, as on the start page when nobody named one. */
  chosenByTheApp = false,
  elsewhere?: OfferedConnection,
) {
  const checkApiKey = vi.fn<ClientProviderApi['checkApiKey']>()
  const api: ClientProviderApi = {
    ...desktopClient(
      () => window.api.runtime,
      () => undefined,
    ),
    checkApiKey,
    resolveProviderLaunch: async (input) => resolveProviderLaunch(input, null),
    providerLaunchChoices: async (input) => {
      // A sign-in nobody has made isn't listed as a connection.
      const connections =
        input.provider === provider
          ? [on, ...others]
          : elsewhere?.provider === input.provider
            ? [elsewhere]
            : []
      const asked = connections[0] ?? connection(input.provider, 'sign-in', SIGNED_OUT)
      const auth = asked.auth!
      return {
        list: {
          provider: input.provider,
          models: [],
          notAsked: null,
          standIn: null,
          lastPicked: null,
          startsOn: null,
        },
        auth,
        ready: auth.state === 'unknown' ? null : false,
        ...(auth.state === 'usable' ? {} : { reason: auth.reason }),
        connections,
        defaultConnectionId: asked.id,
        defaultModel: null,
        defaultModelToSend: null,
      }
    },
  }
  const lists = createModelLists(() => api)
  await Promise.all(OFFERED_PROVIDERS.map((one) => lists.read(one)))
  const openProviders = vi.fn()
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(api))
        const chosen = chosenByTheApp
          ? useLaunchProvider(lists, ref(NO_LAUNCH_CHOICES), ref(null)).provider
          : ref(provider)
        return () =>
          chosen.value !== null &&
          h(NewConversation, {
            busy: false,
            error: null,
            draft: 'Keep these fictional words.',
            handing: createAttachmentBook().handing(draftKey('fictional-needs-setup-door')),
            defaultProvider: chosen.value,
            providerReadiness: Object.fromEntries(OFFERED_PROVIDERS.map((one) => [one, false])),
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            capabilities: null,
            choices: NO_LAUNCH_CHOICES,
            lists,
            touch,
            onOpenProviders: openProviders,
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  const all = (cy: string) =>
    [...m.host.querySelectorAll(`[data-cy="${cy}"]`)].map((one) => one.textContent?.trim())
  return { m, openProviders, all, checkApiKey }
}

const providers = Object.keys(NAMES) as Named[]

it.each(providers)('%s: a refused key beside another connection leads to Providers', async (p) => {
  const key = connection(p, 'api-key', REFUSED)
  const { m, openProviders, all } = await frontDoor(p, key, [
    connection(p, 'sign-in', { state: 'stale', reason: 'A fictional sign-in ended.' }),
  ])
  expect(all('send-blocked')).toHaveLength(1)
  expect(m.q('send-prompt').getAttribute('title')).toBe(`${NAMES[p]}: ${KEY_REJECTED}`)
  expect(all('notice-fix')).toEqual(['Set up a provider'])
  m.q('notice-fix').click()
  expect(openProviders).toHaveBeenCalledExactlyOnceWith(p)
})

const CANNOT_PAY: AuthState = { state: 'absent', reason: KEY_CANNOT_PAY }

it.each(providers)('%s: a key without credit can be checked again above Send', async (p) => {
  const key = connection(p, 'api-key', CANNOT_PAY)
  const { m, all, checkApiKey } = await frontDoor(p, key, [
    connection(p, 'sign-in', { state: 'stale', reason: 'A fictional sign-in ended.' }),
  ])
  expect(m.q('send-prompt').getAttribute('title')).toBe(`${NAMES[p]}: ${KEY_CANNOT_PAY}`)
  expect(m.q('send-blocked').textContent).toContain(KEY_CANNOT_PAY)
  expect(all('notice-fix')).toEqual(['Set up a provider', 'Check again'])

  // Still without credit: it says so, and can be asked again.
  checkApiKey.mockResolvedValueOnce({ ok: false, reason: 'fictional', cannotPay: true })
  const again = () => m.all('notice-fix')[1] as HTMLButtonElement
  again().click()
  await settle()
  expect(checkApiKey).toHaveBeenCalledExactlyOnceWith({ provider: p, connectionId: key.id })
  expect(all('notice-fix')).toEqual(['Set up a provider', 'Check again'])

  // Nobody answered: it says that, and can be asked again.
  checkApiKey.mockResolvedValueOnce({ ok: false, reason: 'Fictional: nobody was reached.' })
  again().click()
  await settle()
  expect(m.q('send-blocked').textContent).toContain('Key check failed. Try again.')
  expect(all('notice-fix')).toEqual(['Set up a provider', 'Check again'])

  checkApiKey.mockImplementationOnce(async () => {
    Object.assign(key, { auth: { state: 'usable', login: 'account', expiresAt: null } })
    return { ok: true }
  })
  again().click()
  await settle()
  expect(m.host.textContent).not.toContain(KEY_CANNOT_PAY)
  expect(m.host.textContent).not.toContain('Key check failed')
})

it.each(providers)('%s: a key without credit alone can be checked again too', async (p) => {
  const key = connection(p, 'api-key', CANNOT_PAY)
  const { m, all, checkApiKey } = await frontDoor(p, key)
  expect(all('provider-readiness-failure').join()).toContain(KEY_CANNOT_PAY)
  expect(all('new-provider-setup')).toEqual(['Set up a provider'])
  checkApiKey.mockResolvedValueOnce({ ok: false, reason: 'fictional', cannotPay: true })
  m.q('server-check').click()
  await settle()
  expect(checkApiKey).toHaveBeenCalledExactlyOnceWith({ provider: p, connectionId: key.id })
})

it.each(providers)('%s: an unreadable key gives its reason on Send', async (p) => {
  const key = connection(p, 'api-key', { state: 'absent', reason: SAVED_KEY_UNREADABLE })
  const { m, all } = await frontDoor(p, key, [
    connection(p, 'sign-in', { state: 'stale', reason: 'A fictional sign-in ended.' }),
  ])
  expect(m.q('send-prompt').getAttribute('title')).toBe(`${NAMES[p]}: ${SAVED_KEY_UNREADABLE}`)
  expect(all('notice-fix')).toEqual(['Set up a provider'])
})

it('starts on the provider whose key was refused, not on one nobody set up', async () => {
  const { m, openProviders, all } = await frontDoor(
    'claude',
    connection('claude', 'api-key', REFUSED),
    [connection('claude', 'sign-in', { state: 'stale', reason: 'A fictional sign-in ended.' })],
    false,
    true,
  )
  expect(m.q('send-blocked').textContent).toContain('Key refused.')
  expect(m.host.textContent).not.toContain('Codex')
  expect(all('notice-fix')).toEqual(['Set up a provider'])
  m.q('notice-fix').click()
  expect(openProviders).toHaveBeenCalledExactlyOnceWith('claude')
})

const NOT_READY = [
  { on: 'api-key', auth: REFUSED },
  { on: 'sign-in', auth: { state: 'stale', reason: 'A fictional sign-in ended.' } },
] as const
it.each(
  OFFERED_PROVIDERS.flatMap((tried) =>
    OFFERED_PROVIDERS.filter((one) => one !== tried).flatMap((other) =>
      NOT_READY.map(({ on, auth }) => ({ tried, other, on, auth })),
    ),
  ),
)(
  'names $tried, whose key was refused last, beside $other whose $on stopped working before',
  async ({ tried, other, on, auth }) => {
    const { m, openProviders } = await frontDoor(
      tried,
      { ...connection(tried, 'api-key', REFUSED), keySavedAt: 2 },
      [],
      false,
      true,
      { ...connection(other, on, auth), ...(on === 'api-key' ? { keySavedAt: 1 } : {}) },
    )
    const name = providerDescriptor(tried).displayName
    expect(m.q('send-blocked').textContent).toContain(`${name}: Key refused.`)
    m.q('notice-fix').click()
    expect(openProviders).toHaveBeenCalledExactlyOnceWith(tried)
  },
)

it.each(
  providers.flatMap(
    (p) =>
      [
        [p, 'refused', REFUSED],
        [p, 'without credit', CANNOT_PAY],
      ] as const,
  ),
)('%s: a key %s, alone, is said as a key and not as a sign-in', async (p, _, auth) => {
  const { m, all, openProviders } = await frontDoor(p, connection(p, 'api-key', auth))
  // The other providers are in the same list, so the line names its own.
  expect(all('provider-readiness-failure')).toContain(`${NAMES[p]}: ${auth.reason}`)
  expect(all('provider-readiness-failure')).not.toContain(`${NAMES[p]} isn't signed in.`)
  expect(all('new-provider-setup')).toEqual(['Set up a provider'])
  m.q('new-provider-setup').click()
  expect(openProviders).toHaveBeenCalledExactlyOnceWith(p)
})

it.each(providers)("%s: the other provider's key is said as a key too", async (p) => {
  const other = p === 'claude' ? 'codex' : 'claude'
  const { all } = await frontDoor(
    p,
    connection(p, 'sign-in', SIGNED_OUT),
    [],
    false,
    false,
    connection(other, 'api-key', CANNOT_PAY),
  )
  expect(all('provider-readiness-failure')).toContain(`${NAMES[p]} isn't signed in.`)
  expect(all('provider-readiness-failure')).toContain(`${NAMES[other]}: ${CANNOT_PAY.reason}`)
})

it.each(providers)('%s: no sign-in is said in plain words beside a refused key', async (p) => {
  const { m, all } = await frontDoor(p, connection(p, 'sign-in', SIGNED_OUT), [
    connection(p, 'api-key', REFUSED),
  ])
  expect(m.q('send-blocked').textContent).toContain(`${NAMES[p]} isn't signed in.`)
  expect(m.host.textContent).not.toContain('profile')
  expect(all('notice-fix')).toEqual(['Set up a provider'])
})

it('a check that could not run offers no set-up', async () => {
  const { m, all } = await frontDoor(
    'codex',
    connection('codex', 'sign-in', { state: 'unknown', reason: 'The fictional check failed.' }),
    [connection('codex', 'api-key', REFUSED)],
  )
  expect(m.q('send-blocked').textContent).toContain('The fictional check failed.')
  expect(all('notice-fix')).toEqual([])
})

it('a phone says why and offers no button, since providers are set up on the computer', async () => {
  const { m, all } = await frontDoor(
    'codex',
    connection('codex', 'api-key', REFUSED),
    [connection('codex', 'sign-in', { state: 'stale', reason: 'A fictional sign-in ended.' })],
    true,
  )
  expect(m.q('send-blocked').textContent).toContain('Key refused.')
  expect(all('notice-fix')).toEqual([])
})
