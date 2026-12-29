import { runtime, sessions } from './runtime-screen-fixture'
import { beforeEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { ResumedSession } from '../../src/shared/runtime-ipc'
import { askedScreen, control, withDoors } from './asked-screen.fixture'
import { META, type Mounted } from './harness'

const setSessionSetting = vi.fn()
const cancelQueuedMessage = vi.fn()
const pause = vi.fn()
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
withDoors({ setSessionSetting, cancelQueuedMessage, pause, stopBackgroundWork, modelList })
beforeEach(() => {
  setSessionSetting
    .mockReset()
    .mockResolvedValue({ settings: META.settings, thePick: { theLastPick: true } })
  cancelQueuedMessage.mockReset().mockResolvedValue(undefined)
  pause.mockReset().mockImplementation(async (act: string) => act !== 'resume' && act !== 'read')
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

it('leaves a plan that waits to the person', async () => {
  await harbour({ planNeedsGoAhead: true })
  await expect(planFirst()).resolves.toEqual({
    done: false,
    says: 'Harbour log has a plan that waits for the person.',
  })
  expect(setSessionSetting).not.toHaveBeenCalled()
})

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
