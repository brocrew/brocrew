import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref, unref } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
import { providerLaunchChoices } from '../../src/main/models/launch'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { useLaunchProvider } from '../../src/renderer/src/composables/useLaunchProvider'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { DEFAULT_PROFILE_ID, type AuthState } from '../../src/shared/runtime-ipc'
import { desktopClient } from '../lib/desktop-client'
import { createModelLists } from '../lib/model-lists-fixture'
import { mount } from './harness'
import {
  offered,
  providerLaunchFixture,
  settleProviderLaunch as settle,
} from './provider-launch.fixture'

providerLaunchFixture()
afterEach(() => vi.restoreAllMocks())

const row = (id: string, name: string, sshHost?: string): ProviderConnection => ({
  id,
  provider: 'codex',
  name,
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  ...(sshHost === undefined ? {} : { sshHost }),
  enabled: true,
})
const MINE = row('codex:sign-in', 'Subscription')
const SERVER = row('fir-box', 'Fir box', 'fir-box')
const OTHER = row('elm-box', 'Elm box', 'elm-box')
/** The start page, and the page for starting as another agent. */
const pages = [
  { page: 'the start page' },
  { page: "another agent's page", team: { profileId: 'fern', name: 'Fern' } },
]
const usable: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const unanswered: AuthState = {
  state: 'unknown',
  reason: "The server didn't answer in time.",
  server: 'cannot-connect',
}

/**
 * The front door as the window builds it. Two answers are held back: which connection the page
 * starts on, and then what `lastUsed` itself offers. Nothing has asked the other server yet.
 */
async function door(lastUsed: ProviderConnection, team?: { profileId: string; name: string }) {
  const answer = (one: ProviderConnection, auth: AuthState = usable): ProviderLaunchChoices => ({
    ...providerLaunchChoices(
      {
        provider: 'codex',
        notAsked: null,
        standIn: null,
        lastPicked: { model: `model-on-${one.id}`, effort: null },
        startsOn: null,
        models: [
          { id: `model-on-${one.id}`, label: `Model on ${one.name}`, addedBy: 'the-provider' },
        ],
      },
      auth,
    ),
    connections: offered([MINE, SERVER]).map((each) =>
      each.id === one.id ? { ...each, auth } : each,
    ),
    defaultConnectionId: one.id,
  })
  let first!: (answered: ProviderLaunchChoices) => void
  let own!: (answered: ProviderLaunchChoices) => void
  const heldFirst = new Promise<ProviderLaunchChoices>((resolve) => (first = resolve))
  const heldOwn = new Promise<ProviderLaunchChoices>((resolve) => (own = resolve))
  const read = vi.fn<ClientProviderApi['providerLaunchChoices']>(({ provider, connectionId }) =>
    provider !== 'codex'
      ? Promise.reject(new Error('Fictional provider that is not set up.'))
      : connectionId === undefined
        ? heldFirst
        : connectionId === lastUsed.id
          ? heldOwn
          : Promise.resolve(answer(connectionId === MINE.id ? MINE : SERVER)),
  )
  const api = {
    ...desktopClient(
      () => window.api.runtime,
      () => undefined,
    ),
    providerConnections: async () => [MINE, SERVER, OTHER],
    providerLaunchChoices: read,
    resolveProviderLaunch: async () => ({
      provider: 'codex' as const,
      pickerProvider: 'codex' as const,
      connectionId: lastUsed.id,
      // This computer has no sign-in of its own, which says nothing about the server.
      readiness: lastUsed === SERVER ? [{ provider: 'codex' as const, ready: false }] : [],
    }),
    checkProviderAuth: vi.fn(async () => unanswered),
  }
  const lists = createModelLists(() => api)
  const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
  const start = vi.fn()
  const handing = createAttachmentBook().handing(NEW_CONVERSATION)
  const view = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        const launch = useLaunchProvider(lists, choices, ref(null))
        if (team) void lists.read('codex', team.profileId)
        return () =>
          launch.provider.value === null
            ? null
            : h(NewConversation, {
                ...(team ? { team } : {}),
                busy: team ? false : launch.resolving.value,
                error: null,
                draft: 'Keep my draft.',
                handing,
                defaultProvider: launch.provider.value,
                lastUsedConnection: unref(launch.lastUsedConnection),
                providerReadiness: launch.readiness.value,
                defaultApprovalMode: 'ask',
                approvalDefaultChosen: true,
                capabilities: null,
                choices: choices.value,
                'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
                lists,
                onStart: start,
              })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  const statuses = () =>
    view.all('model-picker-connection').map((one) => one.innerText.replace(/\s+/g, ' ').trim())
  return {
    view,
    api,
    lists,
    choices,
    start,
    statuses,
    /** What the page says before its box, in its box and on the model button. */
    said: () => [
      view.host.innerText.includes('Checking providers…'),
      view.all('send-blocked').map((one) => one.innerText.trim()),
      view.all('model-picker-face').map((one) => one.innerText.trim()),
    ],
    /** Every later read finds it back, and deciding what the page starts on takes a moment. */
    comesBack: () => {
      read.mockImplementation(async () => answer(lastUsed))
      const decided = api.resolveProviderLaunch
      api.resolveProviderLaunch = async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        return decided()
      }
    },
    firstAnswer: () => first(answer(lastUsed)),
    answers: (auth?: AuthState) => {
      first(answer(lastUsed, auth))
      own(answer(lastUsed, auth))
    },
  }
}

it.each(pages)(
  '$page offers the other connections at once while the server used last says nothing, and starts on the one chosen',
  async ({ team }) => {
    const { view, start, statuses } = await door(SERVER, team)
    expect(view.host.innerText).not.toContain('Checking providers…')
    expect(view.q('model-picker-face').textContent).toContain('Fir box · Checking…')
    // Nothing goes to a connection nobody has heard from.
    view.q('send-prompt').click()
    await settle()
    expect(start).not.toHaveBeenCalled()

    view.q('model-picker-face').click()
    await settle()
    expect(statuses()).toEqual([
      'Subscription Not checked',
      'Fir box Checking…',
      'Elm box Not checked',
    ])
    view.host.querySelector<HTMLInputElement>(`[data-connection="${MINE.id}"] input`)!.click()
    await settle()
    // Every row keeps its place under the pointer.
    expect(statuses()).toEqual(['Subscription Ready', 'Fir box Ready', 'Elm box Not checked'])
    view.q('model-picker-take').click()
    await settle()
    expect(view.q('model-picker-face').textContent).toContain('Subscription')
    view.q('send-prompt').click()
    await settle()
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      connectionId: MINE.id,
      model: `model-on-${MINE.id}`,
    })
  },
)

it.each(pages)(
  '$page says one thing until the server used last can be started on, then starts there as today',
  async ({ team }) => {
    const { view, lists, start, choices, said, firstAnswer, answers } = await door(SERVER, team)
    const waiting = [false, ['Fir box · Checking…'], ['Fir box · Checking…']]
    expect(said()).toEqual(waiting)
    firstAnswer()
    await settle()
    expect(said()).toEqual(waiting)
    // The server's answer moved the lists, so they are read once more.
    lists.forget(team?.profileId ?? DEFAULT_PROFILE_ID, { provider: 'codex', retainAnswered: true })
    await settle()
    expect(said()).toEqual(waiting)
    void lists.reread('codex')
    answers()
    await settle()
    expect(view.host.innerText).not.toMatch(/checking/i)
    expect(view.q('model-picker-face').textContent).toContain('Fir box')
    expect(choices.value.connectionId).toBeUndefined()
    view.q('send-prompt').click()
    await settle()
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      connectionId: SERVER.id,
      model: `model-on-${SERVER.id}`,
    })
  },
)

it.each(pages)(
  '$page says why once the check has ended, and checks that server again',
  async ({ team }) => {
    const { view, api, answers } = await door(SERVER, team)
    answers(unanswered)
    await settle()
    expect(view.q('send-blocked').textContent).toContain("The server didn't answer in time.")
    view.q('notice-fix').click()
    await settle()
    expect(api.checkProviderAuth).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: SERVER.id, probe: true }),
    )
  },
)

it('waits as before for a connection on this computer', async () => {
  const { view, answers } = await door(MINE)
  expect(view.host.innerText).toContain('Checking providers…')
  expect(view.all('model-picker-face')).toHaveLength(0)
  answers()
  await settle()
  expect(view.q('model-picker-face').textContent).toContain('Subscription')
})

it.each(['prompt-input', 'server-folder'])(
  'keeps the caret in %s when a disconnected server is back',
  async (field) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const { view, answers, comesBack } = await door(SERVER)
      answers({ state: 'unknown', reason: 'Disconnected.', server: 'disconnected' })
      await settle()
      const typedIn = view.q(field)
      typedIn.focus()
      expect(document.activeElement).toBe(typedIn)
      comesBack()
      vi.advanceTimersByTime(30_000)
      await settle()
      await new Promise((resolve) => setTimeout(resolve, 60))
      await settle()
      expect(view.all('send-blocked').map((one) => one.innerText)).toEqual([])
      expect(document.activeElement).toBe(typedIn)
    } finally {
      vi.useRealTimers()
    }
  },
)
