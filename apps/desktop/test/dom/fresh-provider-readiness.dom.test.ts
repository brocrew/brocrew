import { SUPPORTED_PROVIDERS } from '@brobot2/shared'
import { listingOf } from '../lib/listing-of'
import { readingOf } from './forest-fixture'
import { connectionViewFixtures } from '../../look/fixtures/connection-reads'
import { offered } from './provider-launch.fixture'
import { settleTicks } from '../helpers/test-timing'
import type { ForestScope } from '../../src/shared/the-whole-forest'
import { launchFacts, resolveProviderLaunch } from '../lib/provider-launch-fixture'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, watch } from 'vue'
import RuntimeScreen from '../../src/renderer/src/components/RuntimeScreen.vue'
import { createSessionStore, type SessionStore } from '../../src/renderer/src/lib/session-store'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'

import {
  forgetProfileSignIns,
  useProfileSignIn,
} from '../../src/renderer/src/composables/useProfileSignIn'
import { useModelLists } from '../../src/renderer/src/composables/useModelLists'
import { forgetClientModelLists } from '../../src/renderer/src/client-provider/model-lists'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import { providerConnectionFixtures, providersBridge } from '../../look/fixtures/providers'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import type {
  AgentIdentities,
  AuthState,
  CreatedSession,
  CreateSessionInput,
  Provider,
  RefusedLaunch,
  RuntimeBridge,
  ResumableSessionInfo,
} from '../../src/shared/runtime-ipc'
import type { ProviderSetupBridge, ProviderSetupState } from '../../src/shared/provider-setup'
import { mount, unmountAll, META } from './harness'

let sessions: SessionStore
let agents: ReturnType<typeof createAgentStore>
let lists: ReturnType<typeof useModelLists>
vi.mock('../../src/renderer/src/composables/useSessionStore', () => ({
  useSessionStore: () => sessions,
}))
vi.mock('../../src/renderer/src/composables/useAgentStore', () => ({ useAgentStore: () => agents }))

const ABSENT: AuthState = { state: 'absent', why: 'no-login', reason: 'No fictional sign-in.' }
const READY: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const walk = () => ({
  rows: [],
  walk: 'every-conversation-that-routed' as const,
  ledgers: 0,
  rowsUnread: 0,
})
const identities: AgentIdentities = {
  identities: [],
  use: [],
  foldersWithoutARow: [],
  defaultApprovalMode: 'ask',
  defaultApprovalModeChosen: true,
  externalMcpServers: [],
}
const settle = (): Promise<void> => settleTicks(nextTick, { rounds: 5, timerMs: 0 })
function catalogue(provider: Provider, ready: boolean): ModelList {
  return {
    provider,
    standIn: null,
    lastPicked: null,
    notAsked: ready ? null : { ok: false, reason: 'refused', detail: 'Not signed in.' },
    models: ready
      ? [
          {
            id: 'harbor-default',
            label: 'Harbor',
            isDefault: true,
            addedBy: 'the-provider',
            efforts: [],
          },
        ]
      : [],
    startsOn: ready
      ? { model: 'harbor-default', effort: null, from: 'the-providers-default' }
      : null,
  }
}
function fixture(
  claudeReady = false,
  holdFirstUsage = false,
  withRunningConnection = false,
  configure?: (runtime: RuntimeBridge) => void,
) {
  providersBridge()
  let signedIn = claudeReady
  const listeners = new Set<Parameters<RuntimeBridge['onProvidersChanged']>[0]>()
  const setupListeners = new Set<Parameters<ProviderSetupBridge['onState']>[0]>()
  let setup: ProviderSetupState = {
    provider: 'claude',
    supported: { install: true, signIn: true },
    available: true,
    phase: 'idle',
    progress: '',
    authUrl: null,
    error: null,
    details: null,
    exitCode: null,
  }
  const publish = (patch: Partial<ProviderSetupState>) => {
    setup = { ...setup, ...patch }
    for (const one of setupListeners) one(setup)
  }
  const providerSetup: ProviderSetupBridge = {
    state: async () => setup,
    onState: (one) => {
      setupListeners.add(one)
      return () => {
        setupListeners.delete(one)
      }
    },
    install: vi.fn<ProviderSetupBridge['install']>(async () => ({ ok: true })),
    signIn: vi.fn<ProviderSetupBridge['signIn']>(async () => {
      publish({ phase: 'signing-in', progress: 'Finish signing in in your browser.' })
      return { ok: true }
    }),
    cancel: vi.fn<ProviderSetupBridge['cancel']>(async () => {
      publish({ phase: 'cancelled', progress: 'Setup cancelled.' })
      return { ok: true }
    }),
  }
  const versions = window.api.runtime.providerVersions
  const readSetup = window.api.runtime.providerSetup
  const checkAuth = vi.fn<RuntimeBridge['checkProviderAuth']>(async ({ provider }) =>
    provider === 'claude' && signedIn ? READY : ABSENT,
  )
  const create = vi.fn<(input: CreateSessionInput) => void>()
  function createSession<Asked extends true | undefined = undefined>(
    input: CreateSessionInput & { readonly answerARefusal?: Asked },
  ): Promise<Asked extends true ? CreatedSession | RefusedLaunch : CreatedSession>
  async function createSession(input: CreateSessionInput): Promise<CreatedSession> {
    create(input)
    return {
      ...META,
      sessionId: 'fictional-claude',
      provider: input.provider,
      profileId: 'default',
    }
  }
  const send = vi.fn<RuntimeBridge['send']>(async () => {})
  let usageReads = 0
  let releaseUsage: (() => void) | undefined
  const usage = vi.fn<RuntimeBridge['providerUsage']>(async () => {
    const authenticated = signedIn
    if (++usageReads === 1 && holdFirstUsage)
      await new Promise<void>((resolve) => {
        releaseUsage = resolve
      })
    return {
      claude: authenticated
        ? [
            {
              connectionId: 'claude:sign-in',
              window: 'five_hour',
              period: {
                word: '5-hour',
                durationMs: 5 * 3_600_000,
                bucket: false,
                bucketName: null,
              },
              usedPercent: 28,
              resetsAt: null,
              at: Date.now(),
            },
          ]
        : [],
      codex: [],
      opencode: [],
    }
  })
  const running: ResumableSessionInfo[] = withRunningConnection
    ? [
        {
          ...META,
          connectionId: 'claude:sign-in',
          status: 'idle',
          ref: {
            provider: 'claude',
            sessionId: 'fictional-usage-thread',
            cwd: '/fictional/harbor',
            rotation: 0,
          },
          running: 'unwatched',
          state: { is: 'idle' },
          named: null,
          model: null,
          reasoningEffort: null,
          planMode: null,
          adoptedAt: null,
          hasTranscript: true,
          lastEnding: null,
          child: null,
          updatedAt: 1_800_000_000_000,
          resumeRefusal: null,
        },
      ]
    : []
  window.api = {
    ...window.api,
    providerSetup,
    getAppInfo: async () => ({
      name: 'Fictional BroCrew',
      windowTitle: 'Fictional BroCrew',
      version: '0.0.0',
      step: 'test',
      workspace: { name: 'Harbor', path: '/fictional/harbor', isDefault: false },
      build: { id: 'test', commit: '', dirty: false, branches: null },
      db: { migrationsApplied: 0, providerSessionCount: 0 },
    }),
    onNavigate: () => () => {},
    runtime: {
      ...window.api.runtime,
      checkProviderAuth: checkAuth,
      onEvent: () => () => {},
      onLiveness: () => () => {},
      onChanged: () => () => {},
      onStates: () => () => {},
      onLimitsDisplayChanged: () => () => {},
      onProvidersChanged: (one) => {
        listeners.add(one)
        return () => {
          listeners.delete(one)
        }
      },
      attachOpen: async () => [],
      listResumable: async () => running,
      listUnresumable: async () => [],
      listConversations: listingOf(
        async () => running,
        async () => [],
      ),
      agentIdentities: async () => identities,
      profiles: async () => [DEFAULT_PROFILE_ID],
      capabilities: async () => CAPABILITY_FIXTURE,
      providerVersions: versions,
      providerSetup: async () => ({ ...(await readSetup()), opencode: null }),
      modelList: async ({ provider }) => catalogue(provider, provider === 'claude' && signedIn),
      providerLaunchChoices: async (input) => ({
        ...launchFacts(await window.api.runtime.modelList(input), await checkAuth(input)),
        defaultConnectionId: input.connectionId ?? `${input.provider}:sign-in`,
      }),
      resolveProviderLaunch: async (input) => resolveProviderLaunch(input, null),
      providerUsage: usage,
      decisionsForAPerson: async () => walk(),
      readLimitsDisplay: async () => ({ is: 'unavailable', databaseEpoch: 1, signInEpoch: 1 }),
      readWorkspace: async () => ({
        readAt: 1,
        needsYou: { counted: 'in-full', count: 0 },
        waitingByConversation: {},
      }),
      whatEachConversationIsWaitingOn: async () => ({
        readAt: 1,
        conversations: [],
        rowsUnread: 0,
      }),
      whatIsBeingDone: async () => ({ readAt: 1, conversations: [] }),
      forestReading: async (scope: ForestScope) => readingOf([], scope),
      forestNodes: async () => ({ nodes: readingOf([]).nodes, gone: [], readAt: 1 }),
      createSession,
      send,
    },
  }
  configure?.(window.api.runtime)
  sessions = createSessionStore(window.api.runtime)
  agents = createAgentStore(window.api.runtime)
  lists = useModelLists(desktopProviderApi)
  const screen = mount(RuntimeScreen, {}, { width: 1440, height: 1200 })
  return {
    screen,
    create,
    send,
    providerSetup,
    checkAuth,
    usage,
    listeners,
    releaseUsage: () => releaseUsage?.(),
    fail() {
      publish({ phase: 'failed', progress: '', error: 'login-failed' })
    },
    /** A usable connection was added: the app says only that its connections moved. */
    addConnection() {
      signedIn = true
      for (const one of listeners) one({ what: 'connections', provider: 'claude' })
    },
    complete(authenticated = true) {
      signedIn = authenticated
      for (const one of listeners) one({ what: 'login', provider: 'claude' })
      publish({ phase: 'signed-in', progress: 'Claude Code signed in.', error: null })
    },
  }
}
afterEach(() => {
  unmountAll()
  sessions?.dispose()
  forgetProfileSignIns()
  forgetClientModelLists()
  useOverlays().close()
  localStorage.clear()
})

it('offers the composer once an added connection makes a provider ready', async () => {
  const { screen, addConnection } = fixture()
  await settle()
  screen.q('new-conversation').click()
  await settle()
  expect(screen.all('prompt-input')).toHaveLength(0)

  addConnection()
  await settle()
  await settle()

  expect(screen.all('prompt-input')).toHaveLength(1)
})

it('starts on Claude and sends when only Claude is ready on a fresh profile', async () => {
  const { screen, create, send } = fixture(true)
  await settle()
  screen.q('new-conversation').click()
  await settle()
  screen.q('model-picker-face').click()
  await settle()
  screen.q('model-picker-row').querySelector('input')!.click()
  await settle()
  screen.q('model-picker-take').click()
  await settle()
  const composer =
    screen.host.querySelector<HTMLTextAreaElement>('textarea[data-cy="prompt-input"]') ??
    screen.host.querySelector<HTMLTextAreaElement>('textarea')!
  composer.value = 'Review the fictional Harbor plan.'
  composer.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  screen.q('send-prompt').click()
  await settle()
  expect(create).toHaveBeenCalledOnce()
  expect(create.mock.calls[0]?.[0].provider).toBe('claude')
  expect(send).toHaveBeenCalledOnce()
})
it('shows one clear provider setup action and no unavailable current provider when none is ready', async () => {
  const { screen } = fixture(false, false, false, (runtime) => {
    const read = runtime.providerLaunchChoices
    runtime.providerLaunchChoices = async (input) => {
      const connections = offered(
        providerConnectionFixtures().filter((row) => row.provider === input.provider),
      ).map((row) => ({ ...row, auth: ABSENT }))
      return {
        ...(await read(input)),
        defaultConnectionId: connections.find((row) => row.authMethod === 'sign-in')?.id,
        connections,
      }
    }
  })
  await settle()
  screen.q('new-conversation').click()
  await settle()
  const action = screen.q('new-provider-setup')
  expect(action.textContent?.trim()).toBe('Set up a provider')
  expect(screen.all('provider-readiness-failure').map((row) => row.textContent?.trim())).toEqual([
    "Claude isn't signed in.",
    "Codex isn't signed in.",
    expect.stringContaining('OpenCode'),
  ])
  expect(screen.all('provider-chip')).toHaveLength(0)
  expect(screen.all('model-picker-face')).toHaveLength(0)
  expect(screen.all('send-prompt')).toHaveLength(0)
  action.click()
  await settle()
  expect(screen.all('provider-inline-setup')).toHaveLength(0)
  expect(screen.all('provider-card')).toHaveLength(SUPPORTED_PROVIDERS.length)
})
/** A front door whose agent default is the Claude key. */
function startOnTheClaudeKey(runtime: Parameters<NonNullable<Parameters<typeof fixture>[3]>>[0]) {
  runtime.resolveProviderLaunch = async (input) =>
    resolveProviderLaunch(
      input.askedProvider === null
        ? { ...input, askedProvider: 'claude', askedConnectionId: 'claude:api-key' }
        : input,
      null,
    )
}

it('keeps the picker accessible when an inherited key is unavailable and another provider is ready', async () => {
  const { screen, create } = fixture(false, false, false, (runtime) => {
    runtime.checkProviderAuth = async ({ provider }) => (provider === 'codex' ? READY : ABSENT)
    runtime.providerLaunchChoices = async ({ provider }) => ({
      ...launchFacts(
        catalogue(provider, provider === 'codex'),
        provider === 'codex' ? READY : ABSENT,
      ),
      defaultConnectionId: provider === 'claude' ? 'claude:api-key' : 'codex:sign-in',
      connections: offered(
        providerConnectionFixtures().filter((row) => row.provider === provider),
      ).map((row) => ({ ...row, auth: provider === 'codex' ? READY : ABSENT })),
    })
    startOnTheClaudeKey(runtime)
  })
  await settle()
  screen.q('new-conversation').click()
  await settle()
  const composer = screen.q('prompt-input') as HTMLTextAreaElement
  composer.value = 'Keep the fictional Harbor draft.'
  composer.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  expect((screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(true)
  expect(screen.all('new-provider-setup')).toHaveLength(0)
  screen.q('model-picker-face').click()
  await settle()
  expect((screen.q('model-picker-choose-codex') as HTMLInputElement).disabled).toBe(false)
  expect(create).not.toHaveBeenCalled()
})

it.each(['claude:api-key', 'claude:fictional-removed'])(
  'offers the picker when the default %s has nothing and the same provider has its sign-in',
  async (gone) => {
    const NO_KEY = { state: 'absent', reason: 'Save an API key.' } as const
    const { screen, create } = fixture(false, false, false, (runtime) => {
      // With the key gone, an unnamed check asks the sign-in while the agent's default stays the key.
      const standing = (provider: string, connectionId?: string) =>
        provider !== 'claude' ? ABSENT : connectionId === gone ? NO_KEY : READY
      runtime.checkProviderAuth = async ({ provider, connectionId }) =>
        standing(provider, connectionId)
      runtime.providerLaunchChoices = async ({ provider, connectionId }) => ({
        ...launchFacts(
          catalogue(provider, provider === 'claude'),
          standing(provider, connectionId),
        ),
        defaultConnectionId: provider === 'claude' ? gone : 'codex:sign-in',
        connections:
          provider === 'claude'
            ? offered(
                // A removed connection is listed beside the ones still there.
                providerConnectionFixtures()
                  .filter((row) => row.provider === provider)
                  .flatMap((row) =>
                    row.id === 'claude:api-key' && gone !== row.id ? [{ ...row, id: gone }] : [row],
                  ),
              ).map((row) => ({ ...row, auth: standing(provider, row.id) }))
            : [],
      })
      runtime.resolveProviderLaunch = async (input) =>
        resolveProviderLaunch(
          input.askedProvider === null
            ? { ...input, askedProvider: 'claude', askedConnectionId: gone }
            : input,
          null,
        )
    })
    await settle()
    screen.q('new-conversation').click()
    await settle()
    expect(screen.all('new-provider-setup')).toHaveLength(0)
    const composer = screen.q('prompt-input') as HTMLTextAreaElement
    composer.value = 'Keep the fictional Harbor draft.'
    composer.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    // Nothing moves to the sign-in by itself: the removed key stays chosen and blocks the send.
    expect((screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.host.textContent).toContain('Save an API key.')
    expect(screen.all('model-picker-face')).toHaveLength(1)
    expect(create).not.toHaveBeenCalled()
  },
)
it('keeps an explicit ready route when the default is signed out and uses its current name', async () => {
  const selected = 'claude:api-key'
  let connections = providerConnectionFixtures()
  const read = vi.fn<RuntimeBridge['providerLaunchChoices']>(async ({ provider, connectionId }) => {
    const ready = provider === 'codex' || connectionId === selected
    return {
      ...launchFacts(catalogue(provider, ready), ready ? READY : ABSENT),
      defaultConnectionId: connectionId ?? `${provider}:sign-in`,
      connections: offered(connections.filter((row) => row.provider === provider)),
    }
  })
  const { screen, create, send, listeners } = fixture(false, false, false, (runtime) => {
    runtime.providerLaunchChoices = read
    runtime.providerConnections = async () => connections
  })
  await settle()
  screen.q('new-conversation').click()
  await settle()
  expect(screen.q('provider-chip').textContent).toContain('Codex · Ready')
  screen.q('model-picker-face').click()
  await settle()
  screen.q('model-picker-choose-claude').click()
  await settle()
  const route = screen
    .all('model-picker-connection')
    .find((row) => row.dataset.connection === selected)!
  expect(route.textContent).toContain('API key')
  const calls = read.mock.calls.length
  connections = connections.map((row) =>
    row.id === selected ? { ...row, name: 'Harbor key' } : row,
  )
  for (const listener of listeners)
    listener({ what: 'connections', provider: 'claude', metadataOnly: true })
  await settle()
  expect(route.textContent).toContain('Harbor key')
  expect(read).toHaveBeenCalledTimes(calls)
  route.querySelector('input')!.click()
  await settle()
  screen.q('model-picker-row').querySelector('input')!.click()
  await settle()
  screen.q('model-picker-take').click()
  await settle()
  expect(screen.q('model-picker-face').textContent).toContain('Harbor key')
  expect(screen.q('provider-chip').textContent).toContain('Claude · Ready')
  const composer = screen.host.querySelector<HTMLTextAreaElement>('textarea')!
  composer.value = 'Review the fictional Harbor plan.'
  composer.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  screen.q('send-prompt').click()
  await settle()
  expect(create).toHaveBeenCalledOnce()
  expect(create.mock.calls[0]?.[0]).toMatchObject({ provider: 'claude', connectionId: selected })
  expect(send).toHaveBeenCalledOnce()
})

it('reopens a Codex picker with cached rows after both catalogue reads fail', async () => {
  const selected = 'codex:api-key'
  let fail = false
  const read = vi.fn<RuntimeBridge['providerLaunchChoices']>(async ({ provider, connectionId }) => {
    if (fail && provider === 'codex') throw new Error('Fictional Codex catalogue unavailable.')
    return {
      ...launchFacts(catalogue(provider, true), READY),
      defaultConnectionId: connectionId ?? `${provider}:sign-in`,
      connections: offered(providerConnectionFixtures().filter((row) => row.provider === provider)),
    }
  })
  const resolve = vi.fn<RuntimeBridge['resolveProviderLaunch']>(async (input) => {
    const provider = input.askedProvider ?? 'claude'
    if (
      input.askedConnectionId !== undefined &&
      !input.askedConnectionId.startsWith(`${provider}:`)
    )
      throw new Error('The selected connection is unavailable')
    return resolveProviderLaunch(input, 'claude')
  })
  const { screen, create, listeners } = fixture(true, false, false, (runtime) => {
    runtime.providerLaunchChoices = read
    runtime.resolveProviderLaunch = resolve
  })
  await settle()
  screen.q('new-conversation').click()
  await settle()
  screen.q('model-picker-face').click()
  await settle()
  screen.q('model-picker-choose-codex').click()
  await settle()
  screen
    .all('model-picker-connection')
    .find((row) => row.dataset.connection === selected)!
    .querySelector('input')!
    .click()
  await settle()
  screen.q('model-picker-row').querySelector('input')!.click()
  await settle()
  screen.q('model-picker-take').click()
  await settle()
  const composer = screen.q('prompt-input') as HTMLTextAreaElement
  composer.value = 'Keep the fictional Harbor draft.'
  composer.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  expect((screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)

  fail = true
  read.mockClear()
  resolve.mockClear()
  for (const listener of listeners) listener({ what: 'key', provider: 'codex' })
  await settle()
  expect(read).toHaveBeenCalledWith({ provider: 'codex', profileId: DEFAULT_PROFILE_ID })
  expect(read).toHaveBeenCalledWith({ provider: 'codex', connectionId: selected })
  expect((screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(true)
  expect(screen.host.textContent).toContain('Fictional Codex catalogue unavailable.')
  screen.q('model-picker-face').click()
  await settle()
  expect(resolve).toHaveBeenLastCalledWith(
    expect.objectContaining({
      askedProvider: 'codex',
      askedConnectionId: selected,
    }),
  )
  expect(read).not.toHaveBeenCalledWith({ provider: 'claude', connectionId: selected })
  expect(screen.q('model-picker-provider').dataset.provider).toBe('codex')
  expect(screen.q('model-picker-row').textContent).toContain('Harbor')
  expect(
    screen.all('model-picker-connection').some((row) => row.dataset.connection === selected),
  ).toBe(true)
  expect(create).not.toHaveBeenCalled()

  fail = false
  read.mockClear()
  screen.q('model-picker-retry').click()
  await settle()
  expect(read).toHaveBeenCalledExactlyOnceWith({ provider: 'codex', connectionId: selected })
  screen.q('model-picker-cancel').click()
  await settle()
  const send = screen.q('send-prompt') as HTMLButtonElement
  expect(send.disabled).toBe(false)
  send.click()
  await settle()
  expect(create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      provider: 'codex',
      connectionId: selected,
    }),
  )
})

it('refreshes Claude across the real window after native browser sign-in completes without remount', async () => {
  const { screen, providerSetup, complete, usage } = fixture()
  await settle()
  providersCard(screen.host, 'claude')
    .querySelector<HTMLButtonElement>('[data-cy="connection-add-sign-in"]')!
    .click()
  await settle()
  screen.q('setup-sign-in').click()
  await settle()
  expect(providerSetup.signIn).toHaveBeenCalledExactlyOnceWith('claude')
  complete()
  await settle()
  expect(standingIn(providersCard(screen.host, 'claude'))).toBe('Ready')
  screen.q('new-conversation').click()
  await settle()
  expect(screen.q('provider-chip').textContent).toContain('Claude · Ready')
  screen.q('model-picker-face').click()
  await settle()
  expect(screen.q('model-picker-choose-claude').closest('label')?.textContent?.trim()).toBe(
    'Claude',
  )
  expect((screen.q('model-picker-choose-claude') as HTMLInputElement).disabled).toBe(false)
  expect(screen.q('app-usage-memory').textContent?.trim()).toBe('0 MB')
  expect(screen.q('app-usage').title).toContain('0 working of 0 agents open')
  expect(screen.host.querySelectorAll('[data-cy^="usage-pill-"]')).toHaveLength(0)
  expect(screen.q('app-usage').title).not.toContain('28%')
  expect(usage.mock.calls.length).toBeGreaterThan(1)
})

it('does not treat an open browser, failure or cancellation as a ready provider', async () => {
  const { screen, providerSetup, fail } = fixture()
  await settle()
  await providerSetup.signIn('claude')
  screen.q('new-conversation').click()
  await settle()
  expect(screen.q('new-provider-setup').textContent).toContain('Set up a provider')
  expect(screen.all('provider-chip')).toHaveLength(0)
  fail()
  await settle()
  expect(screen.q('new-provider-setup').textContent).toContain('Set up a provider')
  await providerSetup.cancel('claude')
  await settle()
  expect(screen.q('app-usage-memory').textContent?.trim()).toBe('0 MB')
  expect(screen.q('app-usage').title).toContain('0 working of 0 agents open')
  expect(screen.host.querySelectorAll('[data-cy^="usage-pill-"]')).toHaveLength(0)
  expect(screen.all('send-prompt')).toHaveLength(0)
})

it('rechecks the real auth answer rather than trusting a signed-in setup phase', async () => {
  const { screen, complete } = fixture()
  await settle()
  complete(false)
  screen.q('new-conversation').click()
  await settle()
  expect(screen.q('new-provider-setup').textContent).toContain('Set up a provider')
  expect(screen.q('app-usage-memory').textContent?.trim()).toBe('0 MB')
  expect(screen.q('app-usage').title).toContain('0 working of 0 agents open')
  expect(screen.host.querySelectorAll('[data-cy^="usage-pill-"]')).toHaveLength(0)
  expect(screen.all('provider-chip')).toHaveLength(0)
})

it('releases provider notices with the window so late completion cannot refresh a closed screen', async () => {
  const { complete, checkAuth, listeners } = fixture()
  await settle()
  expect(listeners.size).toBeGreaterThan(0)
  unmountAll()
  expect(listeners.size).toBe(0)
  const checked = checkAuth.mock.calls.length
  complete()
  await settle()
  expect(checkAuth.mock.calls).toHaveLength(checked)
})

it('drains the pending signed-out usage read before publishing the post-login answer', async () => {
  const { screen, complete, releaseUsage, usage } = fixture(false, true, true)
  await settle()
  expect(usage).toHaveBeenCalledTimes(1)
  complete()
  await settle()
  expect(usage).toHaveBeenCalledTimes(1)
  expect(screen.q('app-usage').title).toContain('usage: unknown')
  releaseUsage()
  await settle()
  expect(usage).toHaveBeenCalledTimes(2)
  expect(screen.q('app-usage').title).toContain('5-hour usage: 28% used')
})

it('immediately disowns an old account model reply when another login notice joins its refresh', async () => {
  const { listeners } = fixture(true)
  await settle()
  expect(lists.choices('claude', DEFAULT_PROFILE_ID)?.ready).toBe(true)
  const known = lists.choices('claude', DEFAULT_PROFILE_ID)!.list
  const routes = [undefined, 'claude:sign-in'] as const
  const replies = new Map<string | undefined, ((answer: ModelList) => void)[]>(
    routes.map((connectionId) => [connectionId, []]),
  )
  window.api.runtime.modelList = vi.fn<RuntimeBridge['modelList']>(({ connectionId }) => {
    const route = replies.get(connectionId)
    expect(route).toBeDefined()
    return new Promise((resolve) => route!.push(resolve))
  })
  const readCounts = () => routes.map((connectionId) => replies.get(connectionId)!.length)
  const seen = routes.map((connectionId) => {
    const models: string[] = []
    const stop = watch(
      () => {
        const choices = lists.choices('claude', DEFAULT_PROFILE_ID, connectionId)
        return choices?.ready ? choices.list.models[0]?.id : undefined
      },
      (model) => {
        if (model !== undefined) models.push(model)
      },
      { flush: 'sync' },
    )
    return { models, stop }
  })
  const notice = () => {
    for (const listener of listeners) listener({ what: 'login', provider: 'claude' })
  }
  const accountModels = (id: string): ModelList => ({
    ...known,
    models: [{ id, label: id, addedBy: 'the-provider', efforts: [] }],
    startsOn: { model: id, effort: null, from: 'the-providers-default' },
  })
  try {
    notice()
    await settle()
    expect(readCounts()).toEqual([1, 1])
    for (const route of routes)
      expect(lists.readiness('claude', DEFAULT_PROFILE_ID, route).state).toBe('pending')
    for (let otherNotice = 0; otherNotice < 49; otherNotice++) notice()
    expect(readCounts()).toEqual([1, 1])
    for (const route of routes) replies.get(route)![0]!(accountModels('stale-account-only'))
    await settle()
    expect(readCounts()).toEqual([2, 2])
    expect(
      seen.map(({ models }) => models),
      'the disowned account must never become launchable',
    ).toEqual([[], []])
    for (const route of routes) {
      expect(lists.choices('claude', DEFAULT_PROFILE_ID, route)).toBeNull()
      expect(lists.readiness('claude', DEFAULT_PROFILE_ID, route).state).toBe('pending')
      expect(lists.held('claude', DEFAULT_PROFILE_ID, route)).toMatchObject({
        state: 'answered',
        list: { models: known.models },
        refreshing: true,
      })
      replies.get(route)![1]!(accountModels('latest-account-only'))
    }
    await settle()
    expect(seen.map(({ models }) => models)).toEqual([
      ['latest-account-only'],
      ['latest-account-only'],
    ])
    for (const route of routes) {
      expect(lists.readiness('claude', DEFAULT_PROFILE_ID, route)).toMatchObject({
        state: 'settled',
        ready: true,
      })
      expect(lists.choices('claude', DEFAULT_PROFILE_ID, route)?.list.models[0]?.id).toBe(
        'latest-account-only',
      )
    }
    expect(readCounts()).toEqual([2, 2])
  } finally {
    for (const { stop } of seen) stop()
  }
})

const providersCard = (host: HTMLElement, provider: Provider): HTMLElement =>
  host.querySelector<HTMLElement>(`[data-cy="provider-card"][data-provider="${provider}"]`)!
const standingIn = (card: HTMLElement): string =>
  card.querySelector('[data-cy="connection-status"]')?.textContent?.trim() ?? ''

async function codexReadyOnBothSurfaces() {
  const { screen, checkAuth } = fixture(true)
  checkAuth.mockImplementation(async () => READY)
  await settle()
  const signIn = useProfileSignIn('codex', DEFAULT_PROFILE_ID, desktopProviderApi)
  await signIn.check()
  await lists.read('codex', DEFAULT_PROFILE_ID)
  expect(signIn.auth?.state).toBe('usable')
  expect(lists.readiness('codex', DEFAULT_PROFILE_ID)).toMatchObject({ ready: true })
  return { screen, checkAuth, signIn }
}

it('Providers and the shared model list keep Codex ready while it asks again', async () => {
  const { screen, checkAuth, signIn } = await codexReadyOnBothSurfaces()
  // The host lists its connections from its own records, without waiting on a check.
  window.api.runtime.connectionViews = (provider) =>
    connectionViewFixtures(
      {
        providerConnections: window.api.runtime.providerConnections,
        apiKeyStatus: window.api.runtime.apiKeyStatus,
        checkProviderAuth: async () => READY,
      },
      provider,
    )
  // The next Codex check starts a program and has not answered yet.
  checkAuth.mockImplementation(({ provider }) =>
    provider === 'codex' ? new Promise<AuthState>(() => {}) : Promise.resolve(READY),
  )
  screen.q('rail-settings').click()
  await settle()
  const card = providersCard(screen.host, 'codex')
  expect(card.querySelector('[data-cy="connection-row"]')?.textContent).not.toContain('Checking')
  expect(standingIn(card)).toBe('Ready')
  expect(signIn.auth?.state).toBe('usable')
  expect(lists.readiness('codex', DEFAULT_PROFILE_ID)).toMatchObject({ ready: true })
})

it('the shared model list follows when Providers finds Codex signed out', async () => {
  const { screen, checkAuth, signIn } = await codexReadyOnBothSurfaces()
  checkAuth.mockImplementation(async ({ provider }) => (provider === 'codex' ? ABSENT : READY))
  screen.q('rail-settings').click()
  await settle()
  // A signed-out subscription isn't set up, so the card offers to add one.
  expect(
    providersCard(screen.host, 'codex').querySelector('[data-cy="connections-empty"]'),
  ).not.toBeNull()
  expect(signIn.auth?.state).toBe('absent')
  expect(lists.readiness('codex', DEFAULT_PROFILE_ID)).toMatchObject({ ready: false })
})

/**
 * The screen, Claude signed in, whose launch reads name these as set up: the sign-ins, and whatever
 * a test adds.
 */
async function screenWithSetUp() {
  const setUp = new Set(['claude:sign-in', 'codex:sign-in'])
  let answers: 'at-once' | 'held' | 'refused' = 'at-once'
  const asked = vi.fn()
  const window_ = fixture(true, false, false, (runtime) => {
    const read = runtime.providerLaunchChoices
    runtime.providerLaunchChoices = async (input) => {
      asked(input.provider)
      if (answers === 'held') await new Promise(() => {})
      if (answers === 'refused') throw new Error('Fictional launch read refused')
      return {
        ...(await read(input)),
        connections: offered(
          providerConnectionFixtures().filter(
            (row) => row.provider === input.provider && setUp.has(row.id),
          ),
        ),
      }
    }
  })
  await settle()
  const { screen, listeners } = window_
  const cards = () =>
    [...screen.host.querySelectorAll<HTMLElement>('details[data-cy^="usage-card-"]')].map((card) =>
      card.querySelector('.connection')!.textContent!.replace(/\s+/g, ' ').trim(),
    )
  return {
    screen,
    asked,
    cards,
    setUp,
    answer(next: typeof answers) {
      answers = next
    },
    keyChanged() {
      for (const one of listeners) one({ what: 'key', provider: 'claude' })
    },
  }
}
const SIGN_INS = ['Claude subscription', 'Codex ChatGPT · subscription']

it('gives set-up connections idle cards from the screen’s own read on arrival, on every page', async () => {
  const { screen, asked, cards } = await screenWithSetUp()
  const read = asked.mock.calls.length
  expect(new Set(asked.mock.calls.flat())).toEqual(new Set(SUPPORTED_PROVIDERS))
  screen.q('app-usage').click()
  await settle()
  expect(cards()).toEqual(SIGN_INS)
  // The title bar reads nothing of its own for them.
  expect(asked.mock.calls).toHaveLength(read)
  for (const place of ['rail-team', 'rail-waiting', 'rail-settings', 'new-conversation']) {
    screen.q(place).click()
    await settle()
    expect(cards(), place).toEqual(SIGN_INS)
  }
})

it('adds a key’s card once the key is saved', async () => {
  const { cards, setUp, keyChanged } = await screenWithSetUp()
  expect(cards()).toEqual(SIGN_INS)
  setUp.add('claude:api-key')
  keyChanged()
  await settle()
  expect(cards()).toEqual(['Claude API key', ...SIGN_INS])
})

it('takes a key’s card away once a later read answers without it', async () => {
  const { cards, setUp, keyChanged } = await screenWithSetUp()
  setUp.add('claude:api-key')
  keyChanged()
  await settle()
  expect(cards()).toEqual(['Claude API key', ...SIGN_INS])
  setUp.delete('claude:api-key')
  keyChanged()
  await settle()
  expect(cards()).toEqual(SIGN_INS)
})

it.each(['held', 'refused'] as const)(
  'keeps the idle cards while a later read of them is %s',
  async (next) => {
    const { cards, asked, answer, keyChanged } = await screenWithSetUp()
    expect(cards()).toEqual(SIGN_INS)
    const read = asked.mock.calls.length
    answer(next)
    keyChanged()
    await settle()
    // The control: the read really was made again.
    expect(asked.mock.calls.length).toBeGreaterThan(read)
    expect(cards()).toEqual(SIGN_INS)
  },
)
