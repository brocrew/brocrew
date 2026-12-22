import { attributedUsageFixtures } from './provider-launch.fixture'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { createModelLists } from '../lib/provider-launch-fixture'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, type Component } from 'vue'
import SettingsScreen, {
  type SettingsTab,
} from '../../src/renderer/src/components/SettingsScreen.vue'
import type {
  ApiKeyStatus,
  AuthState,
  Provider,
  ProviderCapabilityMap,
  ProviderResources,
  ProvidersChangedMessage,
  ProviderUsageReading,
  ProviderVersion,
} from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'

/**
 * # W4.26 · the Providers screen — what is running is sampled only while a person is looking
 *
 * ⚑ **`25cca325`'s cost rule** (`providers-screen-2.md`, *Cost*): `providerResources()` is asked
 * every 5 s **only while the screen is mounted, the window has focus and the page is visible**; the
 * next sample only after the last one answered, so two never overlap; blur, hiding or leaving clears
 * the timer; coming back asks once straight away. ⚑ The CPU fix this follows must not be undone by a
 * screen left open. Its "for landing" names this *the sampling gate*.
 *
 * | § | subject | ⚑ control |
 * |---|---|---|
 * | 1 | the gate: arrival, 5 s, no overlap, blur / hidden / leave, back in front | the same screen in front keeps sampling |
 * | 2 | the change notices: `usage` reads usage again and tells the window; `login` re-checks THAT card | versions are read once a visit |
 *
 * ⚠️ **`document.hasFocus()` and `visibilityState` are the browser's, and a headless runner's are not
 * a person's** — so both are stood in for (a spy and an own property, removed after each test), and
 * the events the screen listens to are dispatched as the window would. ⚑ Timers are faked only for
 * §1 (`setTimeout`/`clearTimeout`, as `a-command-that-has-no-answer.dom.test.ts` does).
 */

const NOW = new Date(2026, 9, 3, 9, 0).getTime()

let focused = true
let visibility: DocumentVisibilityState = 'visible'

beforeEach(() => {
  focused = true
  visibility = 'visible'
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})

afterEach(() => {
  unmountAll()
  vi.useRealTimers()
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
  Reflect.deleteProperty(window, 'api')
})

/** Microtasks and Vue's flushes — no macrotask, so it is safe under faked timers. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve()
    await nextTick()
  }
}

const settled = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
}

const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

function held<T>() {
  let answer!: (value: T) => void
  const promise = new Promise<T>((resolve) => (answer = resolve))
  return { promise, answer }
}

const AVAILABLE = { state: 'available' } as const
const CAPS = {
  claude: { signIn: AVAILABLE, reprovisionAuth: AVAILABLE },
  codex: { signIn: AVAILABLE, reprovisionAuth: AVAILABLE },
} as unknown as ProviderCapabilityMap

const SIGNED_IN: AuthState = { state: 'usable', login: 'account', expiresAt: null }

type Resources = Readonly<Record<Provider, ProviderResources>>
const RESOURCES: Resources = {
  claude: { running: 2, at: NOW, rssBytes: 1.3 * 1024 ** 3, cpuPercent: 34.4 },
  codex: { running: 0, at: NOW, rssBytes: 0, cpuPercent: 0 },
  opencode: { running: 0, at: NOW, rssBytes: 0, cpuPercent: 0 },
}
const VERSIONS: Readonly<Record<Provider, ProviderVersion>> = {
  claude: {
    version: '2.1.287',
    program: {
      standing: 'tested',
      from: 'native-installer',
      path: '/Users/someone/.local/bin/claude',
      version: '2.1.287',
      tested: { oldest: '2.1.280', newest: '2.1.290' },
      said: 'Claude Code 2.1.287, installed with Anthropic’s installer, at /Users/someone/.local/bin/claude.',
      help: { label: 'Installing and updating Claude Code', url: 'https://example.invalid/setup' },
      others: [],
      updatedFrom: null,
      update: { command: 'claude update' },
    },
  },
  codex: { version: null, reason: 'Codex could not be asked for its version just now.' },
  opencode: { version: null, reason: 'OpenCode was not asked.' },
}
const FIVE_HOURS: ProviderUsageReading = {
  window: 'five_hour',
  period: { word: '5-hour', durationMs: 5 * 3_600_000, bucket: false, bucketName: null },
  usedPercent: 12,
  resetsAt: NOW + 2 * 60 * 60 * 1000,
  at: NOW,
}
const USAGE: Readonly<Record<Provider, readonly ProviderUsageReading[]>> = {
  claude: [FIVE_HOURS],
  codex: [],
  opencode: [],
}

const LIST = (provider: Provider): ModelList => ({
  provider,
  notAsked: null,
  standIn: null,
  models: [],
  lastPicked: null,
  startsOn: null,
})

/**
 * ⚑ **The screen over a bridge that counts** — `onProvidersChanged` keeps its listener so a test can
 * speak as the host does, and hands back an unsubscribe that counts too.
 */
function theScreen(
  sample: () => Promise<Resources> = async () => RESOURCES,
  versions: Readonly<Record<Provider, ProviderVersion>> = VERSIONS,
  tab: SettingsTab = 'providers',
) {
  const listeners: ((message: ProvidersChangedMessage) => void)[] = []
  const unsubscribe = vi.fn()
  const runtime = {
    providerConnections: async () => providerConnectionFixtures(),
    providerCatalogue: async () => PROVIDER_DESCRIPTORS,
    providerVersions: vi.fn(async () => versions),
    providerSetup: vi.fn(async () => ({})),
    providerUsage: vi.fn(async () => attributedUsageFixtures(USAGE)),
    providerResources: vi.fn(sample),
    onProvidersChanged: vi.fn((listener: (message: ProvidersChangedMessage) => void) => {
      listeners.push(listener)
      return unsubscribe
    }),
    checkProviderAuth: vi.fn<
      (asked: { provider: Provider; profileId: string }) => Promise<AuthState>
    >(async () => SIGNED_IN),
    apiKeyStatus: vi.fn(async (asked: { provider: Provider }): Promise<ApiKeyStatus> => ({
      provider: asked.provider,
      set: false,
      setAt: null,
      inUse: false,
    })),
  }
  ;(window as unknown as { api: unknown }).api = { runtime }
  const lists = createModelLists(
    () =>
      ({
        modelList: async (asked: { provider: Provider }) => LIST(asked.provider),
        addHandAddedModel: async () => undefined,
        deleteHandAddedModel: async () => undefined,
      }) as never,
  )
  const usageMoved = vi.fn()
  const m = mount(
    SettingsScreen as Component,
    {
      tab,
      capabilities: CAPS,
      warnings: { walls: [], unread: false },
      clock: NOW,
      lists,
      onUsageMoved: usageMoved,
    },
    { width: 1200, height: 1600 },
  )
  const tell = (message: ProvidersChangedMessage): void => {
    for (const listener of listeners) listener(message)
  }
  return { m, runtime, unsubscribe, usageMoved, tell }
}

const card = async (m: Mounted, provider: Provider): Promise<HTMLElement> => {
  const el = m.host.querySelector<HTMLElement>(
    `[data-cy="provider-card"][data-provider="${provider}"]`,
  )
  expect(el, `no card for ${provider}`).not.toBeNull()
  return el!
}
/** The provider's Details sheet, opening it in place of another provider's. */
const details = async (m: Mounted, provider: Provider): Promise<HTMLElement> => {
  const own = await card(m, provider)
  const open = m.host.querySelector<HTMLElement>('[data-cy="provider-details-sheet"]')
  if (open !== null && own.contains(open)) return open
  open?.querySelector<HTMLButtonElement>('[data-cy="close-overlay"]')!.click()
  await flush()
  own.querySelector<HTMLButtonElement>('[data-cy="provider-details"]')!.click()
  await flush()
  return own.querySelector<HTMLElement>('[data-cy="provider-details-sheet"]')!
}
/** Version and what is running are in the Details sheet; the rest is on the card. */
const inCard = async (m: Mounted, provider: Provider, cy: string): Promise<HTMLElement> => {
  const where = /^provider-(version|resources)/.test(cy)
    ? await details(m, provider)
    : await card(m, provider)
  const el = where.querySelector<HTMLElement>(`[data-cy="${cy}"]`)
  expect(el, `no ${cy} on the ${provider} card`).not.toBeNull()
  return el!
}
const running = async (m: Mounted): Promise<string> =>
  text(await inCard(m, 'claude', 'provider-resources-says'))

const leaveTheFront = async (): Promise<void> => {
  focused = false
  window.dispatchEvent(new Event('blur'))
  await flush()
}
const comeBack = async (): Promise<void> => {
  focused = true
  window.dispatchEvent(new Event('focus'))
  await flush()
}

/* ================================================================ §1 · the sampling gate */

/**
 * The minute clocks that keep a reset said as "in 2 h" true: the screen's and one for each card's
 * connections, armed while the screen is mounted, and never a sample.
 */
const MINUTE_CLOCKS = 1 + PROVIDER_DESCRIPTORS.length

describe('§1 · 25cca325 · what is running is sampled only while a person can see the screen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  it('⚑ the control: in front, it samples on arrival, then once every 5 s after each answer', async () => {
    const { m, runtime } = theScreen()
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
    expect(await running(m)).toBe('2 agents running · 1.3 GB memory · 34% CPU')
    expect(text(await inCard(m, 'codex', 'provider-resources-says'))).toBe('No agents running.')

    await vi.advanceTimersByTimeAsync(4_999)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(3)
  })

  it('🔴 two samples never overlap: the next is asked only after the last one answered', async () => {
    const second = held<Resources>()
    let calls = 0
    const { runtime } = theScreen(() => {
      calls += 1
      return calls === 2 ? second.promise : Promise.resolve(RESOURCES)
    })
    await flush()
    await vi.advanceTimersByTimeAsync(5_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(2)
    // ⛔ However long it is out, nothing else is asked…
    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(2)
    // ⛔ …not even by coming back to the front while it is out.
    await leaveTheFront()
    await comeBack()
    expect(runtime.providerResources).toHaveBeenCalledTimes(2)

    second.answer(RESOURCES)
    await flush()
    await vi.advanceTimersByTimeAsync(5_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(3)
  })

  it('🔴 the window leaving the front stops it, says so, and coming back asks at once', async () => {
    const { m, runtime } = theScreen()
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
    // ⚑ The premise: the next sample is armed while the window is in front.
    expect(vi.getTimerCount()).toBe(1 + MINUTE_CLOCKS)

    await leaveTheFront()
    // ⛔ …and leaving takes the armed one away, not only the sample it would ask (3018 M13).
    expect(vi.getTimerCount()).toBe(MINUTE_CLOCKS)
    await vi.advanceTimersByTimeAsync(60_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
    expect(await running(m)).toBe(
      '2 agents running · 1.3 GB memory · 34% CPU · paused while BroCrew isn’t in front',
    )

    await comeBack()
    // ⚑ At once — no timer advanced.
    expect(runtime.providerResources).toHaveBeenCalledTimes(2)
    expect(await running(m)).not.toContain('paused')
    await vi.advanceTimersByTimeAsync(5_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(3)
  })

  it('🔴 a sample answered after the window left the front arms no next one', async () => {
    const first = held<Resources>()
    let calls = 0
    const { runtime } = theScreen(() => {
      calls += 1
      return calls === 1 ? first.promise : Promise.resolve(RESOURCES)
    })
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
    await leaveTheFront()
    first.answer(RESOURCES)
    await flush()
    // ⛔ No timer is armed by an answer that came after the window left (3018 M11).
    expect(vi.getTimerCount()).toBe(MINUTE_CLOCKS)
    await vi.advanceTimersByTimeAsync(60_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
  })

  it('⛔ a hidden page stops it as a blur does', async () => {
    const { runtime } = theScreen()
    await flush()
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(2)
  })

  it('⛔ leaving the screen clears the timer, the listeners and the subscription', async () => {
    const { m, runtime, unsubscribe } = theScreen()
    await flush()
    // The screen's own listener, the window's usage holder while this screen reads it, and each
    // card's connections and their records.
    const subscriptions = 2 + 2 * PROVIDER_DESCRIPTORS.length
    expect(runtime.onProvidersChanged).toHaveBeenCalledTimes(subscriptions)
    m.unmount()
    await vi.advanceTimersByTimeAsync(60_000)
    await flush()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
    // This screen was the holder's only reader, so all of them go.
    expect(unsubscribe).toHaveBeenCalledTimes(subscriptions)
    // ⚑ The window's own events no longer reach it.
    await leaveTheFront()
    await comeBack()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
  })

  it('⚑ arriving while the window is not in front asks nothing, and says when it will', async () => {
    focused = false
    const { m, runtime } = theScreen()
    await flush()
    expect(runtime.providerResources).not.toHaveBeenCalled()
    expect(await running(m)).toBe('Shown while BroCrew is in front.')
    await comeBack()
    expect(runtime.providerResources).toHaveBeenCalledTimes(1)
  })

  it('⚑ a failed sample after a good one says so, instead of showing the old reading as now', async () => {
    let calls = 0
    const { m } = theScreen(async () => {
      calls += 1
      if (calls === 1) return RESOURCES
      throw new Error('ps did not answer within 2 s')
    })
    await flush()
    expect(await running(m)).toBe('2 agents running · 1.3 GB memory · 34% CPU')
    await vi.advanceTimersByTimeAsync(5_000)
    await flush()
    expect(await running(m)).toContain('Couldn’t measure just now:')
    expect(await running(m)).toContain('ps did not answer within 2 s')
    const band = await inCard(m, 'claude', 'provider-band-facts')
    // The old figures leave the band; Details says why.
    expect(band.textContent).not.toContain('2 agents')
    expect(band.textContent).not.toContain('CPU')
  })
})

/* ================================================================ §2 · the notices */

describe('§2 · 25cca325 · the provider’s own change notices redraw the screen', () => {
  it('🔴 a usage notice reads usage again and tells the window to look at the walls', async () => {
    const { m, runtime, usageMoved, tell } = theScreen()
    await settled()
    expect(runtime.providerUsage).toHaveBeenCalledTimes(1)
    expect(m.all('provider-card')).toHaveLength(PROVIDER_DESCRIPTORS.length)
    const checkedBefore = runtime.checkProviderAuth.mock.calls.slice()
    tell({ what: 'usage', provider: 'claude' })
    await settled()
    expect(runtime.providerUsage).toHaveBeenCalledTimes(2)
    expect(usageMoved).toHaveBeenCalledTimes(1)
    // ⛔ A usage notice is not a login notice.
    expect(runtime.checkProviderAuth.mock.calls).toEqual(checkedBefore)
  })

  it('🔴 a login notice re-checks THAT provider’s card — its login and its key — and no other', async () => {
    const { runtime, usageMoved, tell } = theScreen()
    await settled()
    const asked = (provider: Provider) =>
      runtime.checkProviderAuth.mock.calls.filter(([one]) => one.provider === provider).length
    const keyAsked = (provider: Provider) =>
      runtime.apiKeyStatus.mock.calls.filter(([one]) => one.provider === provider).length
    // Every card is on the page, and each connection is asked once.
    const opened = asked('claude')
    expect(opened).toBe(1)
    expect(asked('codex')).toBe(opened)
    const keys = keyAsked('claude')
    expect(keyAsked('codex')).toBe(keys)
    tell({ what: 'login', provider: 'codex' })
    await settled()
    expect([asked('claude'), asked('codex')]).toEqual([opened, opened + 1])
    expect([keyAsked('claude'), keyAsked('codex')]).toEqual([keys, keys + 1])
    // The window's usage holder reads usage again on a login, for every surface at once.
    expect(runtime.providerUsage).toHaveBeenCalledTimes(2)
    expect(usageMoved).not.toHaveBeenCalled()
  })

  it('⚑ versions are read once as the screen opens, and a version that could not be read says why', async () => {
    const { m, runtime, tell } = theScreen()
    await settled()
    tell({ what: 'usage', provider: 'codex' })
    tell({ what: 'login', provider: 'claude' })
    await settled()
    expect(runtime.providerVersions).toHaveBeenCalledTimes(1)
    expect(text(await inCard(m, 'claude', 'provider-version-said'))).toBe(
      'Claude Code 2.1.287, installed with Anthropic’s installer, at /Users/someone/.local/bin/claude.',
    )
    expect(text(await inCard(m, 'codex', 'provider-version-said'))).toBe(
      'Codex could not be asked for its version just now.',
    )
  })

  it('⚑ the Codex card says which program runs — the copy BroCrew carries — with no link to install it', async () => {
    const path = '/Applications/BroBot.app/Contents/Resources/codex/bin/codex'
    const { m } = theScreen(undefined, {
      ...VERSIONS,
      codex: {
        version: '0.160.0',
        program: {
          standing: 'tested',
          from: 'carried',
          path,
          version: '0.160.0',
          tested: null,
          said: `Codex 0.160.0, the copy BroCrew carries, at ${path}.`,
          help: null,
          others: [],
          updatedFrom: null,
          update: null,
        },
      },
    })
    await settled()
    const said = await inCard(m, 'codex', 'provider-version-said')
    expect(text(said)).toBe(`Codex 0.160.0, the copy BroCrew carries, at ${path}.`)
    expect(said.classList.contains('warn')).toBe(false)
    expect(
      (await details(m, 'codex')).querySelector('[data-cy="provider-version-help"]'),
    ).toBeNull()
    // ⚑ …and Claude's, a program a person installed, keeps its link.
    expect(
      (await details(m, 'claude')).querySelector('[data-cy="provider-version-help"]'),
    ).not.toBeNull()
  })

  /** A Claude Code program at this version and standing, with these other copies beside it. */
  const claudeAt = (
    version: string,
    standing: 'tested' | 'newer-than-tested' | 'older-than-tested',
    others: readonly { path: string; version: string }[] = [],
  ): ProviderVersion => ({
    version,
    program: {
      standing,
      from: 'native-installer',
      path: '/Users/someone/.local/bin/claude',
      version,
      tested: { oldest: '2.1.257', newest: '2.1.290' },
      said: `Claude Code ${version}, at /Users/someone/.local/bin/claude.`,
      help: { label: 'Installing and updating Claude Code', url: 'https://example.invalid/setup' },
      others: others.map((copy) => ({
        from: 'homebrew' as const,
        path: copy.path,
        version: copy.version,
        said: `${copy.version}, installed with Homebrew, at ${copy.path}`,
      })),
      updatedFrom: null,
      update: { command: 'claude update' },
    },
  })

  it('⚑ a Claude Code newer than tested draws no warning, and the card stays Ready', async () => {
    const { m } = theScreen(undefined, {
      ...VERSIONS,
      claude: claudeAt('2.1.292', 'newer-than-tested'),
    })
    await settled()
    expect((await inCard(m, 'claude', 'provider-version-said')).classList.contains('warn')).toBe(
      false,
    )
    expect(text(await inCard(m, 'claude', 'connection-status'))).toBe('Ready')
  })

  it('⚑ the control: older than tested is a warning', async () => {
    const { m } = theScreen(undefined, {
      ...VERSIONS,
      claude: claudeAt('2.1.200', 'older-than-tested'),
    })
    await settled()
    expect((await inCard(m, 'claude', 'provider-version-said')).classList.contains('warn')).toBe(
      true,
    )
  })

  it('⚑ the other copies on this computer are listed, each with its version, one click away', async () => {
    const { m } = theScreen(undefined, {
      ...VERSIONS,
      claude: claudeAt('2.1.292', 'newer-than-tested', [
        { path: '/opt/homebrew/bin/claude', version: '2.1.245' },
      ]),
    })
    await settled()
    const others = await inCard(m, 'claude', 'provider-version-others')
    expect(text(others.querySelector('summary') as Element)).toBe('1 other copy found')
    expect([...others.querySelectorAll('[data-cy="provider-version-other"]')].map(text)).toEqual([
      '2.1.245, installed with Homebrew, at /opt/homebrew/bin/claude',
    ])
    // ⚑ …and none is drawn where there is none.
    expect(
      (await details(m, 'codex')).querySelector('[data-cy="provider-version-others"]'),
    ).toBeNull()
  })

  it('⚑ an update that landed is said: Updated to its version, from the one before', async () => {
    const updated = claudeAt('2.1.292', 'newer-than-tested')
    const { m } = theScreen(undefined, {
      ...VERSIONS,
      claude: { ...updated, program: { ...updated.program!, updatedFrom: '2.1.245' } },
    })
    await settled()
    expect(text(await inCard(m, 'claude', 'provider-version-updated'))).toBe(
      'Updated to 2.1.292, from 2.1.245.',
    )
    // ⚑ …and nothing is said where nothing changed.
    expect(
      (await details(m, 'codex')).querySelector('[data-cy="provider-version-updated"]'),
    ).toBeNull()
  })

  it('🔴 Check again reads the program and its version again, so an update shows', async () => {
    let installed = claudeAt('2.1.245', 'older-than-tested')
    const { m, runtime } = theScreen()
    runtime.providerVersions.mockImplementation(async () => ({ ...VERSIONS, claude: installed }))
    await settled()
    const asked = runtime.providerVersions.mock.calls.length
    installed = claudeAt('2.1.292', 'newer-than-tested')
    const checkAgain = [...(await card(m, 'claude')).querySelectorAll('button')].find(
      (button) => text(button) === 'Check again',
    )
    if (checkAgain === undefined) throw new Error('no Check again on the Claude card')
    checkAgain.click()
    await settled()
    expect(runtime.providerVersions.mock.calls.length).toBe(asked + 1)
    expect(text(await inCard(m, 'claude', 'provider-version-said'))).toContain('2.1.292')
  })

  it('🔴 the setup facts are read again with the versions, so a program installed since is named by its path', async () => {
    const { m, runtime } = theScreen()
    await settled()
    expect(runtime.providerSetup).toHaveBeenCalledTimes(1)
    const checkAgain = [...(await card(m, 'claude')).querySelectorAll('button')].find(
      (button) => text(button) === 'Check again',
    )
    if (checkAgain === undefined) throw new Error('no Check again on the Claude card')
    checkAgain.click()
    await settled()
    expect(runtime.providerSetup).toHaveBeenCalledTimes(2)
    expect(runtime.providerVersions).toHaveBeenCalledTimes(2)
  })
})
