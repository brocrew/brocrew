import { describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import type { ConnectionView } from '../../src/shared/connection-views'
import { DEFAULT_PROFILE_ID, type AuthState } from '../../src/shared/runtime-ipc'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import { signInFact } from '../../src/renderer/src/composables/useProfileSignIn'
import { observe, ticketFor } from '../../src/renderer/src/lib/sign-in-gesture'
import { connectionKindFixtures, serverKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, mountConnections, settle } from './connections-card.fixture'
import ProgramStandingBadge from '../../src/renderer/src/components/ProgramStandingBadge.vue'
import { mount } from './harness'

connectionsCardCleanUp()

const SERVER: ConnectionView = {
  id: 'codex:fictional-server',
  provider: 'codex',
  kind: 'codex-server',
  name: 'Build box',
  host: 'build-box',
  status: { state: 'unknown', reason: 'Not checked.' },
}
const SUBSCRIPTION: ConnectionView = {
  id: 'codex:sign-in',
  provider: 'codex',
  kind: 'codex-subscription',
  name: 'Subscription',
  status: { state: 'usable', expiresAt: null },
  isDefault: true,
}

/**
 * A Codex page with the subscription and one server, whose checks answer `answer`. What a check
 * learns is the window's, so a server never checked yet needs an id of its own.
 */
function serverPage(answer: () => Promise<AuthState>, server = SERVER) {
  providersBridge()
  const checks = vi.fn(async (input: { connectionId?: string }) =>
    input.connectionId === server.id
      ? answer()
      : ({ state: 'usable', login: 'account', expiresAt: null } as const),
  )
  const removed = vi.fn(async () => undefined)
  Object.assign(window.api.runtime, {
    connectionKinds: async () => [...connectionKindFixtures('codex'), serverKindFixture('codex')],
    connectionViews: async () => [SUBSCRIPTION, server],
    checkProviderAuth: checks,
    removeProviderConnection: removed,
    onProvidersChanged: () => () => {},
  })
  const m = mountConnections(
    'codex',
    {},
    { 'sign-in': () => h('button', { 'data-cy': 'mac-sign-in' }) },
  )
  const pane = () =>
    m.all('provider-connection').find((one) => one.getAttribute('data-connection') === server.id)!
  const inPane = (cy: string) => pane().querySelector<HTMLElement>(`[data-cy=${cy}]`)
  return { m, checks, removed, pane, inPane }
}

const said = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim()

it.each([
  {
    state: 'not signed in',
    answer: {
      state: 'absent',
      server: 'not-signed-in',
      reason: 'Not signed in on the server.',
      command: "ssh -t build-box 'codex login --device-auth'",
    },
    pill: 'Needs attention',
  },
  {
    state: 'needs an admin command',
    answer: {
      state: 'absent',
      server: 'needs-admin',
      reason: 'The server needs one admin command.',
      command: 'sudo loginctl enable-linger fern',
    },
    pill: 'Needs attention',
  },
  {
    state: 'cannot connect',
    answer: {
      state: 'unknown',
      server: 'cannot-connect',
      reason: "Can't reach the server.",
      command: 'ssh build-box',
    },
    pill: "Couldn't check",
  },
  {
    state: 'setup failed',
    answer: {
      state: 'unknown',
      server: 'cannot-connect',
      reason: 'Setup failed: no internet on the server',
    },
    pill: "Couldn't check",
  },
  {
    state: 'disconnected',
    answer: { state: 'unknown', server: 'disconnected', reason: 'Disconnected.' },
    pill: "Couldn't check",
  },
  { state: 'ready', answer: { state: 'usable', login: 'account', expiresAt: null }, pill: 'Ready' },
] as const)(
  'a server that is $state says its line, its command to copy, and what the host offers',
  async ({ answer, pill }) => {
    const { inPane, pane } = serverPage(async () => answer as AuthState)
    await settle()

    expect(said(inPane('connection-status'))).toBe(pill)
    const line = 'reason' in answer ? answer.reason : undefined
    expect(said(inPane('server-line'))).toBe(line)
    const command = 'command' in answer ? answer.command : undefined
    expect(said(inPane('server-command'))).toBe(command)
    expect(inPane('server-copy') !== null).toBe(command !== undefined)
    // The way to the help page is with what the row asks; a row that asks nothing has none.
    expect(inPane('server-help')?.getAttribute('href') ?? null).toBe(
      command === undefined ? null : serverKindFixture('codex').help!.url,
    )
    expect(said(inPane('server-check'))).toBe('Check again')
    expect(said(inPane('connection-edit'))).toBe('Edit')
    expect(said(inPane('server-remove'))).toBe('Remove')
    for (const mac of ['mac-sign-in', 'provider-key-replace', 'provider-key']) {
      expect(inPane(mac), `a server row has no ${mac}`).toBeNull()
    }
    expect(pane().textContent).not.toContain('Sign out')
  },
)

it('the first check of a server says it is setting up, with only Remove to press until it answers', async () => {
  let answer: (said: AuthState) => void = () => {}
  const { inPane } = serverPage(() => new Promise((resolve) => (answer = resolve)), {
    ...SERVER,
    id: 'codex:fictional-server-just-added',
  })
  await settle()
  expect(said(inPane('server-line'))).toBe('Setting up on the server…')
  for (const action of ['server-check', 'connection-edit']) {
    expect(inPane(action), `${action} while setting up`).toBeNull()
  }
  expect(said(inPane('server-remove'))).toBe('Remove')

  answer({ state: 'usable', login: 'account', expiresAt: null })
  await settle()
  expect(inPane('server-line')).toBeNull()
  expect(said(inPane('connection-status'))).toBe('Ready')
  expect(said(inPane('connection-edit'))).toBe('Edit')
})

it('a server removed while it is set up is set up afresh when added again', async () => {
  providersBridge()
  const server = { ...SERVER, id: 'codex:fictional-server-removed-mid-set-up' }
  let there = true
  const listeners = new Set<(message: { what: string; provider: string }) => void>()
  const listChanged = () => {
    for (const heard of listeners) heard({ what: 'connections', provider: 'codex' })
  }
  const answers: ((said: AuthState) => void)[] = []
  const checks = vi.fn((input: { connectionId?: string }) =>
    input.connectionId === server.id
      ? new Promise<AuthState>((resolve) => answers.push(resolve))
      : Promise.resolve({ state: 'usable', login: 'account', expiresAt: null } as const),
  )
  Object.assign(window.api.runtime, {
    connectionKinds: async () => [...connectionKindFixtures('codex'), serverKindFixture('codex')],
    connectionViews: async () => (there ? [SUBSCRIPTION, server] : [SUBSCRIPTION]),
    checkProviderAuth: checks,
    removeProviderConnection: async () => {
      there = false
      listChanged()
    },
    onProvidersChanged: (heard: (message: { what: string; provider: string }) => void) => {
      listeners.add(heard)
      return () => listeners.delete(heard)
    },
  })
  const m = mountConnections('codex')
  const inPane = (cy: string) =>
    m
      .all('provider-connection')
      .find((one) => one.getAttribute('data-connection') === server.id)
      ?.querySelector<HTMLElement>(`[data-cy=${cy}]`) ?? null
  await settle()
  inPane('server-remove')!.click()
  await settle()
  inPane('server-remove-confirm')!.click()
  await settle()
  expect(inPane('connection-status')).toBeNull()
  // A read of the removed connection, as of its model list, writes what it was answered.
  const fact = signInFact(
    { provider: 'codex', profileId: DEFAULT_PROFILE_ID, connectionId: server.id },
    desktopProviderApi,
  )
  observe(fact, ticketFor(fact), {
    state: 'unknown',
    server: 'cannot-connect',
    reason: 'This connection was removed.',
  })

  there = true
  listChanged()
  await settle()
  expect(answers).toHaveLength(2)
  expect(said(inPane('server-line'))).toBe('Setting up on the server…')
  // The check of the removed connection answers late and is not taken for the new one.
  answers[0]!({ state: 'unknown', server: 'cannot-connect', reason: 'This was removed.' })
  await settle()
  expect(said(inPane('server-line'))).toBe('Setting up on the server…')
  expect(said(inPane('connection-status'))).toBe('Checking…')

  answers[1]!({ state: 'usable', login: 'account', expiresAt: null })
  await settle()
  expect(said(inPane('connection-status'))).toBe('Ready')
  expect(inPane('server-line')).toBeNull()
})

it('a check that fails says so in one line, with why behind Details, and can be asked again', async () => {
  const { inPane } = serverPage(
    async () => {
      throw new Error('fictional failure on the way to the host')
    },
    { ...SERVER, id: 'codex:fictional-server-check-fails' },
  )
  await settle()
  expect(said(inPane('connection-status'))).toBe("Couldn't check")
  expect(said(inPane('server-line'))).toBe("Couldn't check the server. Try again.")
  expect(inPane('error-details-text')?.textContent).toContain('fictional failure on the way')
  expect(said(inPane('server-check'))).toBe('Check again')
})

it.each([
  { hint: undefined, line: "Can't connect to Build box." },
  { hint: 'Allow it in Settings.', line: "Can't connect to Build box. Allow it in Settings." },
])(
  'a server whose link fails is named, with ssh’s own line behind Details ($hint)',
  async ({ hint, line }) => {
    const reason = 'ssh: connect to host 192.0.2.7 port 22: Connection timed out'
    const { inPane } = serverPage(async () => ({
      state: 'unknown',
      server: 'cannot-connect',
      reason,
      command: 'ssh build-box',
      linkFailed: true,
      ...(hint === undefined ? {} : { hint }),
    }))
    await settle()
    expect(said(inPane('server-line'))).toBe(line)
    expect((inPane('error-details') as HTMLDetailsElement).open).toBe(false)
    expect(inPane('error-details-text')?.textContent).toBe(reason)
    expect(said(inPane('server-command'))).toBe('ssh build-box')
    expect(said(inPane('server-check'))).toBe('Check again')
  },
)

it('a server whose setup fails says why in one line, with what it printed behind Details', async () => {
  const { inPane } = serverPage(async () => ({
    state: 'unknown',
    server: 'cannot-connect',
    reason: "The server's disk is full. Free some space, then check again.",
    printed: 'tar: write error: No space left on device',
  }))
  await settle()
  expect(said(inPane('server-line'))).toBe(
    "The server's disk is full. Free some space, then check again.",
  )
  expect((inPane('error-details') as HTMLDetailsElement).open).toBe(false)
  expect(inPane('error-details-text')?.textContent).toBe(
    'tar: write error: No space left on device',
  )
  expect(said(inPane('server-check'))).toBe('Check again')
})

it('Check again asks the host about that server, as a press', async () => {
  const { checks, inPane } = serverPage(async () => ({
    state: 'unknown',
    server: 'cannot-connect',
    reason: "Can't reach the server.",
    command: 'ssh build-box',
  }))
  await settle()
  checks.mockClear()
  inPane('server-check')!.click()
  await settle()
  expect(checks).toHaveBeenCalledWith(
    expect.objectContaining({ provider: 'codex', connectionId: SERVER.id, probe: true }),
  )
})

const away = { state: 'unknown', server: 'disconnected', reason: 'Disconnected.' } as const
const ready = { state: 'usable', login: 'account', expiresAt: null } as const
it.each([
  { from: 'said', to: 'said', before: away, after: away },
  { from: 'said', to: 'the actions', before: away, after: ready },
  { from: 'the actions', to: 'said', before: ready, after: away },
])('the keyboard stays on Check again, from $from to $to', async ({ before, after }) => {
  let now: AuthState = before
  let answered = Promise.resolve()
  let answer: () => void = () => {}
  const { m, pane, inPane } = serverPage(() => answered.then(() => now))
  await settle()
  m.all('connection-row')[1]!.click()
  await settle()
  const inView = () =>
    [...pane().querySelectorAll<HTMLButtonElement>('[data-cy=server-check]')].filter((one) =>
      one.checkVisibility(),
    )
  expect(inView()).toHaveLength(1)
  now = after
  answered = new Promise((resolve) => (answer = resolve))
  const pressed = inView()[0]!
  pressed.focus()
  expect(document.activeElement).toBe(pressed)
  pressed.click()
  // Switched off, the button loses focus with the next frame.
  await vi.waitFor(() => expect(document.activeElement).toBe(document.body))
  answer()
  await settle()
  expect(said(inPane('connection-status'))).toBe(after === ready ? 'Ready' : "Couldn't check")
  expect(inView()).toEqual([document.activeElement])
})

it('a disconnected server recovers when Check again finds it', async () => {
  let linkUp = false
  const { inPane } = serverPage(async () =>
    linkUp
      ? { state: 'usable', login: 'account', expiresAt: null }
      : { state: 'unknown', server: 'disconnected', reason: 'Disconnected.' },
  )
  await settle()
  expect(said(inPane('server-line'))).toBe('Disconnected.')
  linkUp = true
  inPane('server-check')!.click()
  await settle()
  expect(inPane('server-line')).toBeNull()
  expect(said(inPane('connection-status'))).toBe('Ready')
})

it('Remove asks first, in the server words, and removes it the way any connection goes', async () => {
  const { removed, inPane } = serverPage(async () => ({
    state: 'usable',
    login: 'account',
    expiresAt: null,
  }))
  await settle()
  inPane('server-remove')!.click()
  await settle()
  expect(said(inPane('server-remove-confirmation'))).toContain(
    'Remove this server? Its conversations stop until you add it again with the same address.',
  )
  inPane('server-remove-cancel')!.click()
  await settle()
  expect(removed).not.toHaveBeenCalled()
  expect(inPane('server-remove-confirmation')).toBeNull()

  inPane('server-remove')!.click()
  await settle()
  inPane('server-remove-confirm')!.click()
  await settle()
  expect(removed).toHaveBeenCalledWith({ provider: 'codex', connectionId: SERVER.id })
})

it('a remove that fails says so in one line, with why behind Details', async () => {
  const { removed, inPane } = serverPage(async () => ({
    state: 'usable',
    login: 'account',
    expiresAt: null,
  }))
  removed.mockRejectedValueOnce(new Error('fictional refusal from the host'))
  await settle()
  inPane('server-remove')!.click()
  await settle()
  inPane('server-remove-confirm')!.click()
  await settle()
  expect(said(inPane('server-remove-said'))).toBe("Couldn't remove the server. Try again.")
  expect(inPane('error-details-text')?.textContent).toContain('fictional refusal from the host')
})

it('Add connection offers Remote server beside the other kinds, with its rows drawn', async () => {
  const { m, inPane } = serverPage(async () => ({
    state: 'usable',
    login: 'account',
    expiresAt: null,
  }))
  await settle()
  expect(said(inPane('server-check'))).toBe('Check again')
  m.q('connection-add').click()
  await settle()
  expect(document.querySelector('[data-cy=connection-add-codex-server]')).not.toBeNull()
  expect(document.querySelector('[data-cy=connection-add-api-key]')).not.toBeNull()
})

it.each([
  { version: '2.1.200', standing: 'older-than-tested', pill: 'Ready' },
  { version: '2.1.270', standing: 'tested', pill: 'Ready' },
] as const)(
  'a server says its program’s version $version with the badge this Mac’s program uses',
  async ({ version, standing, pill }) => {
    const { inPane } = serverPage(async () => ({
      state: 'usable',
      login: 'account',
      expiresAt: null,
      serverProgram: { version, standing },
    }))
    await settle()
    expect(said(inPane('connection-status'))).toBe(pill)
    const program = inPane('server-program')
    expect(said(program?.querySelector('dt') ?? null)).toBe('Version')
    expect(said(program?.querySelector('dd') ?? null)).toContain(version)
    // The same component as the provider card's band and Version part draws it.
    const local = mount(ProgramStandingBadge, { standing }).host.firstElementChild!
    const badge = program?.querySelector('dd > span')
    expect([badge?.className, said(badge ?? null)]).toEqual([local.className, said(local)])
  },
)

it('a server that says no version shows no version line', async () => {
  const { inPane } = serverPage(async () => ({
    state: 'usable',
    login: 'account',
    expiresAt: null,
  }))
  await settle()
  expect(said(inPane('connection-status'))).toBe('Ready')
  expect(inPane('server-program')).toBeNull()
})

describe('its address is changed where its name is', () => {
  async function changedTo(address: string, answers: readonly unknown[]) {
    const page = serverPage(async () => ({ state: 'usable', login: 'account', expiresAt: null }))
    const updated = vi.fn()
    for (const answer of answers) updated.mockResolvedValueOnce(answer)
    window.api.runtime.updateProviderConnection = updated
    await settle()
    page.inPane('connection-edit')!.click()
    await settle()
    const inEditor = <T extends HTMLElement>(cy: string) =>
      document.querySelector<T>(`[data-cy=connection-editor] [data-cy=${cy}]`)
    const field = inEditor<HTMLInputElement>('connection-field-host')!
    expect(field.value).toBe(SERVER.host)
    field.value = address
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const press = async (cy: string) => {
      inEditor(cy)!.click()
      await settle()
    }
    await press('connection-save')
    return { ...page, updated, inEditor, press, field }
  }
  const saved = {
    id: SERVER.id,
    provider: SERVER.provider,
    name: SERVER.name,
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    sshHost: 'new-box',
    enabled: true,
  }

  it('shows the new address and checks it again', async () => {
    const { updated, inEditor, pane, checks } = await changedTo('new-box', [saved])
    expect(updated).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ connectionId: SERVER.id, fields: { host: 'new-box' } }),
    )
    expect(inEditor('connection-field-host')).toBeNull()
    expect(pane().textContent).toContain('new-box')
    expect(checks.mock.calls.filter(([one]) => one.connectionId === SERVER.id)).toHaveLength(2)
  })

  it('says so when its conversations are not there, and saves only when asked to use it anyway', async () => {
    const { updated, inEditor, press, field } = await changedTo('other-box', [
      { notMoved: 'nothing-there' },
      { notMoved: 'nothing-there' },
      { ...saved, sshHost: 'other-box' },
    ])
    expect(said(inEditor('connection-nothing-there'))).toBe(
      "This server has none of this connection's conversations or memory. If you use it, earlier conversations can't go on until you change the address back.",
    )
    expect(inEditor('connection-save')).toBeNull()

    await press('connection-back')
    expect(inEditor('connection-nothing-there')).toBeNull()
    expect(field.disabled).toBe(false)
    expect(updated).toHaveBeenCalledOnce()

    await press('connection-save')
    await press('connection-anyway')
    expect(updated).toHaveBeenLastCalledWith(
      expect.objectContaining({ fields: { host: 'other-box' }, anyway: true }),
    )
    expect(inEditor('connection-field-host')).toBeNull()
  })

  it('keeps the old address while an agent works there', async () => {
    const { inEditor } = await changedTo('other-box', [{ notMoved: 'agents-working' }])
    expect(said(inEditor('connection-agents-working'))).toBe(
      'An agent is still working on the old server. Wait for it, or stop it first.',
    )
    expect(inEditor('connection-anyway')).toBeNull()
    expect(inEditor('connection-save')).not.toBeNull()
  })

  it('keeps the old address when the new server cannot be reached', async () => {
    const { inEditor, field } = await changedTo('gone-box', [
      { notMoved: 'not-reached', reason: 'ssh: no route' },
    ])
    expect(said(inEditor('connection-not-reached'))).toBe(
      "Couldn't reach this server. Nothing was changed.",
    )
    expect(field.disabled).toBe(false)
    expect(inEditor('connection-save')).not.toBeNull()
  })
})
