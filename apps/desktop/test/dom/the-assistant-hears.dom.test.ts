import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { computed, defineComponent, h, nextTick, provide, ref, type Component } from 'vue'
import AssistantFloat from '../../src/renderer/src/components/AssistantFloat.vue'
import AssistantMessage from '../../src/renderer/src/components/AssistantMessage.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { provideReadAloud } from '../../src/renderer/src/composables/useReadAloud'
import type { AssistantItem } from '../../src/renderer/src/lib/transcript'
import type { ClientComposerApi } from '../../src/shared/client-composer-api'
import type { DictationClient, DictationResult, DictationState } from '../../src/shared/dictation'
import type { SpeakingClient, SpokenResult } from '../../src/shared/speaking'
import {
  VOICE_ERRORS,
  type VoiceBridge,
  type VoiceResult,
  type VoiceState,
} from '../../src/shared/voice'
import { desktopClient } from '../lib/desktop-client'
import { aMadeUpVoice } from './a-made-up-voice'
import { mount, permission, permissionButtons, record, unmountAll } from './harness'
import { reachable } from './persons-queue.fixture'
import { settleFrames } from './settle-dom'

afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** The assistant's button with a microphone that says what the test tells it to. */
function floating(dictation?: DictationClient, isAllowed?: boolean) {
  let end!: (result: VoiceResult) => void
  let news: ((state: VoiceState) => void) | undefined
  let id = ''
  const voice = {
    supported: true,
    start: vi.fn((token: string) => {
      id = token
      return new Promise<VoiceResult>((resolve) => (end = resolve))
    }),
    stop: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    openSettings: vi.fn(async () => {}),
    ...(isAllowed === undefined ? {} : { isAllowed: async () => isAllowed }),
    onState(next: (state: VoiceState) => void) {
      news = next
      return () => {}
    },
  } satisfies VoiceBridge
  const unused = (): never => {
    throw new Error('Unexpected call')
  }
  const composer: ClientComposerApi = {
    voice,
    ...(dictation ? { dictation } : {}),
    chooseAttachment: unused,
    pathForDroppedFile: unused,
    handDroppedPaths: unused,
    pasteImage: unused,
  }
  const doing = ref<string | null>(null)
  const held = record([permission('req_1')])
  const draft = ref('')
  const assistant = {
    draft,
    isHearing: ref(false),
    sessionId: ref('fictional-desk'),
    record: computed(() => held),
    said: ref<string | null>(null),
    doing,
    answer: ref<AssistantItem | null>(null),
    passedOn: ref([]),
    cards: ref<unknown[]>([]),
    trouble: ref(null),
    waitsForResume: ref(false),
    hasStopped: ref(false),
    documents: ref([]),
    getReady: vi.fn(async () => {}),
    decided: vi.fn(),
    send: vi.fn(async () => {
      draft.value = ''
    }),
    /** The turn takes its time to end; nobody who speaks waits for it. */
    stop: vi.fn(() => new Promise<void>(() => {})),
  }
  const client = desktopClient(
    unused,
    () => undefined,
    undefined,
    undefined,
    () => composer,
  )
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, client)
        return () =>
          h('div', { style: { position: 'fixed', right: '40px', bottom: '40px' } }, [
            h(AssistantFloat as Component, { assistant, who: 'Desk' }),
          ])
      },
    }),
    {},
  )
  const button = () => m.q('assistant-button')
  let hand = 0
  const point = (type: string, at: EventTarget, x = hand) =>
    at.dispatchEvent(
      new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: 0 }),
    )
  return {
    m,
    voice,
    assistant,
    doing,
    button,
    box: () => m.q('prompt-input') as HTMLTextAreaElement,
    isOpen: () => button().ariaExpanded === 'true',
    look: () => button().dataset.look,
    down(on: Element = button()) {
      vi.spyOn(on, 'setPointerCapture').mockReturnValue(undefined)
      hand = 0
      point('pointerdown', on)
    },
    move(x: number, on: Element = button()) {
      hand = x
      point('pointermove', on)
    },
    up(on: Element = button()) {
      point('pointerup', on)
      on.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    },
    tell: async (state: Omit<VoiceState, 'id'>) => {
      news!({ id, ...state })
      await nextTick()
    },
    finish: async (result: VoiceResult) => {
      end(result)
      await new Promise((resolve) => setTimeout(resolve))
    },
  }
}

const isSpokenTo = (f: ReturnType<typeof floating>) =>
  expect.poll(() => f.voice.start.mock.calls.length).toBe(1)

it('opens and listens while it is held, and sends the words by themselves', async () => {
  const f = floating()
  f.down()
  await isSpokenTo(f)
  expect(f.isOpen()).toBe(true)
  expect(f.look()).toBe('opening')
  expect(f.assistant.getReady).toHaveBeenCalled()
  expect(f.assistant.stop, 'whoever speaks is heard now').toHaveBeenCalledOnce()

  await f.tell({ phase: 'listening', level: 0.8, heard: 'What is on' })
  expect(f.look()).toBe('listening')
  expect(f.m.q('assistant-doing').textContent).toBe('Listening…')
  expect(f.m.q('assistant-heard').textContent).toContain('What is on')
  const inner = f.m.host.querySelector<HTMLElement>('.glow.inner')!
  expect(Number(inner.style.getPropertyValue('--inner'))).toBeGreaterThan(1.4)
  await f.tell({ phase: 'listening', level: 0, heard: 'What is on' })
  for (const glow of f.m.host.querySelectorAll<HTMLElement>('.glow'))
    expect(glow.style.getPropertyValue('--outer'), 'no voice, no glow').toBe('1.09')

  f.up()
  expect(f.voice.stop).toHaveBeenCalledOnce()
  await nextTick()
  expect(f.look()).toBe('writing')
  await f.finish({ ok: true, text: 'What is on the menu?' })
  expect(f.assistant.send).toHaveBeenCalledExactlyOnceWith(
    'What is on the menu?',
    expect.any(Number),
  )
  expect(f.box().value).toBe('')
  expect(f.isOpen(), 'letting go is no press').toBe(true)
})

it('leaves spoken words in the box beside typed ones', async () => {
  const f = floating()
  await userEvent.click(f.button())
  await userEvent.fill(f.box(), 'Tell the kitchen')
  f.down()
  await isSpokenTo(f)
  await f.tell({ phase: 'listening' })
  f.up()
  await f.finish({ ok: true, text: 'that we are late' })
  expect(f.box().value).toBe('Tell the kitchen that we are late')
  expect(f.assistant.send).not.toHaveBeenCalled()
})

it('leaves spoken words in the box while a card waits', async () => {
  const f = floating()
  f.down()
  await isSpokenTo(f)
  await f.tell({ phase: 'listening' })
  f.up()
  f.assistant.cards.value = f.assistant.record.value.transcript.items
  await nextTick()
  await f.finish({ ok: true, text: 'Go on' })
  expect(f.assistant.send).not.toHaveBeenCalled()
  expect(f.box().value).toBe('Go on')
})

/** Holds the button, says it and lets go. */
async function says(f: ReturnType<typeof floating>, text: string) {
  const before = f.voice.start.mock.calls.length
  f.down()
  await expect.poll(() => f.voice.start.mock.calls.length).toBe(before + 1)
  await f.tell({ phase: 'listening' })
  f.up()
  await f.finish({ ok: true, text })
}

it('puts card numbers on the side of the first words in a list', async () => {
  const f = floating()
  await says(f, 'Plan')
  const arabic = 'راجع الملف.'
  const french = 'Lire le plan.'
  for (const first of [arabic, french]) {
    const second = first === arabic ? french : arabic
    const text = `1. ${first}\n2. ${second}`
    f.assistant.answer.value = { kind: 'assistant', id: 'plan', text, streaming: false }
    await nextTick()
    const rows = f.m.q('assistant-answer').querySelectorAll('ol > li')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      const marker = getComputedStyle(row, '::before')
      const style = getComputedStyle(row)
      const rtl = first === arabic
      expect(rtl ? marker.right : marker.left).toBe('12px')
      expect(rtl ? style.paddingRight : style.paddingLeft).toBe('34px')
    }
  }
})

it('sends spoken words that waited for a card with the next sentence, as one message', async () => {
  const f = floating()
  const card = f.assistant.record.value.transcript.items
  f.assistant.cards.value = card
  await says(f, 'Read me the menu.')
  await says(f, 'Only the soups.')
  f.assistant.cards.value = []
  await nextTick()
  f.assistant.cards.value = [...card]
  await says(f, 'And the prices.')
  expect(f.box().value).toBe('Read me the menu. Only the soups. And the prices.')
  f.assistant.cards.value = []
  await nextTick()
  expect(f.assistant.send, 'an answered card sends nothing').not.toHaveBeenCalled()

  await says(f, 'Thank you.')
  expect(f.assistant.send).toHaveBeenCalledExactlyOnceWith(
    'Read me the menu. Only the soups. And the prices. Thank you.',
    expect.any(Number),
  )
  expect(f.box().value).toBe('')
  await says(f, 'What is on tomorrow?')
  expect(f.assistant.send).toHaveBeenLastCalledWith('What is on tomorrow?', expect.any(Number))
})

it('lets spoken words wait on when the person writes an answer on the card', async () => {
  const f = floating()
  const questions = [{ id: 'size', prompt: 'How many?', options: [] }]
  f.assistant.cards.value = record([
    { type: 'user_input_request', id: 'req_size', prompt: 'A table', questions },
  ]).transcript.items
  await says(f, 'By the window.')
  await userEvent.fill(f.m.q('assistant').querySelector('[data-cy="user-input-card"] input')!, '4')
  f.assistant.cards.value = []
  await says(f, 'Thank you.')
  expect(f.assistant.send).toHaveBeenCalledExactlyOnceWith(
    'By the window. Thank you.',
    expect.any(Number),
  )
})

it('sends nothing by itself once the person typed in the box, also the very words it held', async () => {
  const f = floating()
  f.assistant.cards.value = f.assistant.record.value.transcript.items
  await says(f, 'Tell the kitchen')
  await userEvent.fill(f.box(), 'Tell the kitchen now')
  await userEvent.fill(f.box(), 'Tell the kitchen')
  f.assistant.cards.value = []
  await says(f, 'that we are late')
  expect(f.box().value).toBe('Tell the kitchen that we are late')
  expect(f.assistant.send).not.toHaveBeenCalled()

  await userEvent.fill(f.box(), '')
  await says(f, 'No')
  expect(f.assistant.send).toHaveBeenCalledExactlyOnceWith('No', expect.any(Number))
  await userEvent.fill(f.box(), 'No')
  await says(f, 'soup today')
  expect(f.box().value).toBe('No soup today')
  expect(f.assistant.send).toHaveBeenCalledOnce()
})

it('forgets a hold that ended before it listened, and says when it heard nothing', async () => {
  const f = floating()
  f.down()
  await isSpokenTo(f)
  f.up()
  expect(f.voice.cancel).toHaveBeenCalledOnce()
  await nextTick()
  expect(f.look()).toBe('rest')

  f.down()
  await expect.poll(() => f.voice.start.mock.calls.length).toBe(2)
  await f.tell({ phase: 'listening' })
  f.up()
  await f.finish({ ok: false, error: 'empty' })
  expect(f.m.q('assistant-doing').textContent).toBe('I heard nothing.')
  f.assistant.hasStopped.value = true
  await nextTick()
  expect(f.m.q('assistant-doing').textContent).toBe('Stopped. I heard nothing.')
  expect(f.assistant.send).not.toHaveBeenCalled()
})

it('leaves the keyboard where it was while one speaks, and takes it at a click', async () => {
  const f = floating()
  const elsewhere = document.body.appendChild(document.createElement('textarea'))
  elsewhere.focus()
  f.down()
  await isSpokenTo(f)
  await f.tell({ phase: 'listening', heard: 'What' })
  expect(document.activeElement).toBe(elsewhere)
  f.up()
  await f.finish({ ok: true, text: 'What is on the menu?' })
  expect(f.isOpen()).toBe(true)
  expect(document.activeElement).toBe(elsewhere)
  await userEvent.click(f.button())
  expect(f.isOpen()).toBe(false)
  await userEvent.click(f.button())
  await expect.poll(() => document.activeElement).toBe(f.box())
  elsewhere.remove()
})

it('is moved by a drag, which neither speaks nor opens it', async () => {
  localStorage.setItem('brobot2.assistantPlace', '0.5 0.5')
  const f = floating()
  const { left } = f.button().getBoundingClientRect()
  f.down()
  f.move(-60)
  await nextTick()
  expect(f.button().getBoundingClientRect().left - left, 'under the hand').toBeCloseTo(-60, 0)
  await new Promise((resolve) => setTimeout(resolve, 450))
  f.up()
  expect(f.voice.start).not.toHaveBeenCalled()
  expect(f.isOpen()).toBe(false)
  await expect.poll(() => localStorage.getItem('brobot2.assistantPlace')).not.toBe('0.5 0.5')
})

it('records from the press, and says so once it is held', async () => {
  const f = floating(undefined, true)
  f.down()
  await isSpokenTo(f)
  await f.tell({ phase: 'listening', level: 0.8, heard: 'What' })
  expect(f.look(), 'it can still become a click').toBe('rest')
  expect(f.isOpen()).toBe(false)
  expect(f.assistant.stop).not.toHaveBeenCalled()
  await expect.poll(f.look).toBe('listening')
  expect(f.assistant.getReady).toHaveBeenCalled()
  expect(f.m.q('assistant-heard').textContent).toContain('What')
  expect(f.assistant.stop).toHaveBeenCalledOnce()
  f.up()
  await f.finish({ ok: true, text: 'What is on the menu?' })
  expect(f.voice.start).toHaveBeenCalledOnce()
  expect(f.assistant.send).toHaveBeenCalledExactlyOnceWith(
    'What is on the menu?',
    expect.any(Number),
  )
})

it.each(['click', 'drag'])('forgets what it recorded when the press was a %s', async (what) => {
  const f = floating(undefined, true)
  f.down()
  await isSpokenTo(f)
  await f.tell({ phase: 'listening', heard: 'What' })
  if (what === 'drag') f.move(-60)
  else f.up()
  await nextTick()
  expect(f.voice.cancel).toHaveBeenCalledOnce()
  expect(f.look()).toBe('rest')
  expect(f.m.all('assistant-heard')).toHaveLength(0)
  expect(f.assistant.stop).not.toHaveBeenCalled()
  expect(f.assistant.send).not.toHaveBeenCalled()
})

/** Something is read aloud in this window; tells whether it goes on. */
async function readingAloud(): Promise<() => boolean> {
  const voice = { id: 'fictional-voice', name: 'Fictional Voice', note: 'Text goes to a service.' }
  let end!: (result: SpokenResult) => void
  const speaking: SpeakingClient = {
    read: async () => ({ chosen: voice, plugins: [voice], decided: true }),
    choose: () => Promise.reject(new Error('Unexpected call')),
    onChanged: () => () => {},
    speak: () => new Promise((resolve) => (end = resolve)),
    onPhase: () => () => {},
    stop: async () => end({ ok: false, error: null }),
  }
  vi.stubGlobal('api', { ...window.api, speaking })
  const item = {
    kind: 'assistant',
    id: 'fictional-words',
    text: 'The menu.',
    streaming: false,
    endsTurn: true,
    at: 1000,
  }
  const m = mount(
    defineComponent(() => {
      provideReadAloud(() => ({ sessionId: 'fictional-session', meta: null }), ref('Mira'))
      return () => h(AssistantMessage, { item: item as never })
    }),
    {},
  )
  await expect.poll(() => m.all('read-aloud').length).toBe(1)
  const button = m.q('read-aloud')
  button.click()
  const reads = (): boolean => button.textContent!.trim() === 'Stop'
  await expect.poll(reads).toBe(true)
  onTestFinished(() => end({ ok: true }))
  return reads
}

it.each(['click', 'drag'])('lets a text be read on when the press was a %s', async (what) => {
  const reads = await readingAloud()
  const f = floating(undefined, true)
  f.down()
  // Long enough for a recording to begin, too short for a hold.
  await new Promise((resolve) => setTimeout(resolve, 100))
  if (what === 'drag') f.move(-60)
  else f.up()
  await new Promise((resolve) => setTimeout(resolve, 450))
  expect(reads()).toBe(true)
  expect(f.isOpen()).toBe(what === 'click')
  expect(f.voice.start).not.toHaveBeenCalled()
})

it('ends what is read aloud once it is held, before it listens', async () => {
  const reads = await readingAloud()
  const f = floating(undefined, true)
  f.down()
  await isSpokenTo(f)
  await expect.poll(reads).toBe(false)
  expect(f.isOpen()).toBe(true)
  f.up()
})

it('asks for the microphone only for a real hold', async () => {
  const f = floating(undefined, false)
  await userEvent.click(f.button())
  await new Promise((resolve) => setTimeout(resolve, 450))
  expect(f.voice.start).not.toHaveBeenCalled()
  f.down()
  await isSpokenTo(f)
  expect(f.look()).toBe('opening')
})

it('stays where it is while the hand that holds it moves, and still ends at letting go', async () => {
  const f = floating()
  f.down()
  await isSpokenTo(f)
  await f.tell({ phase: 'listening' })
  f.move(-60)
  await nextTick()
  f.up()
  expect(f.voice.stop).toHaveBeenCalledOnce()
  await f.finish({ ok: true, text: 'What is on the menu?' })
  expect(f.assistant.send).toHaveBeenCalledExactlyOnceWith(
    'What is on the menu?',
    expect.any(Number),
  )
  expect(localStorage.getItem('brobot2.assistantPlace')).toBeNull()
})

it.each(['assistant-button', 'voice-mic'])(
  'sends nothing when %s is let go pulled away, and says so before',
  async (which) => {
    const f = floating()
    if (which === 'voice-mic') await userEvent.click(f.button())
    const on = f.m.q(which)
    f.down(on)
    await isSpokenTo(f)
    f.move(-90, on)
    await nextTick()
    expect(f.look(), 'also before it listens').toBe('cancelling')
    await f.tell({ phase: 'listening', level: 0.8, heard: 'What is' })
    expect(f.look()).toBe('cancelling')
    expect(f.m.q('assistant-doing').textContent).toBe('Let go to cancel.')
    f.up(on)
    await nextTick()
    expect(f.voice.cancel).toHaveBeenCalledOnce()
    expect(f.voice.stop).not.toHaveBeenCalled()
    expect(f.look()).toBe('rest')
    expect(f.m.q('assistant-doing').textContent).toBe('')
    expect(f.isOpen(), 'letting go is no press').toBe(true)
    await f.finish({ ok: true, text: 'What is on the menu?' })
    expect(f.assistant.send).not.toHaveBeenCalled()
    expect(f.box().value).toBe('')
    expect(localStorage.getItem('brobot2.assistantPlace'), 'it was not dragged').toBeNull()
  },
)

it('says that letting go cancels when the hand was pulled away before the hold began', async () => {
  const f = floating()
  await userEvent.click(f.button())
  const microphone = f.m.q('voice-mic')
  f.down(microphone)
  f.move(-90, microphone)
  await isSpokenTo(f)
  await f.tell({ phase: 'listening' })
  expect(f.look()).toBe('cancelling')
  f.move(-40, microphone)
  await nextTick()
  expect(f.look()).toBe('listening')
  f.move(-90, microphone)
  f.up(microphone)
  expect(f.voice.cancel).toHaveBeenCalledOnce()
  expect(f.assistant.send).not.toHaveBeenCalled()
})

it('sends as usual once the hand came back, and at the next hold', async () => {
  const f = floating()
  f.down()
  await isSpokenTo(f)
  await f.tell({ phase: 'listening' })
  f.move(-90)
  await nextTick()
  expect(f.look()).toBe('cancelling')
  f.move(-40)
  await nextTick()
  expect(f.look()).toBe('listening')
  f.up()
  await f.finish({ ok: true, text: 'What is on the menu?' })
  expect(f.assistant.send).toHaveBeenCalledOnce()

  f.down()
  await expect.poll(() => f.voice.start.mock.calls.length).toBe(2)
  await f.tell({ phase: 'listening' })
  f.move(-90)
  f.up()
  await says(f, 'And tomorrow?')
  expect(f.assistant.send).toHaveBeenLastCalledWith('And tomorrow?', expect.any(Number))
  expect(f.assistant.send).toHaveBeenCalledTimes(2)
})

it.each(['typing', 'closing'])('stops listening at %s, and sends nothing', async (how) => {
  const f = floating()
  await userEvent.click(f.button())
  await userEvent.click(f.m.q('voice-mic'))
  await isSpokenTo(f)
  await f.tell({ phase: 'listening', heard: 'What is' })
  if (how === 'typing') await userEvent.type(f.box(), 'x')
  else await userEvent.click(f.m.q('assistant-close'))
  expect(f.voice.cancel).toHaveBeenCalledOnce()
  await f.finish({ ok: true, text: 'What is on the menu?' })
  expect(f.assistant.send).not.toHaveBeenCalled()
  expect(f.box().value).toBe(how === 'typing' ? 'x' : '')
})

it('keeps what is being written down when it is closed, and sends it', async () => {
  const f = floating()
  f.down()
  await isSpokenTo(f)
  await f.tell({ phase: 'listening' })
  f.up()
  await nextTick()
  await userEvent.click(f.m.q('assistant-close'))
  expect(f.isOpen()).toBe(false)
  expect(f.look()).toBe('writing')
  await f.finish({ ok: true, text: 'What is on the menu?' })
  expect(f.assistant.send).toHaveBeenCalledExactlyOnceWith(
    'What is on the menu?',
    expect.any(Number),
  )
})

/** The window's own microphone; a plugin writes it down once `answer` is called. */
async function openWithAPlugin() {
  const audio = aMadeUpVoice()
  const chosen = { id: 'fictional-speech', name: 'Fictional Speech', note: 'Goes nowhere.' }
  let answer!: (result: DictationResult) => void
  const asked = () =>
    vi.fn<DictationClient['transcribe']>(() => new Promise((resolve) => (answer = resolve)))
  /** The whole recording, and the words so far, which go before it where a machine is slow. */
  const [transcribe, soFar] = [asked(), asked()]
  const cancel = vi.fn(async () => {})
  let state: DictationState = { chosen, plugins: [chosen] }
  let changed = (): void => {}
  const f = floating({
    read: async () => state,
    choose: async () => state,
    onChanged: (listener) => {
      changed = listener
      return () => {}
    },
    microphone: async () => true,
    transcribe: (...all) => (all[3] ? soFar : transcribe)(...all),
    cancel,
  })
  await userEvent.click(f.button())
  await audio.resume()
  await expect.poll(() => f.m.all('dictation-who').length).toBe(1)
  return {
    f,
    transcribe,
    soFar,
    cancel,
    answer: (result: DictationResult) => answer(result),
    /** A whole list of the plugins came, and the chosen one is not among them. */
    pluginIsGone: () => {
      state = { chosen: null, plugins: [] }
      changed()
    },
  }
}

async function speakingToAPlugin() {
  const opened = await openWithAPlugin()
  await userEvent.click(opened.f.m.q('voice-mic'))
  await expect.poll(opened.f.look).toBe('listening')
  return opened
}

async function spokenToAPlugin() {
  const speaking = await speakingToAPlugin()
  await new Promise((resolve) => setTimeout(resolve, 150))
  await userEvent.click(speaking.f.m.q('voice-mic'))
  await expect.poll(() => speaking.transcribe.mock.calls.length).toBe(1)
  return speaking
}

it('shows what a plugin has heard so far, and sends nothing of it yet', async () => {
  const { f, soFar, answer } = await speakingToAPlugin()
  await expect.poll(() => soFar.mock.calls.length, { timeout: 4_000 }).toBe(1)
  answer({ ok: true, text: 'What is on' })
  await expect.poll(() => f.m.q('assistant-heard').textContent).toContain('What is on')
  expect(f.look()).toBe('listening')
  expect(f.box().value).toBe('')
  expect(f.assistant.send).not.toHaveBeenCalled()
})

it('keeps what a plugin is still writing down when it is closed, and sends it', async () => {
  const { f, transcribe, cancel, answer } = await spokenToAPlugin()
  await userEvent.click(f.m.q('assistant-close'))
  expect(f.isOpen()).toBe(false)
  answer({ ok: true, text: 'What is on the menu?' })
  // Started and stopped by a click: nobody let go of anything.
  await expect
    .poll(() => f.assistant.send.mock.calls)
    .toEqual([['What is on the menu?', undefined]])
  expect(cancel).not.toHaveBeenCalledWith(transcribe.mock.calls[0]![0])
})

it('says that a plugin heard nothing, and is ready for the next word', async () => {
  const { f, answer } = await spokenToAPlugin()
  answer({ ok: true, text: '' })
  await expect.poll(() => f.m.q('assistant-doing').textContent).toBe('I heard nothing.')
  expect(f.m.host.textContent).not.toContain('Discard')
  expect(f.m.q('voice-mic').matches(':disabled')).toBe(false)
  await userEvent.click(f.m.q('voice-mic'))
  await expect.poll(f.look).toBe('listening')
  expect(f.assistant.send).not.toHaveBeenCalled()
})

it('says nothing of a microphone it cannot open to somebody who only clicks', async () => {
  const { f } = await openWithAPlugin()
  await userEvent.click(f.m.q('assistant-close'))
  const microphone = vi
    .mocked(navigator.mediaDevices.getUserMedia)
    .mockClear()
    .mockRejectedValue(new DOMException('None here.', 'NotFoundError'))
  f.down()
  await expect.poll(() => microphone.mock.calls.length).toBe(1)
  await new Promise((resolve) => setTimeout(resolve, 20))
  f.up()
  await expect.poll(f.isOpen).toBe(true)
  expect(f.m.host.textContent).not.toContain(VOICE_ERRORS.audio)

  f.down()
  // A real hold says it.
  await expect.poll(() => f.m.host.textContent).toContain(VOICE_ERRORS.audio)
  f.up()
})

it('keeps a recording that failed when it is held again, and sends it at Try again', async () => {
  const { f, transcribe, answer } = await spokenToAPlugin()
  answer({ ok: false, error: 'Fictional Speech is away.' })
  await expect.poll(() => f.m.host.textContent).toContain('Fictional Speech is away.')
  await userEvent.click(f.m.q('assistant-close'))

  const microphone = vi.mocked(navigator.mediaDevices.getUserMedia).mockClear()
  f.down()
  await expect.poll(f.isOpen).toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(f.look()).toBe('rest')
  f.up()
  expect(microphone).not.toHaveBeenCalled()
  expect(f.m.host.textContent).toContain('Fictional Speech is away.')

  const again = [...f.m.host.querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === 'Try again',
  )!
  await userEvent.click(again)
  await expect.poll(() => transcribe.mock.calls.length).toBe(2)
  answer({ ok: true, text: 'What is on the menu?' })
  await expect
    .poll(() => f.assistant.send.mock.calls)
    .toEqual([['What is on the menu?', undefined]])
})

it('has this Mac write down what its plugin could not, once the plugin turns out not to be installed', async () => {
  const { f, transcribe, answer, pluginIsGone } = await spokenToAPlugin()
  answer({ ok: false, error: null })
  await expect.poll(() => f.m.host.textContent).toContain("Couldn't reach Fictional Speech.")
  pluginIsGone()
  await expect.poll(() => f.m.all('dictation-who').length).toBe(0)
  expect(transcribe).toHaveBeenCalledOnce()

  const again = [...f.m.host.querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === 'Try again',
  )!
  await userEvent.click(again)
  await expect
    .poll(() => transcribe.mock.calls.map((call) => call[1]))
    .toEqual(['fictional-speech', null])
  answer({ ok: true, text: 'What is on the menu?' })
  await expect
    .poll(() => f.assistant.send.mock.calls)
    .toEqual([['What is on the menu?', undefined]])
})

it('keeps what its plugin never heard, although this Mac finds no speech in it', async () => {
  const { f, transcribe, answer, pluginIsGone } = await spokenToAPlugin()
  answer({ ok: false, error: null })
  await expect.poll(() => f.m.host.textContent).toContain("Couldn't reach Fictional Speech.")
  pluginIsGone()
  await expect.poll(() => f.m.all('dictation-who').length).toBe(0)
  const again = () =>
    [...f.m.host.querySelectorAll('button')].find((one) => one.textContent?.trim() === 'Try again')
  await userEvent.click(again()!)
  await expect.poll(() => transcribe.mock.calls.length).toBe(2)
  answer({ ok: false, error: VOICE_ERRORS.empty })
  await expect.poll(() => f.m.host.textContent).toContain(VOICE_ERRORS.empty)
  expect(again()).toBeDefined()
  expect(f.assistant.send).not.toHaveBeenCalled()
})

it('has room for every button when macOS does not allow this Mac to write it down', async () => {
  const { f, transcribe, answer, pluginIsGone } = await spokenToAPlugin()
  answer({ ok: false, error: null })
  await expect.poll(() => f.m.host.textContent).toContain("Couldn't reach Fictional Speech.")
  pluginIsGone()
  await expect.poll(() => f.m.all('dictation-who').length).toBe(0)
  await userEvent.click(
    f.m.all('notice-fix').find((one) => one.textContent?.trim() === 'Try again')!,
  )
  await expect.poll(() => transcribe.mock.calls.length).toBe(2)
  answer({ ok: false, error: VOICE_ERRORS.speech })
  await expect.poll(() => f.m.all('notice-fix').length).toBe(3)
  const row = f.m.q('recording-kept')
  for (const one of [row, row.querySelector<HTMLElement>('.notice-words')!])
    expect(one.scrollWidth).toBeLessThanOrEqual(one.clientWidth)
})

it('lets go of a recording in which its plugin heard nothing at the second try', async () => {
  const { f, transcribe, answer } = await spokenToAPlugin()
  answer({ ok: false, error: null })
  await expect.poll(() => f.m.host.textContent).toContain("Couldn't reach Fictional Speech.")
  const again = () =>
    [...f.m.host.querySelectorAll('button')].find((one) => one.textContent?.trim() === 'Try again')
  await userEvent.click(again()!)
  await expect.poll(() => transcribe.mock.calls.length).toBe(2)
  answer({ ok: true, text: '' })
  await expect.poll(again).toBeUndefined()
  await expect.poll(() => f.m.host.textContent).not.toContain("Couldn't reach Fictional Speech.")
  expect(f.assistant.send).not.toHaveBeenCalled()
})

it('tells its work by its colour also while it is closed', async () => {
  const f = floating()
  expect(f.look()).toBe('rest')
  f.doing.value = 'Reading…'
  await nextTick()
  expect(f.isOpen()).toBe(false)
  expect(f.look()).toBe('working')
})

/** The window over cards in a low window, with what a person sees of them. */
async function inALowWindow() {
  const { innerWidth, innerHeight } = window
  onTestFinished(() => page.viewport(innerWidth, innerHeight))
  await page.viewport(1024, 400)
  const f = floating()
  f.assistant.said.value = 'What is on the menu today?'
  const popup = f.m.q('assistant')
  const above = popup.querySelector<HTMLElement>('.above')!
  const card = () => popup.querySelector<HTMLElement>('[data-request-id]')!
  return {
    f,
    popup,
    above,
    card,
    cards: record([permission('req_1'), permission('req_2')]).transcript.items,
    /** Where the first card begins, from the top of what scrolls. */
    fromTop: () =>
      Math.round(card().getBoundingClientRect().top - above.getBoundingClientRect().top),
  }
}

it('keeps the message box and Stop in sight below a card too tall for the window', async () => {
  const { f, popup, above, card, cards, fromTop } = await inALowWindow()
  f.assistant.cards.value = cards.slice(0, 1)
  await userEvent.click(f.button())
  await expect.poll(fromTop).toBe(8)
  expect(above.scrollHeight).toBeGreaterThan(above.clientHeight + 20)

  const below = [f.box(), f.m.q('interrupt-session')]
  const places = () => below.map((one) => one.getBoundingClientRect().top)
  const before = places()
  const answers = permissionButtons(card())
  expect(answers.map((one) => one.dataset['permissionDecision'])).toEqual(['allow', 'deny'])
  for (const part of [f.m.q('assistant-heard'), ...answers]) {
    part.scrollIntoView({ block: 'nearest' })
    expect(reachable(part), part.textContent!).toBe(true)
    expect(below.map(reachable)).toEqual([true, true])
    expect(places()).toEqual(before)
  }
  expect(popup.scrollHeight).toBeLessThanOrEqual(popup.clientHeight)
})

it('begins at the top of a card that comes while it is open, and of the next once it is answered', async () => {
  const { f, card, cards, fromTop } = await inALowWindow()
  await userEvent.click(f.button())
  f.assistant.cards.value = cards
  await expect.poll(() => f.m.all('permission-deny').length).toBe(2)
  await expect.poll(fromTop).toBe(8)
  await userEvent.click(f.m.all('permission-deny')[0]!)
  expect(f.assistant.decided).toHaveBeenCalledOnce()
  f.assistant.cards.value = cards.slice(1)
  await expect.poll(() => card().dataset['requestId']).toBe('req_2')
  await expect.poll(fromTop).toBe(8)
})

it.each([
  ['settled elsewhere', false],
  ['settled elsewhere after an answer here was refused', true],
])('leaves the person where they read as the card before is %s', async (_, isTriedHere) => {
  const { f, above, card, cards, fromTop } = await inALowWindow()
  f.assistant.cards.value = cards
  await userEvent.click(f.button())
  await expect.poll(fromTop).toBe(8)
  // Refused, it stays open.
  if (isTriedHere) await userEvent.click(f.m.all('permission-deny')[0]!)
  const last = f.m.all('permission-deny')[1]!
  last.scrollIntoView({ block: 'nearest' })
  f.assistant.cards.value = cards.slice(1)
  await expect.poll(() => card().dataset['requestId']).toBe('req_2')
  await settleFrames()
  expect(reachable(last)).toBe(true)
  expect(fromTop()).toBeLessThan(0)
  const { scrollTop } = above
  f.assistant.cards.value = [...cards.slice(1), ...record([permission('req_3')]).transcript.items]
  await settleFrames()
  expect(above.scrollTop, 'a further card moves nothing').toBe(scrollTop)
})
