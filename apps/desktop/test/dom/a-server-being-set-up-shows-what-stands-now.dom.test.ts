import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import type { ConnectionView } from '../../src/shared/connection-views'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import type { AuthState, Provider, RuntimeBridge } from '../../src/shared/runtime-ipc'
import {
  connectionKindFixtures,
  connectionViewFixtures,
  serverKindFixture,
} from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { mount, windowCleanup } from './harness'

afterEach(windowCleanup())

/** The window a first try is made in; Settings has what the rail and title bar leave of it. */
const WINDOW = { width: 1280, height: 820 }
const SETTINGS = { width: WINDOW.width - 252, height: WINDOW.height - 32 }

const HOST_KEY: AuthState = {
  state: 'unknown',
  server: 'cannot-connect',
  reason: 'Host key verification failed.',
  command: 'ssh build-box',
  linkFailed: true,
}
const NEEDS_ADMIN: AuthState = {
  state: 'absent',
  server: 'needs-admin',
  reason: 'The server needs one admin command.',
  command: 'sudo loginctl enable-linger fern',
}
const NOT_SIGNED_IN: AuthState = {
  state: 'absent',
  server: 'not-signed-in',
  reason: 'Not signed in on the server.',
  command: "ssh -t build-box 'codex login --device-auth'",
}

/**
 * Codex's page with its subscription and one server, opened on the server. The server's checks
 * answer `answer`, and its model list is refused as it is before Codex is on the server. What a
 * check learns is the window's, so each case names a server of its own.
 */
async function codexWithServer(id: string, answer: () => Promise<AuthState>) {
  await page.viewport(WINDOW.width, WINDOW.height)
  providersBridge()
  const runtime = window.api.runtime
  const own = { check: runtime.checkProviderAuth, models: runtime.modelList }
  const server: ConnectionView = {
    id,
    provider: 'codex',
    kind: 'codex-server',
    name: 'Build box',
    host: 'build-box',
    status: { state: 'unknown', reason: 'Not checked.' },
  }
  const refused: ModelList = {
    provider: 'codex',
    notAsked: { ok: false, reason: 'refused', detail: 'Fictional: Codex is not on the server.' },
    standIn: null,
    lastPicked: null,
    startsOn: null,
    models: [],
  }
  Object.assign(runtime, {
    connectionKinds: async (provider: Provider) =>
      provider === 'codex'
        ? [...connectionKindFixtures(provider), serverKindFixture(provider)]
        : connectionKindFixtures(provider),
    connectionViews: async (provider: Provider) => [
      ...(await connectionViewFixtures(runtime as never, provider)),
      ...(provider === 'codex' ? [server] : []),
    ],
    checkProviderAuth: (input: Parameters<RuntimeBridge['checkProviderAuth']>[0]) =>
      input.connectionId === id ? answer() : own.check(input),
    modelList: async (input: Parameters<RuntimeBridge['modelList']>[0]) =>
      input.connectionId === id ? refused : own.models(input),
  })
  const m = mount(
    SettingsScreen,
    { capabilities: null, warnings: null, clock: Date.now() },
    SETTINGS,
  )
  await vi.waitFor(() => expect(m.all('provider-tile-codex')).toHaveLength(1))
  m.q('provider-tile-codex').click()
  const pane = () =>
    m.all('provider-connection').find((one) => one.getAttribute('data-connection') === id)
  await vi.waitFor(() => expect(pane()).toBeDefined())
  m.all('connection-row')
    .find((row) => row.textContent?.includes('Build box'))!
    .click()
  await vi.waitFor(() => expect(pane()!.classList.contains('away')).toBe(false))
  const inPane = (cy: string) => pane()!.querySelector<HTMLElement>(`[data-cy="${cy}"]`)
  return { m, pane, inPane }
}

const said = (element: Element | null) => element?.textContent?.trim()

it('shows why a server could not be checked, what to run, and Check again, without scrolling', async () => {
  const { m, inPane } = await codexWithServer(
    'codex:fictional-server-host-key',
    async () => HOST_KEY,
  )
  await vi.waitFor(() => expect(said(inPane('server-command'))).toBe('ssh build-box'))
  expect(said(inPane('connection-status'))).toBe("Couldn't check")
  expect(said(inPane('server-line'))).toBe("Can't connect to Build box.")

  // Right after the status, before the models.
  const models = inPane('provider-models')!
  for (const cy of ['server-line', 'server-command', 'server-copy', 'server-check']) {
    expect(
      inPane(cy)!.compareDocumentPosition(models) & Node.DOCUMENT_POSITION_FOLLOWING,
      `${cy} comes before the models`,
    ).toBeTruthy()
  }
  // In view as the page first stands.
  const surface = m.q('providers-screen')
  expect(surface.scrollTop).toBe(0)
  const seen = Math.min(
    surface.getBoundingClientRect().bottom,
    m.host.getBoundingClientRect().bottom,
  )
  for (const cy of ['server-line', 'server-command', 'server-copy', 'server-check']) {
    expect(inPane(cy)!.getBoundingClientRect().bottom, `${cy} is in view`).toBeLessThanOrEqual(seen)
  }
})

it("clears the last check's error as soon as Check again starts, before it answers", async () => {
  let next: Promise<AuthState> = Promise.resolve(HOST_KEY)
  const { pane, inPane } = await codexWithServer('codex:fictional-server-checked-again', () => next)
  await vi.waitFor(() => expect(said(inPane('server-line'))).toBe("Can't connect to Build box."))

  let answer: (state: AuthState) => void = () => {}
  next = new Promise((resolve) => (answer = resolve))
  inPane('server-check')!.click()
  await vi.waitFor(() => expect(said(inPane('server-check'))).toBe('Checking…'))
  expect(pane()!.textContent).not.toContain('Host key verification failed.')
  expect(inPane('server-command')).toBeNull()

  answer(NOT_SIGNED_IN)
  await vi.waitFor(() => expect(said(inPane('server-line'))).toBe('Not signed in on the server.'))
  expect(said(inPane('server-command'))).toBe(NOT_SIGNED_IN.command)
})

it('warns of no model list while the server is still being set up', async () => {
  let next: Promise<AuthState> = Promise.resolve(NEEDS_ADMIN)
  const { inPane } = await codexWithServer('codex:fictional-server-being-set-up', () => next)
  const noWarning = () => {
    const models = inPane('provider-models')!
    expect(models.textContent).not.toContain("Couldn't load")
    expect(models.querySelector('.warn')).toBeNull()
    const buttons = [...models.querySelectorAll('button')].map((button) => said(button))
    expect(buttons).not.toContain('Try again')
  }

  // The admin step.
  await vi.waitFor(() =>
    expect(said(inPane('server-line'))).toBe('The server needs one admin command.'),
  )
  await vi.waitFor(() => expect(inPane('provider-models-said')).not.toBeNull())
  noWarning()

  // The sign-in step, after Check again.
  next = Promise.resolve(NOT_SIGNED_IN)
  inPane('server-check')!.click()
  await vi.waitFor(() => expect(said(inPane('server-line'))).toBe('Not signed in on the server.'))
  await vi.waitFor(() => expect(inPane('provider-models-said')).not.toBeNull())
  noWarning()
})
