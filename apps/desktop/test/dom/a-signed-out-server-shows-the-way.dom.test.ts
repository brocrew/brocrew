import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { nextTick, reactive, type Component } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { forgetProfileSignIns } from '../../src/renderer/src/composables/useProfileSignIn'
import { applyEvent } from '../../src/renderer/src/lib/transcript'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { AuthState } from '../../src/shared/runtime-ipc'
import type { LaunchRefusal } from '../../src/shared/runtime-ipc-parts/launch-vocabulary'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { answerTheCatalogue } from './answered-catalogue'
import { META, mount, paneProps, record, unmountAll } from './harness'

type Provider = 'claude' | 'codex'
const usable: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const signedOut: AuthState = {
  state: 'absent',
  reason: 'Not signed in on this server.',
  server: 'not-signed-in',
  command: 'ssh -t fir-box fictional login',
}
const COULD_NOT_START = 'This profile has no fictional sign-in yet.'

const settled = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
  }
}

beforeAll(async () => {
  await answerTheCatalogue()
})
afterEach(() => {
  unmountAll()
  forgetProfileSignIns()
})

async function conversation(
  provider: Provider,
  standing: AuthState,
  of: { events?: TranscriptEvent[]; error?: string; refusedAs?: LaunchRefusal; onAKey?: true },
) {
  const server: ProviderConnection = {
    id: 'fir-box',
    provider,
    name: 'Fir box',
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    sshHost: 'fir-box',
    enabled: true,
  }
  const key = providerConnectionFixtures().find(({ id }) => id === `${provider}:api-key`)!
  const runsOn = of.onAKey ? key : server
  const check = vi.fn<(input: { connectionId?: string; probe?: true }) => Promise<AuthState>>(
    async () => standing,
  )
  ;(window as unknown as { api: unknown }).api = {
    runtime: { checkProviderAuth: check, providerConnections: async () => [server, key] },
  }
  const reading = reactive(record(of.events ?? []))
  reading.meta = { ...META, provider, connectionId: runsOn.id, ref: { ...META.ref!, provider } }
  reading.error = of.error ?? null
  reading.errorRefusedAs = of.refusedAs ?? null
  const open = async () => {
    const view = mount(
      ConversationPane as Component,
      paneProps({ record: reading, capabilities: CAPABILITY_FIXTURE }),
      { width: 1200, height: 900 },
    )
    await settled()
    return view
  }
  return { view: await open(), check, open, reading }
}

const failedInItsTurn: TranscriptEvent[] = [
  { type: 'user_turn', text: 'Read the fictional menu.' },
  {
    type: 'error',
    message: 'Fictional: not logged in.',
    fatal: true,
    cause: 'auth_stale',
    presentation: { message: 'Fictional: not logged in.', providersWords: true },
  },
  { type: 'turn', state: 'failed', loginRefused: true, wordOf: 'this-app' },
]

it.each([
  {
    provider: 'codex' as const,
    when: 'before its turn',
    of: { error: COULD_NOT_START, refusedAs: 'sign-in' as const },
  },
  { provider: 'claude' as const, when: 'in its turn', of: { events: failedInItsTurn } },
])(
  'a $provider message refused $when, because its server is signed out, shows how to sign in there',
  async ({ provider, of }) => {
    const { view, check } = await conversation(provider, signedOut, of)
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ connectionId: 'fir-box' }))
    const box = view.q('pane-server-sign-in')
    expect(box.querySelector('[data-cy="server-line"]')?.textContent).toBe(
      'Not signed in on this server.',
    )
    expect(box.querySelector('[data-cy="server-command"]')?.textContent).toBe(
      'ssh -t fir-box fictional login',
    )
    expect(box.querySelector('[data-cy="server-copy"]')).not.toBeNull()
    expect(view.all('session-error')).toHaveLength(0)
    expect(view.host.innerText).not.toContain('turn failed')
    // This computer's sign-in can't help there.
    expect(view.all('sign-in-panel')).toHaveLength(0)

    let answer!: (standing: AuthState) => void
    check.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    box.querySelector<HTMLElement>('[data-cy="server-check"]')!.click()
    await settled()
    // While it is asked again the button says so; what was said is old, the refusal too.
    const shown = (cy: string) => view.all(cy).filter((one) => one.checkVisibility())
    expect(shown('server-check').map((one) => one.textContent?.trim())).toEqual(['Checking…'])
    expect(shown('server-line')).toHaveLength(0)
    expect(view.all('session-error')).toHaveLength(0)
    answer(usable)
    await settled()
    expect(check).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectionId: 'fir-box', probe: true }),
    )
    expect(view.all('pane-server-sign-in')).toHaveLength(0)
    expect(view.all('session-error')).toHaveLength(0)
  },
)

const serverRefusal: TranscriptEvent = {
  type: 'error',
  message: 'Fictional 401.',
  fatal: true,
  cause: 'auth',
  onAServer: true,
  presentation: {
    message: 'The sign-in on this server was refused. Settings → Providers shows how to sign in.',
  },
}

it.each([
  { provider: 'claude' as const, reason: 'Not signed in on this server.' },
  { provider: 'codex' as const, reason: 'The sign-in on this server was refused.' },
])(
  'a $provider server refusal gives one repair instruction when the sign-in command is available',
  async ({ provider, reason }) => {
    const { view, check } = await conversation(
      provider,
      { ...signedOut, reason },
      {
        events: [failedInItsTurn[0]!, serverRefusal, failedInItsTurn[2]!],
      },
    )
    expect(view.all('server-command')).toHaveLength(1)
    expect(view.all('server-line').map((line) => line.textContent?.trim())).toEqual([reason])
    expect(view.host.innerText.split(reason)).toHaveLength(2)
    expect(view.host.innerText).not.toContain('Settings → Providers')

    let finishCheck!: (standing: AuthState) => void
    check.mockImplementationOnce(() => new Promise((resolve) => (finishCheck = resolve)))
    view.q('server-check').click()
    await settled()
    expect(view.all('server-command')).toHaveLength(0)
    expect(view.host.innerText).toContain('Settings → Providers shows how to sign in.')
    finishCheck({ ...signedOut, reason })
    await settled()
    expect(view.all('server-command')).toHaveLength(1)
    expect(view.host.innerText).not.toContain('Settings → Providers')
  },
)

it('a first refusal is said before its turn ends, and the server is asked again once it has', async () => {
  const [sent, refused, over] = failedInItsTurn
  const { view, check, reading } = await conversation('codex', usable, {
    events: [sent!, { type: 'status', state: 'working' }, refused!],
  })
  expect(view.all('pane-server-sign-in')).toHaveLength(0)
  check.mockResolvedValue(signedOut)
  applyEvent(reading.control, over!)
  applyEvent(reading.control, { type: 'status', state: 'idle' })
  await settled()
  expect(view.all('pane-server-sign-in')).toHaveLength(1)
})

it('the line for a message that waits for a sign-in there shows the way, and asks once', async () => {
  const waits: TranscriptEvent = {
    type: 'error',
    message: COULD_NOT_START,
    fatal: false,
    cause: 'auth',
    onAServer: true,
    presentation: {
      message: 'Sign in on its server, then check again.',
      repeat: 'same-message-once',
    },
  }
  const { view, check, reading } = await conversation('codex', signedOut, { events: [waits] })
  expect(view.all('pane-server-sign-in')).toHaveLength(1)
  // Refused once more after a check, it must not have the server asked again by itself.
  const asked = check.mock.calls.length
  applyEvent(reading.control, waits)
  await settled()
  expect(check).toHaveBeenCalledTimes(asked)
  expect(view.host.innerText).not.toContain('then check again.')
  expect(view.all('server-command')).toHaveLength(1)
})

const outOfReach: AuthState = { state: 'unknown', reason: 'Fictional: no answer.' }

it('a refusal still shows how to proceed when the server cannot supply the command', async () => {
  const { view } = await conversation('claude', outOfReach, {
    events: [failedInItsTurn[0]!, serverRefusal, failedInItsTurn[2]!],
  })
  expect(view.all('server-command')).toHaveLength(0)
  expect(view.host.innerText).toContain('Settings → Providers shows how to sign in.')
})

it('coming back, nothing is shown before the server has answered', async () => {
  const { view, check, open } = await conversation('codex', signedOut, {
    error: COULD_NOT_START,
    refusedAs: 'sign-in',
  })
  expect(view.all('pane-server-sign-in')).toHaveLength(1)
  unmountAll()
  check.mockImplementation(() => new Promise(() => {}))
  const back = await open()
  expect(back.all('pane-server-sign-in')).toHaveLength(0)
  expect(back.all('session-error')).toHaveLength(0)
})

it.each([
  { found: 'signed in meanwhile', standing: usable, says: [] },
  { found: 'out of reach', standing: outOfReach, says: ["Couldn't check the server. Try again."] },
])('coming back to a refused message whose server is $found', async ({ standing, says }) => {
  const { view } = await conversation('codex', standing, {
    error: COULD_NOT_START,
    refusedAs: 'sign-in',
  })
  expect(view.all('server-line').map((one) => one.textContent?.trim())).toEqual(says)
  expect(view.all('server-check')).toHaveLength(says.length)
  // The refusal named a missing sign-in, which nobody knows now.
  expect(view.all('session-error')).toHaveLength(0)
})

it.each([
  { refusedAs: 'sign-in', found: 'refused', standing: { state: 'absent', reason: 'No.' }, said: 1 },
  { refusedAs: 'sign-in', found: 'usable', standing: usable, said: 0 },
  // An Ollama, say, that is still off, or running by now.
  { refusedAs: 'connection', found: 'out of reach', standing: outOfReach, said: 1 },
  { refusedAs: 'connection', found: 'usable', standing: usable, said: 0 },
] as const)(
  'coming back to a message its own connection refused ($refusedAs), now $found',
  async ({ refusedAs, standing, said }) => {
    const { view, check } = await conversation('codex', standing, {
      error: 'The fictional connection can’t be used.',
      refusedAs,
      onAKey: true,
    })
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ connectionId: 'codex:api-key' }))
    expect(view.all('session-error')).toHaveLength(said)
    expect(view.all('sign-in-panel')).toHaveLength(0)
  },
)

it('a server that can’t be reached any more says so, and the way on stays', async () => {
  const { view, check } = await conversation('codex', signedOut, {
    error: COULD_NOT_START,
    refusedAs: 'sign-in',
  })
  check.mockImplementation(async () => outOfReach)
  view.q('server-check').click()
  await settled()
  expect(view.q('server-line').textContent).toContain("Couldn't check the server.")
  expect(view.all('session-error')).toHaveLength(0)
  check.mockImplementation(async () => usable)
  view.q('server-check').click()
  await settled()
  expect(view.all('pane-server-sign-in')).toHaveLength(0)
  expect(view.all('session-error')).toHaveLength(0)
})

it.each([
  { server: 'signed-in', standing: usable },
  { server: 'signed-out', standing: signedOut },
])('another failure on a $server server keeps its own words', async ({ standing }) => {
  const { view, check } = await conversation('codex', standing, {
    error: 'The fictional disk is full.',
  })
  expect(check).not.toHaveBeenCalledWith(expect.objectContaining({ connectionId: 'fir-box' }))
  expect(view.all('pane-server-sign-in')).toHaveLength(0)
  expect(view.q('session-error').textContent).toContain('The fictional disk is full.')
})

it('a later turn that fails for another reason still says so', async () => {
  const { view } = await conversation('claude', signedOut, {
    events: [...failedInItsTurn, { type: 'turn', state: 'failed' }],
  })
  expect(view.host.innerText.match(/turn failed/g)).toHaveLength(1)
})
