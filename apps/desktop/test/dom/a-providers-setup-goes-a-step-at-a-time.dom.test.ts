import { answerTheCatalogue } from './answered-catalogue'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { createModelLists } from '../lib/provider-launch-fixture'
import {
  compatibilityConnectionId,
  providerDescriptor,
  type ProviderConnection,
} from '@brobot2/shared'
import { memoryStorage } from './memory-storage'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import { ScreenCard } from './the-screens-card'
import ProviderSetupAtLaunch from '../../src/renderer/src/components/ProviderSetupAtLaunch.vue'
import { forgetProfileSignIns } from '../../src/renderer/src/composables/useProfileSignIn'

import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import type { ProviderSetupSays } from '../../src/renderer/src/lib/provider-setup'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import type {
  ApiKeyStatus,
  RuntimeBridge,
  AuthState,
  CapabilityStatus,
  Provider,
  ProviderCapabilityMap,
  ProviderProgram,
  ProviderProgramStanding,
  ProviderVersion,
} from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'

/** Live launch routing and inline provider setup. */

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }

const settled = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
}

let copied: string[] = []
let storage: Storage

beforeEach(async () => {
  copied = []
  storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (words: string): Promise<void> => {
        copied.push(words)
      },
    },
  })
  await page.viewport(1440, 1000)
})

afterEach(async () => {
  unmountAll()
  usePersonsQueue().forget()
  forgetProfileSignIns()
  Reflect.deleteProperty(navigator, 'clipboard')
  delete (window as unknown as { api?: unknown }).api
  vi.unstubAllGlobals()
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})

/* ------------------------------------------------------------------ facts */

const SETUP: ProviderSetupSays = {
  tool: 'The Tool',
  install: {
    command: 'curl -fsSL https://example.com/install.sh | bash',
    docs: 'https://example.com/docs',
  },
  signInCommand: 'the-tool',
  platform: 'macOS',
  shell: 'Terminal',
}

function version(
  standing: ProviderProgramStanding,
  from: ProviderProgram['from'] = 'native-installer',
  update: ProviderProgram['update'] = null,
): ProviderVersion {
  const program: ProviderProgram = {
    standing,
    from: standing === 'missing' ? null : from,
    path: standing === 'missing' ? null : '/Users/someone/.local/bin/the-tool',
    version: standing === 'missing' || standing === 'unreadable' ? null : '2.1.300',
    tested: from === 'carried' ? null : { oldest: '2.1.257', newest: '2.1.290' },
    said: 'said by main',
    help: from === 'carried' ? null : { label: 'How to update', url: 'https://example.com/help' },
    update,
    others: [],
    updatedFrom: null,
  }
  return program.version === null
    ? { version: null, reason: 'It did not say.', program }
    : { version: program.version, program }
}

const SIGNED_IN: AuthState = { state: 'usable', login: 'account', plan: 'max', expiresAt: null }
const SIGNED_OUT: AuthState = { state: 'absent', reason: 'Never signed in here.', why: 'no-login' }

const ABSENT: CapabilityStatus = {
  state: 'absent',
  reason: 'It signs in with its own command.',
  checkedAgainst: 'test',
}
const AVAILABLE: CapabilityStatus = { state: 'available' }

function theBridge(over: {
  claude: ProviderVersion
  claudeAuth: AuthState
  codexAuth: AuthState
  codexKey?: Partial<ApiKeyStatus>
  added?: readonly ProviderConnection[]
}) {
  const runtime = {
    providerConnections: vi.fn(async (): Promise<readonly ProviderConnection[]> => [
      ...providerConnectionFixtures(),
      ...(over.added ?? []),
    ]),
    onProvidersChanged: () => () => {},
    providerVersions: vi.fn(async () => ({
      claude: over.claude,
      codex: version('tested', 'carried'),
      opencode: version('missing'),
    })),
    providerSetup: vi.fn(async () => ({ claude: SETUP, codex: null, opencode: null })),
    apiKeyStatus: vi.fn(async ({ provider }: { provider: Provider }): Promise<ApiKeyStatus> => ({
      provider,
      set: false,
      setAt: null,
      inUse: false,
      ...(provider === 'codex' ? over.codexKey : {}),
    })),
    checkProviderAuth: vi.fn(async ({ provider }: { provider: Provider }) => {
      const auth = { claude: over.claudeAuth, codex: over.codexAuth, opencode: SIGNED_OUT }
      return auth[provider]
    }),
    signInProvider: vi.fn(),
    cancelProviderSignIn: vi.fn(),
    reprovisionProviderAuth: vi.fn(),
  }
  ;(window as unknown as { api: unknown }).api = { runtime }
  return runtime
}

const CAPS = {
  claude: { signIn: ABSENT, reprovisionAuth: ABSENT },
  codex: { signIn: AVAILABLE, reprovisionAuth: ABSENT },
} as unknown as ProviderCapabilityMap

// The Claude-first popup was replaced by equal provider cards. Unknown facts do not redirect.
beforeAll(answerTheCatalogue)

describe('first run routes only when no provider is ready', () => {
  it.each([
    [SIGNED_OUT, SIGNED_OUT, 1],
    [SIGNED_IN, SIGNED_OUT, 0],
    [SIGNED_OUT, SIGNED_IN, 0],
    [SIGNED_IN, SIGNED_IN, 0],
    [{ state: 'unknown', reason: 'Cannot check' } as AuthState, SIGNED_OUT, 0],
  ])(
    'routes from readiness facts without a provider popup',
    async (claudeAuth, codexAuth, count) => {
      theBridge({ claude: version('tested'), claudeAuth, codexAuth })
      const open = vi.fn()
      const m = mount(ProviderSetupAtLaunch, { onOpenProviders: open })
      await settled()
      expect(open).toHaveBeenCalledTimes(count)
      expect(m.all('provider-setup-dialog')).toHaveLength(0)
      await settled()
      expect(open).toHaveBeenCalledTimes(count)
    },
  )
})

const NOTHING_READY = {
  claude: version('missing'),
  claudeAuth: SIGNED_OUT,
  codexAuth: SIGNED_OUT,
}
const added = (more: Partial<ProviderConnection>): ProviderConnection => ({
  id: 'added-by-the-person',
  provider: 'claude',
  name: 'Garden box',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  enabled: true,
  ...more,
})

describe('someone who has set something up starts where everybody else does', () => {
  it.each([
    ['a server', { added: [added({ sshHost: 'garden' })] }],
    [
      'an Ollama',
      {
        added: [
          added({ provider: 'opencode', authMethod: 'none', baseUrl: 'http://127.0.0.1:11434/v1' }),
        ],
      },
    ],
    ['a key', { codexKey: { set: true, setAt: 1, inUse: true } }],
    ["a key that can't be read", { codexKey: { set: true, setAt: 1, readState: 'unreadable' } }],
  ] as const)('with %s and nothing ready on this computer', async (_, setUp) => {
    theBridge({ ...NOTHING_READY, ...setUp })
    const open = vi.fn()
    mount(ProviderSetupAtLaunch, { onOpenProviders: open })
    await settled()
    expect(open).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'waits for the saved connections, which answer last (a server among them: %s)',
    async (withAServer) => {
      const runtime = theBridge(NOTHING_READY)
      let answer!: (rows: readonly ProviderConnection[]) => void
      runtime.providerConnections.mockReturnValue(new Promise((resolve) => (answer = resolve)))
      const open = vi.fn()
      mount(ProviderSetupAtLaunch, { onOpenProviders: open })
      await settled()
      expect(open).not.toHaveBeenCalled()
      answer(withAServer ? [added({ sshHost: 'garden' })] : providerConnectionFixtures())
      await settled()
      expect(open).toHaveBeenCalledTimes(withAServer ? 0 : 1)
    },
  )

  it("moves nobody when the saved connections can't be read", async () => {
    theBridge(NOTHING_READY).providerConnections.mockRejectedValue(new Error('not now'))
    const open = vi.fn()
    mount(ProviderSetupAtLaunch, { onOpenProviders: open })
    await settled()
    expect(open).not.toHaveBeenCalled()
  })
})

describe('the launch check does not undo what the person did', () => {
  it.each(['pointerdown', 'keydown'])(
    'does not open Providers over a window the person has used (%s) before it finished',
    async (kind) => {
      theBridge({ claude: version('tested'), claudeAuth: SIGNED_OUT, codexAuth: SIGNED_OUT })
      const open = vi.fn()
      mount(ProviderSetupAtLaunch, { onOpenProviders: open })
      document.body.dispatchEvent(new Event(kind, { bubbles: true }))
      await settled()
      expect(open).not.toHaveBeenCalled()
    },
  )
})

/* ------------------------------------------------------------------ §8 the card's Set up */

describe('§8 · the Providers card’s Set up opens it', () => {
  function theCard(
    auth: AuthState,
    program: ProviderVersion = version('tested'),
    options: { savedKey?: boolean; capabilities?: ProviderCapabilityMap | null } = {},
  ) {
    const runtime = {
      providerConnections: async () => providerConnectionFixtures(),
      onProvidersChanged: () => () => {},
      checkProviderAuth: vi.fn(async () => auth),
      apiKeyStatus: vi.fn(async () => ({
        provider: 'claude',
        set: options.savedKey ?? false,
        setAt: null,
        inUse: false,
      })),
      setApiKey: vi.fn(async (): Promise<Awaited<ReturnType<RuntimeBridge['setApiKey']>>> => ({
        provider: 'claude',
        set: false,
        setAt: null,
        inUse: false,
        refused: 'Storage unavailable.',
      })),
      checkApiKey: vi.fn(),
      signInProvider: vi.fn(),
      cancelProviderSignIn: vi.fn(),
      reprovisionProviderAuth: vi.fn(),
    }
    ;(window as unknown as { api: unknown }).api = { runtime }
    const lists = createModelLists(
      () =>
        ({
          modelList: async () => ({
            provider: 'claude',
            notAsked: null,
            standIn: null,
            models: [],
            lastPicked: null,
            startsOn: null,
          }),
          addHandAddedModel: async () => undefined,
          deleteHandAddedModel: async () => undefined,
        }) as never,
    )
    const readVersions = vi.fn(async () => undefined)
    const m = mount(
      ScreenCard,
      {
        provider: 'claude',
        descriptor: providerDescriptor('claude'),
        capabilities: options.capabilities === undefined ? CAPS : options.capabilities,
        limit: null,
        limitsRead: true,
        clock: Date.now(),
        version: program,
        readings: [],
        resources: null,
        resourcesPaused: false,
        resourcesError: null,
        loginMoved: 0,
        lists,
        setup: SETUP,
        readVersions,
      },
      { width: 720, height: 1400 },
    )
    return { m, runtime, readVersions }
  }

  /** Set up from the body while it offers it, else as the drawer's options menu does. */
  function openSetup(m: Mounted): void {
    if (m.all('provider-set-up').length) m.q('provider-set-up').click()
    else (m.vm.beginSetup as () => void)()
  }

  it('keeps setup inside its card, and Cancel restores the normal sections', async () => {
    const { m } = theCard(SIGNED_OUT)
    await settled()
    openSetup(m)
    await settled()
    expect(m.all('provider-inline-setup')).toHaveLength(1)
    expect(m.all('provider-setup-dialog')).toHaveLength(0)
    expect(m.all('provider-status')).toHaveLength(0)
    expect(m.all('provider-key')).toHaveLength(0)
    expect((m.q('setup-check') as HTMLButtonElement).disabled).toBe(true)
    // A key is typed in the new-key sheet, which takes the sign-in sheet's place.
    m.q('setup-use-key').click()
    await settled()
    expect(m.all('provider-inline-setup')).toHaveLength(0)
    expect(m.q('provider-key-input').getAttribute('type')).toBe('password')
    const cancel = [...m.q('connection-key-sheet').querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Cancel',
    )!
    cancel.click()
    await settled()
    expect(m.all('connection-key-sheet')).toHaveLength(0)
    expect(m.all('connections-empty')).toHaveLength(1)
  })
  it('Check re-reads readiness and closes the flow without another provider prompt', async () => {
    const { m, runtime, readVersions } = theCard(SIGNED_IN)
    await settled()
    openSetup(m)
    await settled()
    m.q('setup-check').click()
    await settled()
    expect(readVersions).toHaveBeenCalledTimes(1)
    expect(runtime.checkProviderAuth).toHaveBeenCalledWith({
      provider: 'claude',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: compatibilityConnectionId('claude', 'sign-in'),
      probe: true,
    })
    expect(m.all('provider-set-up')).toHaveLength(0)
    expect(m.all('provider-status')).toHaveLength(1)
    expect(m.all('provider-inline-setup')).toHaveLength(0)
    expect(m.all('setup-other')).toHaveLength(0)
  })
  it('a failed readiness check never claims Done', async () => {
    const { m, runtime } = theCard(SIGNED_IN)
    await settled()
    openSetup(m)
    await settled()
    runtime.checkProviderAuth.mockRejectedValueOnce(new Error('Cannot reach provider'))
    m.q('setup-check').click()
    await settled()
    expect(m.all('setup-done')).toHaveLength(0)
    expect(m.q('provider-inline-setup').textContent).toContain('Not connected.')
  })
  it('does not check or claim Done after an API-key save is refused', async () => {
    const { m, runtime } = theCard(SIGNED_OUT)
    await settled()
    openSetup(m)
    await settled()
    m.q('setup-use-key').click()
    await settled()
    const field = m.q('provider-key-input') as HTMLInputElement
    field.value = 'fictional-key-for-test'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    m.q('connection-key-save').click()
    await settled()
    expect(runtime.setApiKey).toHaveBeenCalledWith({
      provider: 'claude',
      key: 'fictional-key-for-test',
    })
    expect(runtime.checkApiKey).not.toHaveBeenCalled()
    expect(field.value).toBe('fictional-key-for-test')
    expect(m.all('setup-done')).toHaveLength(0)
    expect(m.q('connection-key-sheet').textContent).toContain('Storage unavailable.')
  })
  it('with a key saved, Use an API key adds a connection and leaves that key alone', async () => {
    const { m, runtime } = theCard(SIGNED_OUT, version('tested'), { savedKey: true })
    const addProviderConnection = vi.fn(async () => ({ refused: 'Fictional refusal.' }))
    Object.assign(window.api.runtime, { addProviderConnection })
    await settled()
    openSetup(m)
    await settled()
    m.q('setup-use-key').click()
    await settled()
    const field = m.q('provider-key-input') as HTMLInputElement
    field.value = 'fictional-second-key'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    m.q('connection-key-save').click()
    await settled()
    expect(addProviderConnection).toHaveBeenCalledWith({
      provider: 'claude',
      kindId: 'claude-api-key',
      name: 'API key 2',
      fields: { key: 'fictional-second-key' },
    })
    expect(runtime.setApiKey).not.toHaveBeenCalled()
  })
  it.each([{ savedKey: true }, { capabilities: null }])(
    'sign-in setup follows capability availability independently of a saved key: %j',
    async (options) => {
      const { m, runtime } = theCard(SIGNED_OUT, version('tested'), options)
      await settled()
      openSetup(m)
      await settled()
      const signIn = m.q('setup-sign-in') as HTMLButtonElement
      expect(signIn.disabled).toBe(options.capabilities === null)
      signIn.click()
      await settled()
      expect(m.all('setup-command')).toHaveLength(options.capabilities === null ? 0 : 1)
      expect(runtime.signInProvider).not.toHaveBeenCalled()
    },
  )
  it('uses the existing machine sign-in command when the provider has no in-app sign-in', async () => {
    const { m, runtime } = theCard(SIGNED_OUT)
    await settled()
    openSetup(m)
    await settled()
    m.q('setup-sign-in').click()
    await settled()
    expect(m.q('setup-command').textContent).toBe(SETUP.signInCommand)
    expect(runtime.signInProvider).not.toHaveBeenCalled()
    m.q('setup-copy').click()
    await settled()
    expect(copied).toEqual([SETUP.signInCommand])
    expect((m.q('setup-check') as HTMLButtonElement).disabled).toBe(false)
    runtime.checkProviderAuth.mockResolvedValue(SIGNED_IN)
    m.q('setup-check').click()
    await settled()
    expect(m.all('provider-inline-setup')).toHaveLength(0)
    expect(m.all('provider-set-up')).toHaveLength(0)
    expect(m.all('provider-status')).toHaveLength(1)
    expect(m.q('provider-status').textContent).toContain('Check again')
  })
})
