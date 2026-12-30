import {
  anAssistant,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { PauseAct, ResumedSession } from '../../src/shared/runtime-ipc'
import { META, mount, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
const cleanUp = windowCleanup()
afterEach(async () => {
  vi.restoreAllMocks()
  disposeRuntimeScreenFixture()
  await cleanUp()
})

const DESK = 'fictional-desk'
const RUNS = {
  ...META,
  sessionId: DESK,
  handover: 'resumed',
  history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
} as ResumedSession

/** The window with the assistant in it, whose program ran and then ended for want of words. */
async function screen() {
  const tells = anAssistant(DESK)
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => sessions.isLive(DESK)).toBe(true)
  await settle()
  const itsProgramEnds = async (): Promise<void> => {
    tells({ type: 'status', state: 'ended' })
    await expect.poll(() => sessions.isLive(DESK)).toBe(false)
    runtime.resume.mockClear()
  }
  return { m, tells, itsProgramEnds }
}
const box = (m: Mounted) =>
  m.q('assistant').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
const press = (m: Mounted) => userEvent.click(m.q('assistant-button'))
async function ask(m: Mounted, words: string): Promise<void> {
  await userEvent.fill(box(m), words)
  await userEvent.click(m.q('assistant').querySelector('[data-cy="send-prompt"]')!)
  await settle()
}
const sentAnything = () =>
  [runtime.send, runtime.startAndSend].some(({ mock }) => mock.calls.length > 0)

it('starts its program as its window opens, once, and says nothing to it', async () => {
  const { m, itsProgramEnds } = await screen()
  await press(m)
  expect(runtime.resume, 'it still ran').toHaveBeenCalledOnce()
  await userEvent.keyboard('{Escape}')
  await itsProgramEnds()
  runtime.resume.mockResolvedValue(RUNS)
  await press(m)
  await expect.poll(() => sessions.isLive(DESK)).toBe(true)
  await userEvent.fill(box(m), 'What is on')
  expect(runtime.resume).toHaveBeenCalledOnce()
  expect(runtime.resume.mock.lastCall![0]).toMatchObject({ sessionId: DESK })
  expect(sentAnything()).toBe(false)
  expect(m.q('assistant-doing').textContent).toBe('')
})

it('starts it with the first letter where the window stood open longer', async () => {
  const { m, itsProgramEnds } = await screen()
  await press(m)
  await itsProgramEnds()
  runtime.resume.mockRejectedValue(new Error('signed out'))
  await userEvent.type(box(m), 'What')
  await settle()
  expect(runtime.resume).toHaveBeenCalledOnce()
  expect(m.all('assistant-trouble'), 'not before there are words for it').toHaveLength(0)
})

it('keeps words said during the start until it runs, and sends them once', async () => {
  const { m, itsProgramEnds } = await screen()
  await itsProgramEnds()
  let runs!: (resumed: ResumedSession) => void
  runtime.resume.mockImplementation(() => new Promise((done) => (runs = done)))
  await press(m)
  await ask(m, 'What is on the menu?')
  expect(m.q('assistant-heard').textContent).toContain('What is on the menu?')
  expect(m.q('assistant-doing').textContent).toBe('Starting…')
  expect(sentAnything()).toBe(false)
  runs(RUNS)
  await expect.poll(() => runtime.send.mock.calls.length).toBe(1)
  expect(runtime.send.mock.lastCall![0]).toMatchObject({ text: 'What is on the menu?' })
  expect(runtime.startAndSend).not.toHaveBeenCalled()
})

it('sends words after a start that failed as if nobody had tried', async () => {
  const { m, itsProgramEnds } = await screen()
  await itsProgramEnds()
  runtime.resume.mockRejectedValue(new Error('signed out'))
  runtime.startAndSend.mockRejectedValue(new Error('signed out'))
  await press(m)
  await ask(m, 'What is on the menu?')
  await expect.poll(() => runtime.startAndSend.mock.calls.length).toBe(1)
  await expect.poll(() => box(m).value).toBe('What is on the menu?')
})

it('says why nothing comes while everyone is paused, until Resume', async () => {
  let kept = false
  const pause = async (act: PauseAct) => (act === 'read' ? kept : (kept = act !== 'resume'))
  Object.assign(window.api.runtime, { pause })
  const { m, tells } = await screen()
  const says = (words: string | RegExp) =>
    expect.poll(() => m.q('assistant-doing').textContent).toMatch(words)
  const pauseEveryone = async (): Promise<void> => {
    await userEvent.click(m.q('pause'))
    await userEvent.click(m.q('pause'))
    await expect.poll(() => m.all('resume').length).toBe(1)
  }
  const words = 'What is on the menu?'
  await press(m)
  await pauseEveryone()
  await says(/^$/)

  await ask(m, words)
  await says(/^Everyone is paused\. Resume at the top\.$/)
  tells({ type: 'message_queued', messageId: 'held', text: words } as TranscriptEvent)
  await settle()
  await says(/^Everyone is paused\. Resume at the top\.$/)

  await userEvent.click(m.q('resume'))
  await says(/^$/)
  tells(
    { type: 'message_unqueued', messageId: 'held', reason: 'sent' } as TranscriptEvent,
    { type: 'user_turn', text: words },
    { type: 'status', state: 'working' },
  )
  await says(/…$/)

  await pauseEveryone()
  await says(/…$/)
  tells({ type: 'assistant_message', text: 'Soup.' }, { type: 'status', state: 'idle' })
  await says(/^$/)
  expect(m.q('assistant-answer').textContent).toContain('Soup.')
  await userEvent.click(m.q('resume'))
  await expect.poll(() => m.all('resume').length).toBe(0)
})

it('writes one line of times for a request, and none of its words', async () => {
  const lines = vi.spyOn(console, 'info').mockImplementation(() => {})
  const { m, tells } = await screen()
  await press(m)
  await ask(m, 'What is on the menu?')
  tells({ type: 'user_turn', text: 'What is on the menu?' }, { type: 'status', state: 'working' })
  await settle()
  expect(lines).not.toHaveBeenCalled()
  tells({ type: 'assistant_message', text: 'Soup.' })
  await settle()
  tells({ type: 'status', state: 'idle' })
  await expect.poll(() => lines.mock.calls.length).toBe(1)
  expect(lines.mock.lastCall).toEqual([
    expect.stringMatching(
      /^assistant request, ms: let go -, words 0, taken \d+, first sign \d+, end \d+$/,
    ),
  ])

  await ask(m, 'And tomorrow?')
  await ask(m, 'And on Sunday?')
  expect(lines, 'one that never ended goes as far as it came').toHaveBeenCalledTimes(2)
  expect(lines.mock.lastCall![0]).toMatch(/words 0, taken -, first sign -, end -$/)
})
