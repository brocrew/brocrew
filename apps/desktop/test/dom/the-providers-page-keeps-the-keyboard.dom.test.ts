import { signInFact } from '../../src/renderer/src/composables/useProfileSignIn'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import { afterEach, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, type Component } from 'vue'
import { providerDescriptor } from '@brobot2/shared'
import ProviderCard from '../../src/renderer/src/components/ProviderCard.vue'
import { createProviderAccess } from '../../src/renderer/src/lib/provider-access'
import type { ApiKeyCheck, ApiKeyStatus, AuthState } from '../../src/shared/runtime-ipc'
import type { ProviderSetupBridge, ProviderSetupState } from '../../src/shared/provider-setup'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { mount } from './harness'
import { IDLE_CLAUDE_SETUP } from './claude-setup-state.fixture'
import {
  providerCardReadingProps,
  providerLaunchFixture,
  settleProviderLaunch as settle,
} from './provider-launch.fixture'

providerLaunchFixture()
afterEach(() => document.documentElement.removeAttribute('data-content-scheme'))

const ACCOUNT: AuthState = { state: 'usable', login: 'account', expiresAt: null }

/** Claude's card with the built-in key saved, and one added key beside it. */
/** The program's own sign-in, which a case can move along. */
function programSignIn() {
  let state: ProviderSetupState = IDLE_CLAUDE_SETUP
  const listeners = new Set<(next: ProviderSetupState) => void>()
  const move = (phase: ProviderSetupState['phase']) => {
    state = { ...state, phase }
    for (const one of listeners) one(state)
  }
  const bridge: ProviderSetupBridge = {
    state: async () => state,
    onState: (one) => {
      listeners.add(one)
      return () => listeners.delete(one)
    },
    install: async () => ({ ok: true }),
    signIn: async () => {
      // The main process reports it a moment after the press.
      await new Promise((resolve) => setTimeout(resolve, 0))
      move('signing-in')
      return { ok: true }
    },
    cancel: async () => ({ ok: true }),
  }
  return bridge
}

async function card(width = 1100, subscription = true, listed = true) {
  Object.assign(window.api, { providerSetup: programSignIn() })
  let status: ApiKeyStatus = { provider: 'claude', set: true, setAt: 1, inUse: true }
  const added = {
    ...providerConnectionFixtures().find((row) => row.id === 'claude:api-key')!,
    id: 'claude:fictional-added',
    name: 'Fictional bakery',
  }
  let rows = [...providerConnectionFixtures(), added].filter(
    (row) => listed && row.provider === 'claude' && (subscription || row.id !== 'claude:sign-in'),
  )
  const listeners = new Set<(message: { what: 'connections'; provider: 'claude' }) => void>()
  let held: ((said: ApiKeyCheck) => void) | undefined
  let holdAuth: Promise<void> | undefined
  Object.assign(window.api.runtime, {
    providerConnections: async () => rows,
    apiKeyStatus: async () => status,
    checkProviderAuth: vi.fn(async () => {
      await holdAuth
      return ACCOUNT
    }),
    onProvidersChanged: (one: (message: { what: 'connections'; provider: 'claude' }) => void) => {
      listeners.add(one)
      return () => listeners.delete(one)
    },
    checkApiKey: vi.fn(
      () =>
        new Promise<ApiKeyCheck>((resolve) => {
          held = (said) => {
            status = { ...status, rejected: said.ok ? undefined : true }
            resolve(said)
          }
        }),
    ),
    setApiKey: async () => (status = { ...status, rejected: undefined }),
    addProviderConnection: async (input: { name: string }) => {
      const connection = { ...added, id: 'claude:fictional-new', name: input.name }
      rows = [...rows, connection]
      for (const one of listeners) one({ what: 'connections', provider: 'claude' })
      return { connection }
    },
    // The host stops listing the first key once it has none.
    removeApiKey: async () => {
      rows = rows.filter((row) => row.id !== 'claude:api-key')
      for (const one of listeners) one({ what: 'connections', provider: 'claude' })
      return { provider: 'claude', set: false, setAt: null, inUse: false }
    },
    removeProviderConnection: async (input: { connectionId: string }) => {
      rows = rows.filter((row) => row.id !== input.connectionId)
      for (const one of listeners) one({ what: 'connections', provider: 'claude' })
    },
  })
  const access = createProviderAccess(
    () => 'claude',
    () => {},
    () => window.api.runtime,
    (pair) => signInFact(pair, desktopProviderApi),
  )
  access.keyStatus.value = status
  access.auth.value = ACCOUNT
  const props = {
    provider: 'claude' as const,
    descriptor: providerDescriptor('claude'),
    access,
    readVersions: async () => {},
    capabilities: CAPABILITY_FIXTURE,
    ...providerCardReadingProps([]),
    limit: null,
    limitsRead: true,
    clock: Date.now(),
    version: { version: 'fictional' },
  }
  const component: Component = ProviderCard
  const m = mount(
    defineComponent(() => () => h(component, props)),
    {},
    { width, height: 1400 },
  )
  await settle()
  const pane = (id: string) =>
    m.host.querySelector<HTMLElement>(`[data-cy="provider-connection"][data-connection="${id}"]`)!
  const open = async (name: string) => {
    m.all('connection-row')
      .find((row) => row.textContent?.includes(name))!
      .click()
    await settle()
  }
  const inPane = (id: string, cy: string) =>
    pane(id).querySelector<HTMLButtonElement>(`[data-cy="${cy}"]`)!
  /** Keeps the next sign-in check unanswered until the answer is let go. */
  const holdCheck = () => {
    let answer!: () => void
    holdAuth = new Promise<void>((resolve) => (answer = resolve))
    return answer
  }
  return {
    m,
    access,
    pane,
    open,
    inPane,
    holdCheck,
    release: (said: ApiKeyCheck = { ok: true }) => held?.(said),
  }
}

const press = async (keys: string) => {
  await userEvent.keyboard(keys)
  await settle()
}
const focused = () => document.activeElement as HTMLElement | null

it('Tab goes from Replace key to Rename on the first key', async () => {
  const f = await card()
  await f.open('API key')
  f.inPane('claude:api-key', 'provider-key-replace').focus()
  await settle()
  await press('{Tab}')
  expect(focused()).toBe(f.inPane('claude:api-key', 'connection-edit'))
})

it('the Add connection menu takes the keyboard, moves with the arrows and closes when left', async () => {
  const f = await card()
  f.m.q('connection-add').focus()
  await press('{Enter}')
  const items = [...f.m.host.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')]
  expect(focused()).toBe(items[0])
  await press('{ArrowDown}')
  expect(focused()).toBe(items[1 % items.length])
  await press('{ArrowUp}')
  expect(focused()).toBe(items[0])
  f.m.q('connection-add').focus()
  await press('{ArrowUp}')
  expect(focused()).toBe(items[items.length - 1])
  for (let i = 0; i < items.length; i++) await press('{Tab}')
  expect(f.m.host.querySelector('[role="menu"]')).toBeNull()
})

it.each(['connection-add-api-key', 'connection-add-sign-in'])(
  'Escape from the sheet %s opened gives focus back to Add connection',
  async (item) => {
    const f = await card(1100, item !== 'connection-add-sign-in')
    f.m.q('connection-add').focus()
    await press('{Enter}')
    f.m.q(item).focus()
    await press('{Enter}')
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    await press('{Escape}')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(focused()).toBe(f.m.q('connection-add'))
  },
)

it('a key check gives focus back to the button that asked for it', async () => {
  const f = await card()
  await f.open('API key')
  const check = f.inPane('claude:api-key', 'provider-key-check')
  check.focus()
  await press('{Enter}')
  expect(check.disabled).toBe(true)
  f.release()
  await settle()
  expect(focused()).toBe(check)
})

it('the subscription’s Check again gives focus back once the check answers', async () => {
  const f = await card()
  await f.open('Subscription')
  const check = [...f.pane('claude:sign-in').querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === 'Check again',
  )!
  const answer = f.holdCheck()
  check.focus()
  await press('{Enter}')
  expect(check.disabled).toBe(true)
  answer()
  await settle()
  expect(focused()).toBe(check)
})

it('Sign in keeps focus in its sheet, on the way to cancel it', async () => {
  const f = await card(1100, false)
  f.m.q('connection-add').focus()
  await press('{Enter}')
  f.m.q('connection-add-sign-in').focus()
  await press('{Enter}')
  document.querySelector<HTMLButtonElement>('[data-cy="setup-sign-in"]')!.focus()
  await press('{Enter}')
  expect(focused()?.textContent?.trim()).toBe('Cancel sign-in')
  expect(focused()?.closest('[role="dialog"]')).not.toBeNull()
})

it('removing the first key leaves focus on Add connection once the list is back', async () => {
  const f = await card()
  await f.open('API key')
  f.inPane('claude:api-key', 'provider-key-remove').focus()
  await press('{Enter}')
  await settle()
  expect(f.pane('claude:api-key')).toBeNull()
  expect(focused()).toBe(f.m.q('connection-add'))
})

it.each(['the menu', 'the first-run tile'])(
  'saving a key from %s leaves focus on Add connection',
  async (from) => {
    const menu = from === 'the menu'
    const f = await card(1100, true, menu)
    if (menu) {
      f.m.q('connection-add').focus()
      await press('{Enter}')
    }
    f.m.q('connection-add-api-key').focus()
    await press('{Enter}')
    document.querySelector<HTMLInputElement>('[data-cy="provider-key-input"]')!.focus()
    await press('made-up-key-not-real')
    await press('{Enter}')
    await settle()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(focused()).toBe(f.m.q('connection-add'))
  },
)

it('removing a key leaves focus on Add connection', async () => {
  const f = await card()
  await f.open('Fictional bakery')
  f.inPane('claude:fictional-added', 'provider-key-remove').focus()
  await press('{Enter}')
  expect(f.pane('claude:fictional-added')).toBeNull()
  expect(focused()).toBe(f.m.q('connection-add'))
})

it('a dark theme draws the content’s own controls dark, and a white card light', async () => {
  const f = await card()
  const scheme = () => getComputedStyle(f.m.host.querySelector('[data-chat-theme="light"]')!)
  const content = document.createElement('div')
  content.setAttribute('data-chat-theme', 'light')
  const white = document.createElement('div')
  white.setAttribute('data-on-white', '')
  content.append(white)
  f.m.host.append(content)
  expect(scheme().colorScheme).toBe('light')
  document.documentElement.setAttribute('data-content-scheme', 'dark')
  expect(getComputedStyle(content).colorScheme).toBe('dark')
  expect(getComputedStyle(white).colorScheme).toBe('light')
})

it('a model name keeps its words whole in a narrow pane', async () => {
  const f = await card(700)
  f.m.host.querySelector<HTMLElement>('.pane:not(.away) [data-cy="provider-models-all"]')!.click()
  await vi.waitFor(() => f.m.q('provider-models-sheet'))
  const names = [...f.m.q('provider-models-sheet').querySelectorAll<HTMLElement>('.model-name')]
  expect(names.length).toBeGreaterThan(0)
  const em = parseFloat(getComputedStyle(names[0]!).fontSize)
  expect(names[0]!.getBoundingClientRect().width).toBeGreaterThanOrEqual(8 * em - 1)
})

const keyField = () =>
  document.querySelector<HTMLInputElement>(
    '[data-cy="connection-key-sheet"] input[type="password"]',
  )
const typeAKey = async () => {
  await settle()
  keyField()!.focus()
  await press('fictional-key')
}
const LATER = [
  {
    what: 'the sign-in answers that it no longer works',
    happens: (f: Awaited<ReturnType<typeof card>>) => {
      f.access.auth.value = { state: 'absent', reason: 'Fictional signed out.' }
    },
  },
  {
    what: "the first key's status moves",
    happens: (f: Awaited<ReturnType<typeof card>>) => {
      f.access.keyStatus.value = { provider: 'claude', set: true, setAt: 2, inUse: true }
    },
  },
]

for (const { what, happens } of LATER) {
  it.each([
    ['API key', 'claude:api-key'],
    ['Fictional bakery', 'claude:fictional-added'],
  ])(`Replace key on %s keeps what is typed when ${what}`, async (name, id) => {
    const f = await card()
    await f.open(name)
    f.inPane(id, 'provider-key-replace').click()
    await typeAKey()
    happens(f)
    await settle()
    expect(keyField()?.value).toBe('fictional-key')
  })

  it(`Add connection keeps what is typed when ${what}`, async () => {
    const f = await card()
    f.m.q('connection-add').click()
    await settle()
    f.m.q('connection-add-api-key').click()
    await typeAKey()
    happens(f)
    await settle()
    expect(keyField()?.value).toBe('fictional-key')
  })
}

it('Replace key on a refused key keeps the keyboard, wherever the button stands once it is known', async () => {
  const f = await card()
  await f.open('API key')
  const REFUSED: ApiKeyCheck = { ok: false, rejected: true, reason: 'Fictional.' }
  const button = (cy: string) => f.inPane('claude:api-key', cy)
  const isOnTop = () => button('provider-key-replace').closest('[data-cy="provider-key-wrong"]')
  button('provider-key-check').focus()
  await press('{Enter}')
  f.release(REFUSED)
  await settle()
  expect(focused()).toBe(button('provider-key-check'))
  expect(isOnTop()).not.toBeNull()

  // Refused again, then taken, then from its place at the bottom a refused one once more.
  for (const [from, said] of [
    ['the top', REFUSED],
    ['the top', { ok: true }],
    ['the bottom', REFUSED],
  ] as const) {
    expect(isOnTop() === null).toBe(from === 'the bottom')
    button('provider-key-replace').focus()
    await press('{Enter}')
    f.m.q('provider-key-input').focus()
    await press('sk-fictional{Enter}')
    // Asked of the provider: it says so where the person was.
    expect(isOnTop() === null).toBe(from === 'the bottom')
    expect(button('provider-key-check').textContent?.trim()).toBe('Checking…')
    f.release(said)
    await settle()
    expect(isOnTop() === null).toBe(said.ok)
    expect(focused()).toBe(button('provider-key-replace'))
  }
})
