import { afterEach, expect, it, vi } from 'vitest'
import { settleTicks } from '../helpers/test-timing'
import { nextTick, reactive } from 'vue'
import { providerDescriptor, type ProviderConnection } from '@brobot2/shared'
import type { ConnectionView } from '../../src/shared/connection-views'
import { connectionKindFixtures } from '../../look/fixtures/connection-reads'
import type { ClientApi } from '../../src/shared/client-api'
import type { ApiKeyStatus, Provider, ProviderVersion } from '../../src/shared/runtime-ipc'
import { desktopClient } from '../lib/desktop-client'
import { forgetProfileSignIns } from '../../src/renderer/src/composables/useProfileSignIn'
import ProvidersScreen from '../../src/renderer/src/components/ProvidersScreen.vue'
import ProviderConnections from '../../src/renderer/src/components/ProviderConnections.vue'
import ProviderSetupAtLaunch from '../../src/renderer/src/components/ProviderSetupAtLaunch.vue'
import { unmountAll } from './harness'
import { mountProviderReadSurface as surface } from './provider-read-surface'

const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 6, timerMs: 0, tickFirst: true })
const emptyKey = (provider: Provider): ApiKeyStatus => ({
  provider,
  set: false,
  setAt: null,
  inUse: false,
})
const version = (missing: boolean): ProviderVersion => ({
  ...(missing ? { version: null, reason: 'Fern is not installed.' } : { version: '8.0' }),
  program: {
    standing: missing ? 'missing' : 'tested',
    from: missing ? null : 'native-installer',
    path: missing ? null : '/fictional/fern',
    version: missing ? null : '8.0',
    tested: null,
    said: 'Fern supplied installation observation.',
    help: null,
    update: null,
    others: [],
    updatedFrom: null,
  },
})
function fixture() {
  const descriptor = { ...providerDescriptor('claude'), displayName: 'Fern' }
  const forbidden = vi.fn(() => {
    throw new Error('An assigned read reached the window')
  })
  Reflect.set(window, 'api', {
    runtime: {
      providerVersions: forbidden,
      providerResources: forbidden,
      providerConnections: forbidden,
      apiKeyStatus: forbidden,
      providerUsage: async () => ({ claude: [], codex: [], opencode: [] }),
      onProvidersChanged: () => () => {},
      providerSetup: async () => ({
        claude: {
          tool: 'Fern',
          install: null,
          signInCommand: 'fern',
          platform: 'macOS',
          shell: 'Terminal',
        },
        codex: null,
        opencode: null,
      }),
      checkProviderAuth: async ({ provider }: { provider: Provider }) =>
        provider === 'claude'
          ? { state: 'usable', login: 'account', expiresAt: null }
          : { state: 'absent', reason: 'No supplied login.' },
    },
  })
  const off = vi.fn()
  const usageOff = vi.fn()
  const api = {
    ...desktopClient(
      (): never => {
        throw new Error('Unexpected transport read')
      },
      () => undefined,
    ),
    providerCatalogue: async () => [descriptor],
    providerSetup: async () => ({
      claude: {
        tool: 'Fern',
        install: { command: 'fern install', docs: 'https://example.invalid/install' },
        signInCommand: 'fern',
        platform: 'macOS' as const,
        shell: 'Terminal' as const,
      },
      codex: null,
      opencode: null,
    }),
    providerUsage: async () => ({ claude: [], codex: [], opencode: [] }),
    providerVersions: vi.fn(async () => ({
      claude: version(false),
      codex: version(false),
      opencode: version(false),
    })),
    providerResources: vi.fn(async () => ({
      claude: {
        running: 7,
        at: 1,
        rssBytes: null,
        cpuPercent: null,
        reason: 'No process measurements supplied.',
      },
      codex: {
        running: 0,
        at: 1,
        rssBytes: null,
        cpuPercent: null,
        reason: 'No process measurements supplied.',
      },
      opencode: { running: 0, at: 1, rssBytes: null, cpuPercent: null, reason: 'Not measured.' },
    })),
    providerConnections: vi.fn<ClientApi['providerConnections']>(async () => []),
    connectionKinds: async (provider: Provider) => connectionKindFixtures(provider),
    connectionViews: vi.fn<ClientApi['connectionViews']>(async () => []),
    apiKeyStatus: vi.fn<ClientApi['apiKeyStatus']>(async ({ provider }) => emptyKey(provider)),
    checkProviderAuth: vi.fn<ClientApi['checkProviderAuth']>(async ({ provider }) =>
      provider === 'claude'
        ? { state: 'usable', login: 'account', expiresAt: null }
        : { state: 'absent', reason: 'No supplied login.' },
    ),
    onProvidersChanged: vi
      .fn<ClientApi['onProvidersChanged']>(() => off)
      .mockReturnValueOnce(usageOff),
  } satisfies ClientApi
  return { api, forbidden, off, usageOff, descriptor }
}

afterEach(() => {
  unmountAll()
  forgetProfileSignIns()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})

it('uses injected versions and resources on arrival and focus, then stops after leaving', async () => {
  const out = fixture()
  let focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  const m = surface(ProvidersScreen, out.api, {
    capabilities: null,
    warnings: null,
    clock: Date.now(),
  })
  await settle()
  expect(m.q('provider-band-facts').textContent).toContain('8.0')
  expect(m.q('provider-band-facts').textContent).toContain('7 agents')
  m.q('provider-details').click()
  await settle()
  expect(m.q('provider-details-sheet').textContent).toContain(
    'Fern supplied installation observation.',
  )
  expect(m.q('provider-details-sheet').textContent).toContain(
    '7 agents running. No process measurements supplied.',
  )
  expect(out.api.providerVersions).toHaveBeenCalledTimes(1)
  expect(out.api.providerResources).toHaveBeenCalledTimes(1)
  focused = false
  window.dispatchEvent(new Event('blur'))
  focused = true
  window.dispatchEvent(new Event('focus'))
  await settle()
  expect(out.api.providerVersions).toHaveBeenCalledTimes(2)
  expect(out.api.providerResources).toHaveBeenCalledTimes(2)
  m.unmount()
  window.dispatchEvent(new Event('focus'))
  await settle()
  expect(out.api.providerResources).toHaveBeenCalledTimes(2)
  // The screen's listener, and the card's connections and their records.
  expect(out.off).toHaveBeenCalledTimes(3)
  expect(out.usageOff).toHaveBeenCalledTimes(1)
  expect(out.forbidden).not.toHaveBeenCalled()
})

it('says the program is installed when a person comes back to the window after installing it', async () => {
  // Card 1548: installed in a terminal while Providers stayed open, it is seen on return.
  const out = fixture()
  let installed = false
  out.api.providerVersions.mockImplementation(async () => ({
    claude: version(!installed),
    codex: version(false),
    opencode: version(false),
  }))
  let focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  const m = surface(ProvidersScreen, out.api, {
    capabilities: null,
    warnings: null,
    clock: Date.now(),
  })
  await settle()
  expect(m.q('install-missing').textContent).toContain('Fern isn’t installed.')
  focused = false
  window.dispatchEvent(new Event('blur'))
  installed = true
  focused = true
  window.dispatchEvent(new Event('focus'))
  await settle()
  expect(m.all('install-missing')).toHaveLength(0)
  expect(m.q('provider-band-facts').textContent).toContain('8.0')
})

it('opens the details of a provider that runs only on a server', async () => {
  const out = fixture()
  out.api.providerVersions.mockImplementation(async () => ({
    claude: version(true),
    codex: version(false),
    opencode: version(false),
  }))
  const onServer = (id: string, enabled: boolean): ProviderConnection => ({
    id,
    provider: 'claude',
    name: id,
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled,
    sshHost: 'build-box',
  })
  out.api.providerConnections.mockImplementation(async () => [
    onServer('Build box', true),
    onServer('Removed box', false),
  ])
  const m = surface(ProvidersScreen, out.api, {
    capabilities: null,
    warnings: null,
    clock: Date.now(),
  })
  await settle()
  m.q('provider-details').click()
  await settle()
  expect(m.all('kept-rules-place')).toHaveLength(2)
  expect(m.q('provider-details-sheet').textContent).toContain('Build box')
})

function connectionProps() {
  return reactive({
    provider: 'claude' as Provider,
    name: 'Fern',
    keyAuth: null,
    signInAuth: { state: 'usable', login: 'account', expiresAt: null },
    keyStatus: emptyKey('claude'),
    loginMoved: 0,
    modelsKnown: false,
  })
}

const rows = (provider: Provider, name: string): ConnectionView[] => [
  {
    id: provider,
    provider,
    kind: `${provider}-subscription`,
    name,
    status: { state: 'unknown', reason: 'Not asked.' },
  },
]
it('keeps injected connection reads scoped to the current provider and ignores late and unmounted replies', async () => {
  const out = fixture()
  let finish!: (value: readonly ConnectionView[]) => void
  out.api.connectionViews.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const props = connectionProps()
  const m = surface(ProviderConnections, out.api, props)
  expect(m.q('provider-connections').querySelector('[data-cy="loading-cards"]')).not.toBeNull()
  props.loginMoved++
  await nextTick()
  expect(out.api.connectionViews).toHaveBeenCalledTimes(1)
  out.api.connectionViews.mockResolvedValueOnce(rows('codex', 'Supplied second account'))
  props.provider = 'codex'
  props.name = 'Cedar'
  await settle()
  expect(m.q('provider-connections').textContent).toContain('Supplied second account')
  finish(rows('claude', 'Obsolete first account'))
  await settle()
  expect(m.q('provider-connections').textContent).not.toContain('Obsolete first account')
  expect(out.api.connectionViews).toHaveBeenCalledTimes(2)
  out.api.connectionViews.mockRejectedValueOnce(new Error('Supplied metadata refusal'))
  props.loginMoved++
  await settle()
  expect(m.q('provider-connections').textContent).toContain('Connections could not be read.')
  out.api.connectionViews.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  props.loginMoved++
  await settle()
  m.unmount()
  finish(rows('codex', 'After leaving'))
  await settle()
  expect(m.host.isConnected).toBe(false)
  expect(out.api.connectionViews).toHaveBeenCalledTimes(4)
  expect(out.forbidden).not.toHaveBeenCalled()
})

it.each([false, true])(
  'launch readiness uses injected version and saved-key facts (unreadable: %s)',
  async (unreadable) => {
    const out = fixture()
    if (unreadable)
      out.api.apiKeyStatus.mockImplementation(async ({ provider }) =>
        provider === 'claude'
          ? {
              ...emptyKey(provider),
              set: true,
              readState: 'unreadable',
              unreadableReason: 'Fern supplied unreadable key.',
            }
          : emptyKey(provider),
      )
    const open = vi.fn()
    surface(ProviderSetupAtLaunch, out.api, { onOpenProviders: open })
    await settle()
    expect(open).toHaveBeenCalledTimes(unreadable ? 1 : 0)
    expect(out.api.providerVersions).toHaveBeenCalledExactlyOnceWith()
    expect(out.api.apiKeyStatus).toHaveBeenCalledTimes(3)
    expect(out.api.apiKeyStatus).toHaveBeenCalledWith({ provider: 'claude' })
    expect(out.api.apiKeyStatus).toHaveBeenCalledWith({ provider: 'codex' })
    expect(out.api.apiKeyStatus).toHaveBeenCalledWith({ provider: 'opencode' })
    expect(out.forbidden).not.toHaveBeenCalled()
  },
)

it('coalesces fifty same-scope connection notices into the current read and one follow-up', async () => {
  const out = fixture()
  let finishCurrent!: (value: readonly ConnectionView[]) => void
  let finishTrailing!: (value: readonly ConnectionView[]) => void
  out.api.connectionViews
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCurrent = resolve
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishTrailing = resolve
        }),
    )
  const props = connectionProps()
  const m = surface(ProviderConnections, out.api, props)
  for (let notice = 0; notice < 50; notice++) {
    props.loginMoved++
    await nextTick()
  }
  expect(out.api.connectionViews).toHaveBeenCalledTimes(1)
  finishCurrent(rows('claude', 'Known supplied account'))
  await settle()
  expect(out.api.connectionViews).toHaveBeenCalledTimes(2)
  expect(m.q('provider-connections').textContent).toContain('Known supplied account')
  finishTrailing(rows('claude', 'Latest supplied account'))
  await settle()
  expect(m.q('provider-connections').textContent).toContain('Latest supplied account')
  expect(out.api.connectionViews).toHaveBeenCalledTimes(2)
  expect(out.forbidden).not.toHaveBeenCalled()
})
