import { runtime, sessions } from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { holdProviderNames } from '../../src/renderer/src/lib/held-provider-names'
import type { AskedOfWindow } from '../../src/shared/asked-of-window'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { ConversationIdentity } from '../../src/shared/conversation-title'
import type { ResumedSession } from '../../src/shared/runtime-ipc'
import { dockLabelBridge } from '../../look/fixtures/dock-label'
import { prepareGeneralSettings } from '../../look/fixtures/general-settings'
import { holdTheCatalogue } from '../lib/answered-catalogue'
import { askedScreen, control, refused, withDoors } from './asked-screen.fixture'
import { META, type Mounted } from './harness'

const computer = vi.hoisted(() => ({ platform: 'Win32' }))
vi.mock('../../src/renderer/src/lib/this-computer', async (actual) => ({
  ...(await actual<typeof import('../../src/renderer/src/lib/this-computer')>()),
  platformHere: () => computer.platform,
}))

const setSessionSetting = vi.fn()
const cancelQueuedMessage = vi.fn()
const pause = vi.fn()
const endPlanMode = vi.fn()
const stopBackgroundWork = vi.fn()
const levels = (...ids: string[]) => ids.map((id) => ({ id, label: id }))
const LISTED = [
  { id: 'opus', label: 'Opus', efforts: levels('low', 'high'), defaultEffort: 'low' },
  { id: 'haiku', label: 'Haiku 9', efforts: [] },
  { id: 'old', label: 'Old', unusable: 'It has ended.' },
]
const modelList = vi.fn(async ({ provider }: { provider: string }) => ({
  provider,
  models: LISTED,
  lastPicked: null,
  startsOn: null,
  standIn: null,
  notAsked: null,
}))
withDoors({
  setSessionSetting,
  cancelQueuedMessage,
  pause,
  stopBackgroundWork,
  modelList,
  endPlanMode,
})
beforeEach(() => {
  setSessionSetting
    .mockReset()
    .mockResolvedValue({ settings: META.settings, thePick: { theLastPick: true } })
  cancelQueuedMessage.mockReset().mockResolvedValue(undefined)
  endPlanMode.mockReset().mockResolvedValue(undefined)
  pause.mockReset().mockImplementation(async (act: string) => act !== 'resume' && act !== 'read')
})
afterEach(() => {
  computer.platform = 'Win32'
})

async function screen(): Promise<Mounted> {
  await page.viewport(1200, 800)
  await sessions.attachOpen()
  return askedScreen()
}

const HARBOUR = 'fictional-harbour'
/** The harbour's conversation, which this window does not have open. */
async function harbour(has: Partial<ResumedSession> = {}): Promise<Mounted> {
  const m = await screen()
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'conversation',
    title: 'Harbour log',
    status: 'Idle',
    opens: { sessionId: HARBOUR },
  })
  runtime.look.mockImplementation(async ({ sessionId }) => ({
    ...META,
    settings: { ...META.settings, model: 'opus', reasoningEffort: 'high' },
    sessionId,
    handover: 'recorded',
    history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    ...has,
  }))
  return m
}
const setModel = (model: string, effort = '') =>
  control({ kind: 'model', target: 'W3', model, effort })
const planFirst = () => control({ kind: 'plan-first', target: 'W3' })

it('sets a model and an effort by the names the person says', async () => {
  await harbour()
  for (const [model, effort, value, sent, says] of [
    ['OPUS', 'Low', 'opus', 'low', 'Opus at low effort'],
    ['', 'low', 'opus', 'low', 'Opus at low effort'],
    ['Opus', '', 'opus', 'high', 'Opus at high effort'],
    ['haiku 9', '', 'haiku', undefined, 'Haiku 9'],
  ] as const) {
    setSessionSetting.mockClear()
    await expect(setModel(model, effort)).resolves.toEqual({
      done: true,
      says: `Harbour log runs on ${says} from its next message.`,
    })
    expect(setSessionSetting.mock.calls).toEqual([
      [
        {
          sessionId: HARBOUR,
          body: expect.objectContaining({
            kind: 'model',
            value,
            ...(sent === undefined ? {} : { effort: sent }),
          }),
        },
      ],
    ])
  }
  // It was only read: the window does not keep it.
  expect(sessions.get(HARBOUR)).toBeNull()
})

it('sets nothing for a name that is not offered, and says what is', async () => {
  await harbour()
  for (const [model, effort, says] of [
    ['gpt', '', 'Harbour log can’t use gpt. It can use: Opus, Haiku 9, Old.'],
    ['opus', 'huge', 'Name one of these efforts for Opus: low, high.'],
    ['haiku', 'high', 'Haiku 9 has no efforts.'],
    ['old', '', 'Old: It has ended.'],
  ] as const)
    await expect(setModel(model, effort)).resolves.toEqual({ done: false, says })
  expect(setSessionSetting).not.toHaveBeenCalled()
  setSessionSetting.mockRejectedValue(new Error('a fictional refusal'))
  await expect(setModel('opus')).resolves.toEqual({ done: false, says: 'a fictional refusal' })
})

it('starts planning first', async () => {
  await harbour()
  await expect(planFirst()).resolves.toEqual({
    done: true,
    says: 'Harbour log plans first from its next message.',
  })
  expect(setSessionSetting.mock.calls).toEqual([
    [{ sessionId: HARBOUR, body: { kind: 'planMode', on: true } }],
  ])
  setSessionSetting.mockClear()
  setSessionSetting.mockRejectedValue(new Error('a fictional refusal'))
  await expect(planFirst()).resolves.toEqual({ done: false, says: 'a fictional refusal' })
})

it.each([{ pendingPlanMode: true }, { planMode: true }])(
  'changes nothing where a conversation plans first already: %o',
  async (planning) => {
    await harbour({ planNeedsGoAhead: true, settings: { ...META.settings, ...planning } })
    await expect(planFirst()).resolves.toEqual({
      done: true,
      says: 'Harbour log plans first already.',
    })
    expect(setSessionSetting).not.toHaveBeenCalled()
  },
)

const PLAN: TranscriptEvent = { type: 'plan_update', steps: [], body: '# Sort the shelves' }
const leavePlanning = () => control({ kind: 'leave-planning', target: 'W3' })
/** The harbour's conversation while it plans, with these events read from its start on. */
const planning = async (
  provider: ResumedSession['provider'],
  events: TranscriptEvent[],
  has: Partial<ResumedSession> = {},
) => {
  await harbour({
    provider,
    planNeedsGoAhead: true,
    settings: { ...META.settings, planMode: true },
    history: {
      entries: events.map((event, at) => ({ ordinal: at, at: 1_000 + at, event })),
      from: 0,
      hasOlder: false,
      turnAligned: true,
    },
    ...has,
  })
  holdTheCatalogue()
}
const ASKED: TranscriptEvent = { type: 'user_turn', text: 'plan the shelves' }

it.each([
  ['codex', [ASKED]],
  // It records no finished plan, so there is none to wait for.
  ['opencode', [ASKED, PLAN]],
] as const)(
  'leaves planning while no plan waits, and sends nothing: %s',
  async (provider, events) => {
    await planning(provider, [...events])
    await expect(leavePlanning()).resolves.toEqual({
      done: true,
      says: 'Harbour log no longer plans first. No plan was approved, and nothing was sent.',
    })
    expect(endPlanMode.mock.calls).toEqual([[{ sessionId: HARBOUR }]])
    endPlanMode.mockRejectedValue(new Error('a fictional refusal'))
    await expect(leavePlanning()).resolves.toEqual(refused('a fictional refusal'))
    holdProviderNames([])
  },
)

it('leaves a plan that waits to the person, and opens the conversation', async () => {
  await planning('codex', [ASKED, PLAN])
  await expect(leavePlanning()).resolves.toEqual({
    done: false,
    says: 'A plan waits in Harbour log, so the person starts the work or leaves planning there. Harbour log is open.',
  })
  expect(endPlanMode).not.toHaveBeenCalled()
  holdProviderNames([])
})

it.each([
  ['claude', {}, 'can’t leave planning from here'],
  ['codex', { settings: META.settings }, 'is not planning'],
] as const)(
  'changes nothing where the window offers no leaving: %s',
  async (provider, has, says) => {
    await planning(provider, [ASKED], { planNeedsGoAhead: false, ...has })
    await expect(leavePlanning()).resolves.toEqual(refused(says))
    expect(endPlanMode).not.toHaveBeenCalled()
    holdProviderNames([])
  },
)

const takeBack = (id: string) => control({ kind: 'take-back', target: 'W3', id })

it('takes back a message that still waits, and says so only when it was', async () => {
  await harbour()
  await expect(takeBack('msg_a')).resolves.toEqual({
    done: true,
    says: 'Taken back. It stands in Harbour log, not sent.',
  })
  expect(cancelQueuedMessage.mock.calls).toEqual([[{ sessionId: HARBOUR, messageId: 'msg_a' }]])
  cancelQueuedMessage.mockRejectedValue(new Error('too late to cancel'))
  await expect(takeBack('msg_a')).resolves.toEqual({ done: false, says: 'too late to cancel' })
})

it('pauses, stops and lets everyone go on, as the buttons at the top do', async () => {
  const m = await screen()
  const button = () => m.q('pause').textContent?.trim()
  pause.mockClear()
  for (const [kind, act, says, shows] of [
    ['pause', 'pause', 'Everyone is paused.', 'Paused'],
    ['resume', 'resume', 'Everyone can go on.', 'Pause'],
    ['stop-now', 'stopTurns', 'Every agent is stopped, and everyone is paused.', 'Paused'],
    [
      'emergency-stop',
      'endProcesses',
      'Every agent is stopped, their programs are ended, and everyone is paused.',
      'Paused',
    ],
  ] as const) {
    await expect(control({ kind, target: '' })).resolves.toEqual({ done: true, says })
    expect(pause.mock.lastCall).toEqual([act])
    await expect.poll(button).toBe(shows)
  }
  pause.mockImplementation(async (act: string) => {
    if (act === 'stopTurns') throw new Error('Some turns did not stop.')
    return true
  })
  await expect(control({ kind: 'stop-now', target: '' })).resolves.toEqual({
    done: false,
    says: 'Some turns did not stop. Try again. Everyone is paused.',
  })
})

it('asks one thing in the background to stop, and never says that it has ended', async () => {
  await harbour()
  const stop = () => control({ kind: 'stop-background', target: 'W3', id: 'task_tide' })
  stopBackgroundWork.mockReset().mockResolvedValue(true)
  await expect(stop()).resolves.toEqual({
    done: true,
    says: 'Harbour log was asked to stop it. get_agent_status lists it for as long as it runs.',
  })
  expect(stopBackgroundWork.mock.calls).toEqual([[{ sessionId: HARBOUR, id: 'task_tide' }]])
  stopBackgroundWork.mockResolvedValue(false)
  await expect(stop()).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('It was not stopped'),
  })
})

const set = (target: Extract<AskedOfWindow, { kind: 'setting' }>['target'], to: string) =>
  control({ kind: 'setting', target, to })

it('sets what the page General sets, and the open page shows it', async () => {
  prepareGeneralSettings()
  const kept = { debug: false, path: '/fictional/brocrew.log', servicePath: null }
  const write = vi.fn(async (on: boolean) => on)
  window.api = {
    ...window.api,
    logging: {
      getLogging: async () => ({ ...kept }),
      setLoggingDebug: async (debug: boolean) => ({ ...Object.assign(kept, { debug }) }),
    },
    attentionPreference: { read: async () => true, write },
  } as unknown as Window['api']
  const m = await screen()
  await control({ kind: 'page', target: 'General' })
  const isOn = (cy: string) => () => (m.all(cy)[0] as HTMLInputElement | undefined)?.checked

  await expect(set('debug', 'on')).resolves.toEqual({ done: true, says: 'Debug mode is on.' })
  await expect.poll(isOn('debug-mode-switch')).toBe(true)
  await expect(set('attention', 'off')).resolves.toEqual({
    done: true,
    says: 'Show when something needs you is off.',
  })
  expect(write).toHaveBeenCalledWith(false)
  await expect.poll(isOn('attention-signals-switch')).toBe(false)
  await expect(set('dock-label', 'on')).resolves.toMatchObject({ done: false })
  computer.platform = 'MacIntel'
  dockLabelBridge()
  for (const [target, to, says] of [
    ['dock-label-name', 'home!', 'The Dock label says HOME, in '],
    ['dock-label-colour', 'teal', 'The Dock label says HOME, in teal.'],
    ['dock-label', 'off', 'The Dock label is off.'],
  ] as const)
    await expect(set(target, to)).resolves.toEqual({
      done: true,
      says: expect.stringContaining(says),
    })
  await expect(set('dock-label-name', '!!')).resolves.toMatchObject({ done: false })
})

it('calls a conversation by the title in the rail, and one without a title by its address', async () => {
  await harbour()
  const identity = { conversation: HARBOUR, address: 'W3', title: 'Boats', author: null }
  const readConversationIdentities = vi.fn(async (): Promise<ConversationIdentity[]> => [identity])
  Object.assign(window.api.runtime, { readConversationIdentities })
  await expect(planFirst()).resolves.toMatchObject({
    says: 'Boats plans first from its next message.',
  })
  expect(readConversationIdentities).toHaveBeenLastCalledWith({ sessionIds: [HARBOUR] })
  readConversationIdentities.mockResolvedValue([
    { ...identity, title: 'Ada', profileFallback: true },
  ])
  await expect(planFirst()).resolves.toMatchObject({
    says: 'W3 plans first from its next message.',
  })
})
