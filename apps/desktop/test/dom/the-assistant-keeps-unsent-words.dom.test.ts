import {
  anAssistant,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  openTheFictionalSource,
  recordDraftSaves,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, provide } from 'vue'
import { SAVED_DRAFTS } from '../../src/renderer/src/lib/kept-drafts'
import type { DictationClient, DictationResult } from '../../src/shared/dictation'
import type { SavedDraft } from '../../src/shared/saved-drafts'
import type { VoiceResult } from '../../src/shared/voice'
import { inertVoice } from '../lib/inert-window-api'
import { aMadeUpVoice } from './a-made-up-voice'
import { META, mount, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
const cleanUp = windowCleanup()
afterEach(async () => {
  disposeRuntimeScreenFixture()
  await cleanUp()
})

const DESK = 'fictional-desk'
const HERE = 'fictional-source'

const conversation = (sessionId: string) => ({
  ...META,
  sessionId,
  history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
})

/** The window as it starts over what an earlier one saved, with the small window open. */
async function screen(onDisk: SavedDraft[] = [], starts = true) {
  await page.viewport(1200, 800)
  const saved = recordDraftSaves({ drafts: onDisk })
  await openTheFictionalSource()
  anAssistant(DESK)
  if (!starts) {
    runtime.resume.mockReset().mockRejectedValueOnce(new Error('signed out'))
    runtime.look.mockImplementationOnce(async ({ sessionId }) => ({
      ...conversation(sessionId),
      handover: 'recorded',
    }))
  }
  const m = mount(
    defineComponent({
      setup() {
        provide(SAVED_DRAFTS, { take: () => ({ drafts: onDisk }) })
        return () => h(RuntimeScreen)
      },
    }),
    {},
    { width: 1200, height: 800 },
  )
  await expect.poll(() => m.all('assistant-button').length).toBe(1)
  await expect.poll(() => sessions.get(DESK)?.meta ?? null).not.toBeNull()
  await userEvent.click(m.q('assistant-button'))
  await expect.poll(() => m.q('assistant').getAnimations()).toHaveLength(0)
  await settle()
  return { m, ...saved }
}
const box = (m: Mounted) =>
  m.q('assistant').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
const pageBox = (m: Mounted) =>
  m.q('conversation-pane').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
const press = (m: Mounted) =>
  userEvent.click(m.q('assistant').querySelector('[data-cy="send-prompt"]')!)
/** Makes the conversation on the page the assistant, or takes that back. */
async function change(m: Mounted): Promise<void> {
  await userEvent.click(m.q('conversation-more'))
  await userEvent.click(m.q('switch-off-assistant'))
  await settle()
}
const sent = () =>
  runtime.send.mock.calls.map((call) => (call as unknown as [{ text: string }])[0].text)

it('has the unsent words again after a quit, apart from the page’s own', async () => {
  const first = await screen()
  await userEvent.fill(pageBox(first.m), 'for the page')
  await userEvent.fill(box(first.m), 'half a thought')
  await userEvent.click(first.m.q('assistant-close'))
  first.lastSave()
  await settle()
  const kept = first.onFile()
  first.m.unmount()
  sessions.dispose()

  installRuntimeScreenFixture()
  const { m } = await screen(kept)
  expect(box(m).value).toBe('half a thought')
  expect(pageBox(m).value).toBe('for the page')
  expect(runtime.send).not.toHaveBeenCalled()
})

it('saves words on their way, and no longer once they are accepted', async () => {
  const { m, onFile, lastSave } = await screen()
  let accept!: () => void
  runtime.send.mockImplementationOnce((() => new Promise<void>((done) => (accept = done))) as never)
  await userEvent.fill(box(m), 'What is on the menu?')
  await press(m)
  await expect.poll(sent).toEqual(['What is on the menu?'])
  expect(box(m).value).toBe('')
  lastSave()
  expect(onFile().map(({ text }) => text)).toEqual(['What is on the menu?'])
  accept()
  await expect.poll(onFile).toEqual([])
  expect(sent()).toHaveLength(1)
})

it('leaves the words with the conversation they were typed for, on its own page', async () => {
  const { m, onFile, lastSave } = await screen()
  await userEvent.fill(box(m), 'for the desk')
  await userEvent.click(m.q('assistant-close'))
  await change(m)
  expect(runtime.switchAssistant).toHaveBeenLastCalledWith({ on: false })
  expect(box(m).value, 'not for the next one').toBe('')
  lastSave()
  expect(onFile()).toEqual([{ slot: `session:${DESK}`, text: 'for the desk', attached: [] }])

  await userEvent.click(m.q('assistant-button'))
  await userEvent.fill(box(m), 'for this one')
  await userEvent.click(m.q('assistant-close'))
  await change(m)
  await expect.poll(() => m.all('assistant-button').length).toBe(0)
  expect(pageBox(m).value, 'nobody is the assistant now').toBe('for this one')
})

it('sends each spoken sentence by itself while others are on their way, also beside typing', async () => {
  const says = ['One.', 'Two.', 'Three.']
  const start = vi.fn(async (): Promise<VoiceResult> => ({
    ok: true,
    text: says[start.mock.calls.length - 1]!,
  }))
  window.api = { ...window.api, voice: { ...inertVoice, supported: true, start } }
  const { m, onFile, lastSave } = await screen()
  const ends: ((went: boolean) => void)[] = []
  runtime.send.mockImplementation(
    (() =>
      new Promise<void>((done, refuse) =>
        ends.push((went) => (went ? done() : refuse(new Error('a fictional fault')))),
      )) as never,
  )
  for (const [at] of says.entries()) {
    await userEvent.click(m.q('assistant').querySelector('[data-cy="voice-mic"]')!)
    await expect.poll(() => sent().length).toBe(at + 1)
  }
  await userEvent.fill(box(m), 'typed since')
  expect(sent()).toEqual(says)
  lastSave()
  expect(onFile().map(({ text }) => text)).toEqual(['typed since\n\nOne.\n\nTwo.\n\nThree.'])
  ends[0]!(true)
  ends[1]!(false)
  ends[2]!(true)
  await expect.poll(() => box(m).value).toBe('typed since\n\nTwo.')
  await expect.poll(() => onFile().map(({ text }) => text)).toEqual(['typed since\n\nTwo.'])
  expect(sent()).toHaveLength(3)
})

it('sends spoken words that did not go with the next sentence, once', async () => {
  const says = ['Go on.', 'And close the door.']
  const start = vi.fn(async (): Promise<VoiceResult> => ({
    ok: true,
    text: says[start.mock.calls.length - 1]!,
  }))
  window.api = { ...window.api, voice: { ...inertVoice, supported: true, start } }
  const { m } = await screen()
  runtime.send.mockRejectedValueOnce(new Error('a fictional fault'))
  const microphone = () => m.q('assistant').querySelector('[data-cy="voice-mic"]')!
  await userEvent.click(microphone())
  await expect.poll(sent).toEqual(['Go on.'])
  await expect.poll(() => box(m).value).toBe('Go on.')
  await userEvent.click(microphone())
  await expect.poll(sent).toEqual(['Go on.', 'Go on. And close the door.'])
  await settle()
  expect(box(m).value).toBe('')
  expect(sent()).toHaveLength(2)
})

it('has the words once when another conversation took its place and they did not go', async () => {
  const { m, onFile, lastSave } = await screen([], false)
  runtime.startAndSend.mockImplementationOnce(async () => {
    runtime.assistant.mockResolvedValue({ on: true, conversation: 'fictional-next' })
    return {
      notSent: {
        launch: 'failed',
        said: 'A fictional fault',
        running: { ...conversation('fictional-next'), handover: 'resumed' },
      },
    }
  })
  await userEvent.fill(box(m), 'What is on the menu?')
  await press(m)
  await expect.poll(() => runtime.startAndSend.mock.calls.length).toBe(1)
  await expect.poll(() => box(m).value).toBe('What is on the menu?')
  await settle()
  lastSave()
  expect(onFile().map(({ text }) => text)).toEqual(['What is on the menu?'])
})

it.each(['another one', 'nobody'])(
  'sends spoken words to whom they were said when %s is chosen before they are written down',
  async (next) => {
    let written!: (result: VoiceResult) => void
    const start = vi.fn(() => new Promise<VoiceResult>((done) => (written = done)))
    window.api = { ...window.api, voice: { ...inertVoice, supported: true, start } }
    const { m } = await screen()
    if (next === 'nobody') await change(m)
    await userEvent.click(m.q('assistant').querySelector('[data-cy="voice-mic"]')!)
    await expect.poll(() => start.mock.calls.length).toBe(1)
    await change(m)
    expect(m.all('assistant-button')).toHaveLength(1)
    written({ ok: true, text: 'What is on the menu?' })
    await expect.poll(sent).toEqual(['What is on the menu?'])
    const told = (runtime.send.mock.lastCall as unknown as [{ sessionId: string }])[0].sessionId
    expect(told).toBe(next === 'nobody' ? HERE : DESK)
    await expect.poll(() => m.all('assistant-button').length).toBe(next === 'nobody' ? 0 : 1)
    if (next !== 'nobody') expect(box(m).value).toBe('')
    expect(pageBox(m).value).toBe('')
  },
)

/** The conversation on the page is the assistant, and what was said to it could not be written down. */
async function saidInVain() {
  const chosen = { id: 'fictional-speech', name: 'Fictional Speech', note: 'Goes nowhere.' }
  const answers: DictationResult[] = [
    { ok: false, error: 'Fictional Speech is away.' },
    { ok: true, text: 'What is on the menu?' },
  ]
  const transcribe = vi.fn<DictationClient['transcribe']>(async (_id, _by, _sound, soFar) =>
    soFar ? { ok: true, text: '' } : answers.shift()!,
  )
  window.api = {
    ...window.api,
    dictation: {
      read: async () => ({ chosen, plugins: [chosen] }),
      choose: async () => ({ chosen, plugins: [chosen] }),
      onChanged: () => () => {},
      microphone: async () => true,
      transcribe,
      cancel: async () => {},
    },
  }
  const { m } = await screen()
  await change(m)
  await aMadeUpVoice().resume()
  const microphone = () => m.q('assistant').querySelector('[data-cy="voice-mic"]')!
  await userEvent.click(microphone())
  await expect.poll(() => m.q('assistant-button').dataset.look).toBe('listening')
  await new Promise((resolve) => setTimeout(resolve, 150))
  await userEvent.click(microphone())
  const kept = (where: string) =>
    m.all(where).flatMap((one) => [...one.querySelectorAll('[data-cy="recording-kept"]')])
  await expect.poll(() => kept('assistant').length).toBe(1)
  return {
    m,
    kept,
    again: (where: string) =>
      userEvent.click(
        [...m.q(where).querySelectorAll('button')].find(
          (one) => one.textContent?.trim() === 'Try again',
        )!,
      ),
  }
}

it('sends what it could not write down at first to whom it was said, at Try again', async () => {
  const { kept, again } = await saidInVain()
  await again('assistant')
  await expect.poll(sent).toEqual(['What is on the menu?'])
  const told = (runtime.send.mock.lastCall as unknown as [{ sessionId: string }])[0].sessionId
  expect(told).toBe(HERE)
  expect(kept('assistant')).toHaveLength(0)
})

it.each([null, DESK])(
  'leaves what it could not write down on the page of whom it was said to, when %s is chosen',
  async (next) => {
    const { m, kept, again } = await saidInVain()
    runtime.switchAssistant.mockResolvedValueOnce({ on: next !== null, conversation: next })
    await change(m)
    await expect.poll(() => kept('conversation-pane').length).toBe(1)
    expect(m.all('assistant-button')).toHaveLength(next === null ? 0 : 1)
    expect(kept('assistant')).toHaveLength(0)
    await again('conversation-pane')
    await expect.poll(() => pageBox(m).value).toBe('What is on the menu?')
    await settle()
    expect(sent()).toEqual([])
    if (next !== null) expect(box(m).value).toBe('')
  },
)
