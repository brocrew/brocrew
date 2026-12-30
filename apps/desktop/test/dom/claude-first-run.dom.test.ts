import { providerLaunchChoices } from '../../src/main/models/launch'
import { createModelLists } from '../lib/provider-launch-fixture'
import { providerDescriptor } from '@brobot2/shared'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import ProvidersScreen from '../../src/renderer/src/components/ProvidersScreen.vue'
import { ScreenCard } from './the-screens-card'
import { providersBridge } from '../../look/fixtures/providers'
import { wearTheme } from '../../look/fixtures/themes'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'

import type { AuthState, ProviderVersion, RuntimeBridge } from '../../src/shared/runtime-ipc'
import type { ProviderSetupBridge, ProviderSetupState } from '../../src/shared/provider-setup'
import { mount, unmountAll } from './harness'
import { IDLE_CLAUDE_SETUP, WAITS_FOR_THE_BROWSER } from './claude-setup-state.fixture'
import { readsAt } from './what-is-painted-under'

const ABSENT: AuthState = { state: 'absent', why: 'no-login', reason: 'No fictional login.' }
const SIGNED_IN: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const GOOD: ModelList = {
  provider: 'claude',
  notAsked: null,
  standIn: null,
  models: [{ id: 'harbor-model', label: 'Harbor', efforts: [], addedBy: 'the-provider' }],
  lastPicked: null,
  startsOn: null,
}
const WARMING: ModelList = {
  ...GOOD,
  models: [],
  notAsked: { ok: false, reason: 'refused', detail: 'Fictional catalogue still warming up.' },
}
const MISSING: ProviderVersion = {
  version: null,
  reason: 'No fictional installed program.',
  program: {
    standing: 'missing',
    from: null,
    path: null,
    version: null,
    tested: { oldest: '2.1.280', newest: '2.1.305' },
    said: 'No fictional installed program.',
    help: null,
    others: [],
    updatedFrom: null,
  },
}
/** The Check again in the provider's Details sheet. */
async function checkAgain(m: ReturnType<typeof mount>): Promise<HTMLButtonElement> {
  m.q('provider-details').click()
  await settle()
  return [...m.q('provider-details-sheet').querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Check again',
  )!
}
/** Every button that reads "Cancel sign-in". */
const cancelSignIns = (m: ReturnType<typeof mount>): Element[] =>
  [...m.host.querySelectorAll('button')].filter(
    (button) => button.textContent?.trim() === 'Cancel sign-in',
  )
async function settle() {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
}
function fixture(
  installed = false,
  persistentModelsFailure = false,
  slowRead = false,
  setupReady = true,
  initial: AuthState = ABSENT,
) {
  providersBridge(true)
  let auth: AuthState = initial
  let finishState: (() => void) | undefined
  // The default list and the connection's own each warm up once.
  const afterSignIn = new Map<string | undefined, number>()
  let snapshot: ProviderSetupState = IDLE_CLAUDE_SETUP
  const listeners = new Set<(state: ProviderSetupState) => void>()
  function publish(patch: Partial<ProviderSetupState>) {
    snapshot = { ...snapshot, ...patch }
    for (const listener of listeners) listener(snapshot)
  }
  const bridge = {
    state: vi.fn(() => {
      const before = snapshot
      return slowRead
        ? new Promise<ProviderSetupState>((resolve) => {
            finishState = () => resolve(before)
          })
        : Promise.resolve(snapshot)
    }),
    onState: (listener: (state: ProviderSetupState) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    install: vi.fn(async () => {
      publish({ phase: 'installing', progress: 'Downloading Claude Code…' })
      return { ok: true as const }
    }),
    signIn: vi.fn(async () => {
      publish({
        phase: 'signing-in',
        error: null,
        progress: 'Finish signing in in your browser.',
      })
      return { ok: true as const }
    }),
    cancel: vi.fn(async () => {
      publish({ phase: 'cancelled', progress: 'Setup cancelled.', withoutBrowser: undefined })
      return { ok: true as const }
    }),
  } satisfies ProviderSetupBridge
  const modelList = vi.fn(async (input?: { connectionId?: string }) => {
    if (auth.state !== 'usable') return WARMING
    const asked = (afterSignIn.get(input?.connectionId) ?? 0) + 1
    afterSignIn.set(input?.connectionId, asked)
    return persistentModelsFailure || asked === 1 ? WARMING : GOOD
  })
  const legacySignIn = vi.fn(window.api.runtime.signInProvider)
  window.api = {
    ...window.api,
    providerSetup: bridge,
    runtime: {
      ...window.api.runtime,
      checkProviderAuth: async () => auth,
      modelList,
      signInProvider: legacySignIn,
    },
  }
  const readVersions = vi.fn<() => Promise<void>>(async () => {
    props.version = PROGRAM
  })
  const props = reactive({
    provider: 'claude' as const,
    descriptor: providerDescriptor('claude'),
    capabilities: null,
    limit: null,
    limitsRead: true,
    clock: Date.now(),
    version: installed ? PROGRAM : MISSING,
    readings: [],
    resources: null,
    resourcesPaused: true,
    resourcesError: null,
    loginMoved: 0,
    lists: createModelLists(() => window.api.runtime),
    setupRequested: !installed,
    setupForSignIn: false,
    setup: setupReady
      ? {
          tool: 'Claude Code',
          install: {
            command: 'fictional installer',
            docs: 'https://code.claude.com/docs/en/setup',
          },
          signInCommand: 'fictional login',
          platform: 'macOS' as const,
          shell: 'Terminal' as const,
        }
      : undefined,
    readVersions,
  })
  const m = mount(
    defineComponent({ setup: () => () => h(ScreenCard, { ...props }) }),
    {},
    { width: 800, height: 1200 },
  )
  return {
    m,
    props,
    bridge,
    publish,
    readVersions,
    modelList,
    legacySignIn,
    signedIn: () => {
      auth = SIGNED_IN
    },
    finishState: () => finishState?.(),
  }
}

const PROGRAM: ProviderVersion = {
  version: '2.1.314',
  program: {
    standing: 'newer-than-tested',
    from: 'native-installer',
    path: '/Users/harbor/.local/bin/claude',
    version: '2.1.314',
    tested: { oldest: '2.1.280', newest: '2.1.305' },
    said: 'The fictional program is installed.',
    help: null,
    others: [],
    updatedFrom: null,
  },
}

afterEach(() => {
  unmountAll()
  applyTheme(null)
  Reflect.deleteProperty(window, 'api')
})

it.each(['classic', 'defined', 'crew-night'] as const)(
  'keeps the installed program location readable in %s',
  async (theme) => {
    providersBridge()
    if (theme === 'classic') applyTheme(null)
    else wearTheme(theme)
    const fixture = defineComponent({
      setup: () => () =>
        h('section', { 'data-on-white': '', style: 'background:var(--panel)' }, [
          h(ScreenCard, {
            provider: 'claude',
            descriptor: providerDescriptor('claude'),
            capabilities: null,
            limit: null,
            limitsRead: true,
            clock: Date.now(),
            version: PROGRAM,
            readings: [],
            resources: null,
            resourcesPaused: true,
            resourcesError: null,
            loginMoved: 0,
            lists: createModelLists(() => window.api.runtime),
          }),
        ]),
    })
    const m = mount(fixture, {}, { width: 800, height: 1200 })
    m.q('provider-details').click()
    await settle()
    const location = m.host.querySelector<HTMLDetailsElement>('.program-location')!
    location.open = true
    await vi.waitFor(() => expect(location.open).toBe(true))
    const path = m.host.querySelector<HTMLElement>('.program-full-path code')!
    const reading = await readsAt(path)
    console.info('program-location-cascade', {
      theme,
      background: getComputedStyle(location).backgroundColor,
      foreground: getComputedStyle(path).color,
      reading,
    })
    expect(reading.is).toBe('read')
    if (reading.is === 'read') expect(reading.ratio).toBeGreaterThanOrEqual(4.5)
  },
)

it('keeps connection controls hidden while installation details are still loading', async () => {
  const { m, modelList } = fixture(false, false, false, false)
  await settle()
  expect(m.host.textContent).toContain('Reading installation details…')
  for (const cy of ['provider-inline-setup', 'provider-key', 'provider-status', 'provider-version'])
    expect(m.all(cy)).toHaveLength(0)
  expect(modelList).not.toHaveBeenCalled()
})

it('says where to get a missing program this app does not install', async () => {
  const { m, props } = fixture()
  const help = { label: 'Installing the fictional program', url: 'https://harbor.example/docs' }
  Object.assign(props, {
    setup: null,
    version: { ...MISSING, program: { ...MISSING.program!, help } },
  })
  await settle()
  expect(m.host.textContent).not.toContain('Reading installation details…')
  expect(m.q('provider-version-said').textContent?.trim()).toBe('No fictional installed program.')
  expect(m.q('provider-version-help').getAttribute('href')).toBe(help.url)
})

it('shows the missing program first and alone even when setup was requested', async () => {
  const { m, modelList } = fixture()
  await settle()
  expect(m.q('install-missing').textContent?.trim()).toBe('Claude Code isn’t installed.')
  expect(m.q('install-program').textContent?.trim()).toBe('Install Claude Code')
  for (const cy of [
    'provider-inline-setup',
    'provider-key',
    'provider-status',
    'provider-version',
    'provider-usage',
    'provider-resources',
    'provider-models',
    'setup-command',
    'setup-check',
    'setup-sign-in',
  ])
    expect(m.all(cy)).toHaveLength(0)
  expect(modelList).not.toHaveBeenCalled()
})

it('runs one mocked installer gesture, reports progress, and cancels without a terminal', async () => {
  const { m, bridge } = fixture()
  await settle()
  m.q('install-program').click()
  await settle()
  expect(bridge.install).toHaveBeenCalledExactlyOnceWith('claude')
  expect(m.q('install-program').hasAttribute('disabled')).toBe(true)
  expect(m.q('install-progress').textContent).toContain('Downloading Claude Code')
  expect(cancelSignIns(m)).toHaveLength(0)
  m.q('install-program').click()
  expect(bridge.install).toHaveBeenCalledTimes(1)
  m.q('install-cancel').click()
  await settle()
  expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith('claude')
  expect(m.all('setup-command')).toHaveLength(0)
})

it('keeps installer admission disabled while process cleanup remains unresolved', async () => {
  const { m, publish, bridge } = fixture()
  await settle()
  m.q('install-program').click()
  await settle()
  publish({
    phase: 'cancelling',
    error: 'timed-out',
    progress: 'Claude Code setup has not stopped yet.',
  })
  await settle()
  expect(m.q('install-failure').textContent).toContain('has not stopped yet')
  expect((m.q('install-program') as HTMLButtonElement).disabled).toBe(true)
  m.q('install-program').click()
  expect(bridge.install).toHaveBeenCalledTimes(1)
  expect(m.all('provider-inline-setup')).toHaveLength(0)
})

it('folds the installer error output under Details, beside a separate installation-help link', async () => {
  const { m, publish } = fixture()
  await settle()
  m.q('install-program').click()
  await settle()
  publish({
    phase: 'failed',
    error: 'install-failed',
    progress: 'Installation failed.',
    details: 'curl: (22) The fictional server returned error: 403',
    exitCode: 22,
  })
  await settle()
  expect(m.q('install-failure').querySelector('.line')!.textContent).toBe('Installation failed.')
  expect(m.all('native-sign-in-error')).toHaveLength(0)
  expect((m.q('error-details') as HTMLDetailsElement).open).toBe(false)
  expect(m.q('error-details-text').textContent).toBe(
    'curl: (22) The fictional server returned error: 403',
  )
  expect(m.q('install-help').textContent?.trim()).toBe('How to install')
  expect(m.q('install-help').getAttribute('href')).toBe('https://code.claude.com/docs/en/setup')
  expect(m.all('provider-version')).toHaveLength(0)
})

it('automatically re-reads the program after installation and reveals connection steps', async () => {
  const { m, bridge, publish, readVersions } = fixture()
  await settle()
  m.q('install-program').click()
  await settle()
  publish({ phase: 'installed', progress: 'Claude Code is installed.', exitCode: 0 })
  await vi.waitFor(() => expect(m.all('provider-install')).toHaveLength(0))
  expect(bridge.install).toHaveBeenCalledTimes(1)
  expect(readVersions).toHaveBeenCalledTimes(1)
  expect(m.all('setup-sign-in')).toHaveLength(1)
  expect(m.all('provider-band-facts')).toHaveLength(1)
})

/** The Providers screen without Claude, and an installation that ends before its version is read. */
function installingOnTheScreen(auth: AuthState = ABSENT, models?: () => ModelList) {
  const { m: card, publish } = fixture(false, false, false, true, auth)
  card.unmount()
  if (models)
    window.api.runtime.providerLaunchChoices = async () => providerLaunchChoices(models(), auth)
  let answer!: () => void
  const read = vi.fn<RuntimeBridge['providerVersions']>()
  read.mockResolvedValue({ claude: MISSING, codex: PROGRAM, opencode: PROGRAM })
  window.api.runtime.providerVersions = read
  window.api.runtime.providerSetup = async () => ({
    claude: {
      tool: 'Claude Code',
      install: { command: 'fictional installer', docs: 'https://example.invalid/setup' },
      signInCommand: 'claude',
      platform: 'Windows',
      shell: 'PowerShell',
    },
    codex: null,
    opencode: null,
  })
  const m = mount(ProvidersScreen, { capabilities: null, warnings: null, clock: Date.now() })
  const ended = async (): Promise<void> => {
    m.q('install-program').click()
    await settle()
    read.mockClear()
    read.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ claude: PROGRAM, codex: PROGRAM, opencode: PROGRAM })
        }),
    )
    publish({ phase: 'installed', available: true, progress: 'Claude Code is installed.' })
    await expect.poll(() => read.mock.calls.length).toBeGreaterThan(0)
    await settle()
  }
  return { m, ended, answer: () => answer() }
}

it('says one thing about the program while an installation ends and its version is still read', async () => {
  const { m, ended, answer } = installingOnTheScreen()
  const says = () => {
    const page = (m.host.textContent ?? '').replace(/\s+/g, ' ')
    return {
      missing: /Claude Code isn’t installed|Not installed|Install Claude Code/.test(page),
      installed: page.includes('Claude Code is installed.'),
    }
  }
  await expect.poll(says).toEqual({ missing: true, installed: false })
  // Every state the page draws from here on, not only the last one.
  const drawn: ReturnType<typeof says>[] = []
  const watching = new MutationObserver(() => drawn.push(says()))
  watching.observe(m.host, { childList: true, characterData: true, subtree: true })

  await ended()
  expect(says()).toEqual({ missing: false, installed: true })
  expect(m.all('install-program')).toHaveLength(0)

  answer()
  await expect.poll(() => m.all('provider-band-facts').length).toBeGreaterThan(0)
  await expect.poll(() => m.q('provider-band-facts').textContent).toContain('2.1.314')
  expect(says()).toEqual({ missing: false, installed: false })
  expect(drawn.length).toBeGreaterThan(0)
  expect(drawn.filter(({ missing, installed }) => missing && installed)).toEqual([])
  watching.disconnect()
})

it('has the models after an installation whose program is slow at first, without leaving the page', async () => {
  // By count, not by time: none before the installation, and none at the first ask after it.
  let asks = -Infinity
  const list = () => (++asks > 1 ? GOOD : WARMING)
  const { m, ended, answer } = installingOnTheScreen(SIGNED_IN, list)
  await expect.poll(() => m.all('install-program').length).toBe(1)
  await settle()
  asks = 0
  await ended()
  await expect.poll(() => asks).toBeGreaterThan(1)
  answer()
  const all = () =>
    m.host.querySelector<HTMLElement>(
      '[data-cy="provider-card"][data-provider="claude"] [data-cy="provider-models-all"]',
    )
  await expect.poll(all).not.toBeNull()
  all()!.click()
  await expect.poll(() => m.q('provider-models-sheet').textContent).toContain('Harbor')
})

it('says only that the program is missing when it is gone after an installation', async () => {
  const { m, props, publish } = fixture()
  await settle()
  m.q('install-program').click()
  await settle()
  publish({ phase: 'installed', available: true, progress: 'Claude Code is installed.' })
  await expect.poll(() => m.all('provider-install').length).toBe(0)
  props.version = MISSING
  await settle()
  expect(m.q('install-missing').textContent?.trim()).toBe('Claude Code isn’t installed.')
  expect(m.all('install-progress')).toHaveLength(0)
  expect(m.host.textContent).not.toContain('is installed.')
})

it('signs in with the browser once a program installed from outside is seen', async () => {
  const { m, props, bridge, publish } = fixture()
  await settle()
  publish({ available: false })
  // Installed in a terminal: the app finds it when asked, and announces nothing.
  bridge.state.mockResolvedValue(IDLE_CLAUDE_SETUP)
  props.version = PROGRAM
  await settle()
  m.q('setup-sign-in').click()
  await settle()
  expect(bridge.signIn).toHaveBeenCalledExactlyOnceWith('claude')
  expect(m.all('setup-command')).toHaveLength(0)
})

it('uses CLI-owned browser sign-in and automatically retries a warming model catalogue', async () => {
  const { m, bridge, publish, signedIn, modelList, legacySignIn } = fixture(true)
  await settle()
  m.q('connection-add-sign-in').click()
  await settle()
  m.q('setup-sign-in').click()
  await settle()
  expect(bridge.signIn).toHaveBeenCalledExactlyOnceWith('claude')
  expect(legacySignIn).not.toHaveBeenCalled()
  expect(cancelSignIns(m).length).toBeGreaterThan(0)
  signedIn()
  publish({
    phase: 'signed-in',
    progress: 'Signed in.',
    exitCode: 0,
    completedSignInMessage: 'The supplied native sign-in completed.',
  })
  await settle()
  // This connection's own list has answered, so the note over it is with the whole list.
  m.q('provider-models-all').click()
  await settle()
  expect(m.q('provider-models-said').textContent?.trim()).toBe('Updating models…')
  expect(m.q('provider-models-said').textContent).not.toContain('Try again')
  // In the drawer: the page lists the connection's models too.
  await vi.waitFor(() =>
    expect(
      m.q('provider-models-sheet').querySelectorAll('[data-cy="provider-model-row"]'),
    ).toHaveLength(1),
  )
  // One before signing in, then each list's first answer and its retry.
  await vi.waitFor(() => expect(modelList).toHaveBeenCalledTimes(5))
  await vi.waitFor(() =>
    expect(
      m
        .q('native-sign-in-again')
        .closest('[data-cy=provider-connection]')
        ?.querySelector('[data-cy=connection-status]')?.textContent,
    ).toBe('Ready'),
  )
  await vi.waitFor(() => expect(m.q('provider-auth-notice').textContent).toBe('Signed in.'))
})

it('shows a persistent catalogue failure only after the bounded post-Check retries', async () => {
  const { m, signedIn, modelList } = fixture(true, true)
  signedIn()
  await settle()
  const check = await checkAgain(m)
  const before = modelList.mock.calls.length
  check.click()
  await settle()
  expect(m.q('provider-models-said').textContent?.trim()).toBe('Updating models…')
  expect(m.q('provider-models-said').textContent).not.toContain('Try again')
  await vi.waitFor(() => expect(m.q('provider-models-said').textContent).toContain('Try again'))
  // The default list and the connection's own, three tries each.
  expect(modelList).toHaveBeenCalledTimes(before + 6)
})

it('an install keeps going when the card closes, and the card shows it finish on return', async () => {
  const { m, props, bridge, publish, readVersions } = fixture()
  await settle()
  m.q('install-program').click()
  await settle()
  m.unmount()
  await settle()
  expect(bridge.cancel).not.toHaveBeenCalled()
  const back = mount(
    defineComponent({ setup: () => () => h(ScreenCard, { ...props }) }),
    {},
    { width: 800, height: 1200 },
  )
  await settle()
  expect(back.q('install-progress').textContent).toContain('Downloading Claude Code')
  expect(back.q('install-program').hasAttribute('disabled')).toBe(true)
  publish({ phase: 'installed', progress: 'Installed.', exitCode: 0 })
  await vi.waitFor(() => expect(readVersions).toHaveBeenCalledTimes(1))
  expect(bridge.cancel).not.toHaveBeenCalled()
})

it('does not start a catalogue retry when a pending Check finishes after close', async () => {
  const { m, signedIn, modelList, readVersions } = fixture(true)
  await settle()
  signedIn()
  let finish: (() => void) | undefined
  readVersions.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const check = await checkAgain(m)
  check.click()
  await settle()
  expect(readVersions).toHaveBeenCalledTimes(1)
  const before = modelList.mock.calls.length
  m.unmount()
  finish?.()
  await settle()
  expect(modelList).toHaveBeenCalledTimes(before)
})

it('never lets a late initial idle read erase newer installer progress', async () => {
  const { m, finishState } = fixture(false, false, true)
  await settle()
  m.q('install-program').click()
  await settle()
  finishState()
  await settle()
  expect(m.q('install-program').hasAttribute('disabled')).toBe(true)
  expect(m.q('install-progress').textContent).toContain('Downloading Claude Code')
})

it.each(['Close', 'Escape'])('can leave a running native sign-in with %s', async (dismiss) => {
  const { m, props, bridge, publish, signedIn } = fixture(true)
  props.setupRequested = true
  props.setupForSignIn = true
  await settle()
  m.q('setup-sign-in').click()
  await settle()
  if (dismiss === 'Close') m.q('close-overlay').click()
  else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await settle()
  expect(m.all('provider-inline-setup')).toHaveLength(0)
  expect(cancelSignIns(m).length).toBeGreaterThan(0)
  expect(bridge.cancel).not.toHaveBeenCalled()

  signedIn()
  publish({ phase: 'signed-in', progress: 'Signed in.', exitCode: 0 })
  await vi.waitFor(() => expect(m.q('connection-status').textContent?.trim()).toBe('Ready'))
})

it('shows the failure in Settings if a first sign-in fails after the sheet closes', async () => {
  const { m, props, publish } = fixture(true)
  props.setupRequested = true
  await settle()
  m.q('setup-sign-in').click()
  await settle()
  m.q('close-overlay').click()
  await settle()
  publish({ phase: 'failed', error: 'login-failed', progress: 'The fictional sign-in failed.' })
  await settle()
  expect(m.all('provider-inline-setup')).toHaveLength(0)
  expect(m.q('native-sign-in-error').textContent?.trim()).toBe('Sign-in failed. Try again.')
})

it('keeps the sheet open when the command succeeds but the sign-in does not work', async () => {
  const { m, props, publish } = fixture(true)
  props.setupRequested = true
  await settle()
  m.q('setup-sign-in').click()
  await settle()
  publish({ phase: 'signed-in', progress: 'Signed in.', exitCode: 0 })
  await settle()
  expect(m.q('provider-inline-setup').textContent).toContain('Not signed in.')
  expect(m.q('provider-inline-setup').textContent).not.toContain('Signed in.')
})

it('keeps the sheet open on failure and lets the person cancel a retry', async () => {
  const { m, props, bridge, publish } = fixture(true)
  props.setupRequested = true
  await settle()
  m.q('setup-sign-in').click()
  await settle()
  publish({ phase: 'failed', error: 'login-failed', progress: 'The fictional sign-in failed.' })
  await settle()
  expect(m.q('provider-inline-setup').textContent).toContain('Sign-in failed. Try again.')

  m.q('setup-sign-in').click()
  await settle()
  m.q('setup-cancel-sign-in').click()
  await settle()
  expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith('claude')
  expect(m.q('provider-inline-setup').textContent).toContain('Setup cancelled.')
})

it('closes after native sign-in succeeds even when the program version has a warning', async () => {
  const { m, props, bridge, publish, signedIn, readVersions } = fixture(true)
  props.setupRequested = true
  props.version = {
    ...PROGRAM,
    program: { ...PROGRAM.program!, standing: 'older-than-tested' },
  }
  readVersions.mockResolvedValue(undefined)
  await settle()
  m.q('setup-sign-in').click()
  await settle()
  expect(bridge.signIn).toHaveBeenCalledExactlyOnceWith('claude')
  expect(m.all('provider-inline-setup')).toHaveLength(1)
  signedIn()
  publish({ phase: 'signed-in', progress: 'Signed in.', exitCode: 0 })
  await vi.waitFor(() => expect(m.all('provider-inline-setup')).toHaveLength(0))
  expect(m.q('provider-auth-notice').textContent).toBe('Signed in.')
})

it('while the browser is waited for, a command signs in without it, and Check closes the window', async () => {
  const { m, props, bridge, publish, signedIn } = fixture(true)
  props.setupRequested = true
  await settle()
  expect(m.all('setup-command')).toHaveLength(0)
  expect((m.q('setup-check') as HTMLButtonElement).disabled).toBe(true)
  bridge.signIn.mockImplementationOnce(async () => {
    publish(WAITS_FOR_THE_BROWSER)
    return { ok: true as const }
  })
  m.q('setup-sign-in').click()
  await settle()
  const window_ = m.q('provider-inline-setup')
  expect(window_.textContent).toContain(
    "Browser didn't open? Run this in Terminal, then press Check.",
  )
  expect(window_.textContent).not.toContain('Waiting for Claude Code')
  expect(m.q('setup-command').textContent).toBe('~/fictional/claude auth login')
  expect(m.q('setup-copy').textContent?.trim()).toBe('Copy command')
  expect(m.all('setup-cancel-sign-in')).toHaveLength(1)

  // Pressed too early: it says so, and the sign-in under way goes on.
  m.q('setup-check').click()
  await vi.waitFor(() => expect(window_.textContent).toContain('Not connected. Sign in.'))
  expect(bridge.cancel).not.toHaveBeenCalled()
  expect(m.all('setup-command')).toHaveLength(1)
  expect((m.q('setup-check') as HTMLButtonElement).disabled).toBe(false)

  signedIn()
  m.q('setup-check').click()
  await vi.waitFor(() => expect(m.all('provider-inline-setup')).toHaveLength(0))
  // What still waited for the browser is ended.
  expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith('claude')
  await vi.waitFor(() => expect(m.q('connection-status').textContent?.trim()).toBe('Ready'))
  // Nobody pressed Cancel, so no cancelled sign-in is told beside the one that works.
  await vi.waitFor(() => expect(m.all('native-sign-in-again')).toHaveLength(1))
  expect(m.host.textContent).not.toMatch(/cancelled|Stopping/)
})

it('does not close later explicit setup for a native sign-in started outside it', async () => {
  // A sign-in that stopped working stays listed, with its own sign-in outside setup.
  const { m, props, publish, signedIn } = fixture(true, false, false, true, {
    state: 'absent',
    why: 'expired',
    reason: 'The fictional login expired.',
  })
  await settle()
  m.q('native-sign-in').click()
  await settle()
  props.setupRequested = true
  await settle()
  expect(m.all('provider-inline-setup')).toHaveLength(1)
  signedIn()
  publish({ phase: 'signed-in', progress: 'Signed in.', exitCode: 0 })
  await vi.waitFor(() => expect((m.q('setup-check') as HTMLButtonElement).disabled).toBe(false))
  expect(m.all('provider-inline-setup')).toHaveLength(1)
})

it.each(['failed', 'cancelled', 'admission-rejected'] as const)(
  'retires wizard native completion after %s before a late signed-in event',
  async (outcome) => {
    const { m, props, bridge, publish, signedIn, readVersions } = fixture(true)
    props.setupRequested = true
    await settle()
    if (outcome === 'admission-rejected')
      bridge.signIn.mockRejectedValueOnce(new Error('Fictional admission refused.'))
    m.q('setup-sign-in').click()
    await settle()
    if (outcome !== 'admission-rejected') publish({ phase: outcome })
    signedIn()
    publish({ phase: 'signed-in', progress: 'Late sign-in.', exitCode: 0 })
    await settle()
    expect(readVersions).not.toHaveBeenCalled()
    expect(m.all('provider-inline-setup')).toHaveLength(1)
  },
)
