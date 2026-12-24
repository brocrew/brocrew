import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide } from 'vue'
import type { AuthState } from '@brobot2/runtime'
import type { Provider } from '../../src/shared/runtime-ipc'
import { DEFAULT_PROFILE_ID, PROVIDER_NAME } from '../../src/shared/runtime-ipc'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { providerLaunchChoices } from '../../src/main/models/launch'
import { createModelLists } from '../lib/model-lists-fixture'
import { desktopClient } from '../lib/desktop-client'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { mount } from './harness'
import { providerLaunchFixture, settleProviderLaunch as settle } from './provider-launch.fixture'

const providers = Object.keys(PROVIDER_NAME) as Provider[]
const unknown: AuthState = {
  state: 'unknown',
  reason:
    'Fictional sign-in unavailable at /fictional/provider/session.json. Open Providers to fix it.',
}
const usable: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const list = (provider: Provider, notAsked: ModelList['notAsked']): ModelList => ({
  provider,
  notAsked,
  standIn: null,
  lastPicked: { model: 'manual', effort: null },
  startsOn: null,
  models: [{ id: 'manual', label: 'Manual choice', addedBy: 'a-person' }],
})
providerLaunchFixture()

/** The front door with every provider read held until the test answers it. */
function doorWithHeldReads(startsOn: Provider = 'codex') {
  const gates = new Map<
    Provider,
    {
      resolve: (value: ProviderLaunchChoices) => void
      reject: (error: Error) => void
    }
  >()
  const read = vi.fn(
    ({ provider }: { provider: Provider }) =>
      new Promise<ProviderLaunchChoices>((resolve, reject) => {
        gates.set(provider, { resolve, reject })
      }),
  )
  const api = {
    ...desktopClient(
      () => window.api.runtime,
      () => undefined,
    ),
    providerLaunchChoices: read,
    checkProviderAuth: vi.fn(async (): Promise<AuthState> => unknown),
  }
  const lists = createModelLists(() => api)
  const start = vi.fn()
  const handing = createAttachmentBook().handing(NEW_CONVERSATION)
  const host = defineComponent({
    setup() {
      provide(CLIENT_PROVIDERS, api)
      return () =>
        h(NewConversation, {
          busy: false,
          error: null,
          draft: 'Keep my draft.',
          handing,
          defaultProvider: startsOn,
          providerReadiness: Object.fromEntries(
            providers.map((provider) => [provider, lists.choices(provider)?.ready ?? null]),
          ),
          defaultApprovalMode: 'ask',
          approvalDefaultChosen: true,
          capabilities: null,
          choices: { ...NO_LAUNCH_CHOICES },
          lists,
          onStart: start,
        })
    },
  })
  const view = mount(host, {}, { width: 1000, height: 900 })
  const reads = providers.map((provider) => lists.read(provider))
  return { gates, read, lists, start, view, reads, api }
}

it('offers no provider setup while the check runs, nor after it finds one', async () => {
  const { gates, read, view, reads } = doorWithHeldReads()
  await settle()
  expect(view.host.innerText).toContain('Checking providers…')
  expect(view.all('new-provider-setup')).toHaveLength(0)
  expect(view.host.innerText).not.toContain('Set up a provider')

  const signedIn = (provider: Provider): ProviderLaunchChoices => ({
    ...providerLaunchChoices(list(provider, null), usable),
    defaultConnectionId: `${provider}:sign-in`,
  })
  // The page reads again for the connection the first answer names.
  read.mockImplementation(async ({ provider }) => signedIn(provider))
  for (const provider of providers) gates.get(provider)!.resolve(signedIn(provider))
  await Promise.all(reads)
  await settle()
  expect(view.host.innerText).not.toMatch(/checking/i)
  expect(view.all('new-provider-setup')).toHaveLength(0)
  expect(view.host.innerText).not.toContain('Set up a provider')
  expect(view.all('send-prompt')).toHaveLength(1)
})

it.each(['unknown auth', 'refused catalogue', 'rejected read', 'omitted reason'] as const)(
  'ends checking on settled %s, preserves supplied facts, and updates after recovery',
  async (failure) => {
    const { gates, read, lists, start, view, reads } = doorWithHeldReads()
    await settle()
    expect(view.host.innerText).toContain('Checking providers…')
    expect(view.all('provider-readiness-failure')).toHaveLength(0)
    expect(view.all('new-provider-setup')).toHaveLength(0)
    expect(view.host.innerText).not.toContain('Set up a provider')
    for (const provider of providers) expect(lists.readiness(provider).state).toBe('pending')

    const reason =
      failure === 'unknown auth'
        ? unknown.reason
        : failure === 'refused catalogue'
          ? 'Fictional catalogue denied this read.'
          : 'Fictional IPC read rejected.'
    for (const provider of providers) {
      const gate = gates.get(provider)!
      if (failure === 'omitted reason')
        gate.resolve({
          list: list(provider, { ok: false, reason: 'no-profile' }),
          auth: unknown,
          ready: null,
          defaultModel: null,
          defaultModelToSend: null,
        })
      else if (failure === 'rejected read') gate.reject(new Error(reason))
      else
        gate.resolve(
          providerLaunchChoices(
            list(
              provider,
              failure === 'refused catalogue'
                ? { ok: false, reason: 'refused', detail: reason }
                : { ok: false, reason: 'no-profile' },
            ),
            unknown,
          ),
        )
    }
    await Promise.all(reads)
    await settle()
    expect(view.host.innerText).not.toMatch(/checking/i)
    expect(view.all('send-prompt')).toHaveLength(0)
    const expectedReason = failure === 'omitted reason' ? null : reason
    expect(view.all('provider-readiness-failure')).toHaveLength(
      expectedReason === null ? 0 : providers.length,
    )
    expect(view.all('provider-readiness-failure').map((row) => row.textContent?.trim())).toEqual(
      expectedReason === null
        ? []
        : providers.map((provider) => `${PROVIDER_NAME[provider]} isn't signed in.`),
    )
    expect(view.host.innerText).not.toContain(reason)
    expect(view.host.innerText).not.toContain('/fictional/provider/session.json')
    expect(view.q('new-provider-setup').textContent?.trim()).toBe('Set up a provider')
    if (expectedReason === null)
      expect(view.host.innerText).toContain('Set up a provider to start a conversation.')
    for (const provider of providers)
      expect(lists.readiness(provider)).toEqual({
        state: 'settled',
        ready: null,
        reason: expectedReason,
      })
    for (const provider of providers) expect(lists.choices(provider)?.ready ?? null).toBeNull()
    expect(start).not.toHaveBeenCalled()

    read.mockImplementation(async ({ provider }) => ({
      ...providerLaunchChoices(list(provider, null), usable),
      defaultConnectionId: `${provider}:sign-in`,
    }))
    lists.forget(DEFAULT_PROFILE_ID)
    await Promise.all(providers.map((provider) => lists.read(provider)))
    await settle()
    expect(view.all('provider-readiness-failure')).toHaveLength(0)
    expect(view.host.innerText).not.toMatch(/checking/i)
    expect(view.q('model-picker-face').textContent).toContain('manual')
    view.q('send-prompt').click()
    await settle()
    expect(start.mock.calls[0]?.[0]).toMatchObject({ provider: 'codex', model: 'manual' })
    expect(start.mock.calls[0]?.[1]).toBe('Keep my draft.')
  },
)

/** The front door starting on a server whose last check could not reach it. */
async function doorOnAnUnreachedServer() {
  const door = doorWithHeldReads()
  const { gates, read, reads } = door
  await settle()
  const unreached: AuthState = { state: 'unknown', reason: 'Disconnected.', server: 'disconnected' }
  const answer = (provider: Provider): ProviderLaunchChoices =>
    provider === 'codex'
      ? {
          ...providerLaunchChoices(list(provider, null), unreached),
          defaultConnectionId: 'fir-box',
          connections: [
            {
              id: 'fir-box',
              provider,
              name: 'Fir box',
              authMethod: 'sign-in',
              credentialSource: 'provider-sign-in',
              sshHost: 'fir-box',
              enabled: true,
              kind: 'codex-server',
              auth: unreached,
            },
          ],
        }
      : providerLaunchChoices(list(provider, { ok: false, reason: 'no-profile' }), unknown)
  read.mockImplementation(async ({ provider }) => answer(provider))
  for (const provider of providers) gates.get(provider)!.resolve(answer(provider))
  await Promise.all(reads)
  await settle()
  return door
}

it('says a server it starts on cannot be reached, offers no Send on the list it gave before, and names no sign-in', async () => {
  const { view } = await doorOnAnUnreachedServer()
  expect(view.all('send-prompt')).toHaveLength(0)
  expect(view.all('provider-readiness-failure').map((row) => row.textContent?.trim())).toEqual(
    providers.map((provider) =>
      provider === 'codex'
        ? "Fir box can't be reached."
        : `${PROVIDER_NAME[provider]} isn't signed in.`,
    ),
  )
})

it('offers Check again for a server it cannot reach, not provider setup, and checks that connection again', async () => {
  const { view, read, api } = await doorOnAnUnreachedServer()
  expect(view.all('new-provider-setup')).toHaveLength(0)
  read.mockClear()
  view.q('server-check').click()
  await settle()
  expect(api.checkProviderAuth).toHaveBeenCalledWith({
    provider: 'codex',
    profileId: DEFAULT_PROFILE_ID,
    connectionId: 'fir-box',
    probe: true,
  })
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({ provider: 'codex', connectionId: 'fir-box' }),
  )
})

it("says what to do about a model server that is off, in that server's own words", async () => {
  const reason = "Couldn't reach Ollama. Open it, then press Check again."
  const off: AuthState = { state: 'unknown', reason, server: 'cannot-connect' }
  const { gates, read, reads, view } = doorWithHeldReads('opencode')
  await settle()
  const answer = (provider: Provider): ProviderLaunchChoices =>
    provider === 'opencode'
      ? {
          ...providerLaunchChoices(list(provider, null), off),
          defaultConnectionId: 'ollama',
          connections: [
            {
              id: 'ollama',
              provider,
              name: 'Ollama',
              authMethod: 'none',
              credentialSource: 'none',
              baseUrl: 'http://127.0.0.1:11434/v1',
              enabled: true,
              kind: 'opencode-local',
              auth: off,
            },
          ],
        }
      : providerLaunchChoices(list(provider, { ok: false, reason: 'no-profile' }), unknown)
  read.mockImplementation(async ({ provider }) => answer(provider))
  for (const provider of providers) gates.get(provider)!.resolve(answer(provider))
  await Promise.all(reads)
  await settle()
  const said = view.all('provider-readiness-failure').map((row) => row.textContent?.trim())
  expect(said[providers.indexOf('opencode')]).toBe(reason)
  expect(view.all('server-check')).toHaveLength(1)
})
