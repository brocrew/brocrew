import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { computed, defineComponent, h, nextTick, provide, ref, type Component } from 'vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { providePlaceNavigator } from '../../src/renderer/src/composables/usePlaceNavigator'
import { dropTheirDrafts } from '../../src/renderer/src/lib/archive-and-delete'
import { createDraftBook, draftedConversations, draftKey } from '../../src/renderer/src/lib/drafts'
import { keepDraftsOnDisk } from '../../src/renderer/src/lib/kept-drafts'
import type { ClientComposerApi } from '../../src/shared/client-composer-api'
import type { SavedDrafts } from '../../src/shared/saved-drafts'
import type { DictationClient, DictationResult, DictationState } from '../../src/shared/dictation'
import { VOICE_ERRORS } from '../../src/shared/voice'
import { desktopClient } from '../lib/desktop-client'
import { inertVoice } from '../lib/inert-window-api'
import { userEvent } from 'vitest/browser'
import { mount, unmountAll } from './harness'

const SPEECH = {
  id: 'fictional-speech',
  name: 'Fictional Speech',
  note: 'Recordings go to a fictional service, which forgets them.',
}
afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
})

/** Real sound from this page, in place of a microphone. */
function microphone() {
  const audio = new AudioContext()
  const tone = audio.createOscillator()
  const out = audio.createMediaStreamDestination()
  tone.connect(out)
  tone.start()
  const asked = vi
    .spyOn(navigator.mediaDevices, 'getUserMedia')
    .mockImplementation(async () => out.stream.clone())
  return { asked, stream: out.stream, audio }
}

function client(state: DictationState, supported = false) {
  let changed: (() => void) | undefined
  const answers: ((result: DictationResult) => void)[] = []
  const dictation = {
    read: vi.fn(async () => state),
    choose: vi.fn(async (id: string | null) => {
      state = { ...state, chosen: state.plugins?.find((one) => one.id === id) ?? null }
      return state
    }),
    onChanged: (listener: () => void) => {
      changed = listener
      return () => {
        changed = undefined
      }
    },
    microphone: vi.fn(async () => true),
    transcribe: vi.fn<DictationClient['transcribe']>(
      () => new Promise((resolve) => answers.push(resolve)),
    ),
    cancel: vi.fn(async () => {}),
  } satisfies DictationClient
  const unused = (): never => {
    throw new Error('Unexpected attachment')
  }
  const voice = { ...inertVoice, supported, openSettings: vi.fn(async () => {}) }
  const composer: ClientComposerApi = {
    voice,
    dictation,
    chooseAttachment: unused,
    pathForDroppedFile: unused,
    handDroppedPaths: unused,
    pasteImage: unused,
  }
  const api = desktopClient(
    unused,
    () => undefined,
    undefined,
    undefined,
    () => composer,
  )
  return {
    api,
    dictation,
    voice,
    /** Chosen in another BroCrew on this computer, which doesn't tell this one. */
    quietly: (next: DictationState) => {
      state = next
    },
    say: async (next: DictationState) => {
      state = next
      changed?.()
      await nextTick()
      await nextTick()
    },
    answer: async (result: DictationResult) => {
      answers.shift()!(result)
      await nextTick()
      await nextTick()
    },
  }
}

/** A window with one message box, over the draft of the conversation on screen. */
async function messageBox(
  state: DictationState = { chosen: SPEECH, plugins: [SPEECH] },
  own = false,
  room = 250,
  boxOf = (draft: string) => draft,
  /** Without a draft book, as in the assistant's window: the box keeps its words itself. */
  alone: false | { hearsAlong: boolean } = false,
) {
  const c = client(state, own)
  const openPlugins = vi.fn()
  const drafts = createDraftBook()
  drafts.write('first', 'Keep my draft')
  const on = ref<string | null>('first')
  const words = ref('Keep my words')
  const dictated: string[] = []
  const box = ref<{ hearing: { level: number; heard: string; active: boolean } } | null>(null)
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, c.api)
        const nowhere = computed(() => null)
        const [back, forward] = [vi.fn(), vi.fn()]
        providePlaceNavigator({
          backTo: nowhere,
          forwardTo: nowhere,
          back,
          forward,
          openPlugins,
        })
        // Room above, where the menu opens.
        return () =>
          h('div', { style: { paddingTop: `${room}px` } }, [
            on.value &&
              alone &&
              h(PromptComposer as Component, {
                ref: box,
                hearsAlong: alone.hearsAlong,
                state: 'idle',
                draft: words.value,
                'onUpdate:draft': (text: string) => (words.value = text),
                onDictated: (said: string) => dictated.push(said),
              }),
            on.value &&
              !alone &&
              h(PromptComposer as Component, {
                ref: box,
                key: boxOf(on.value),
                state: 'idle',
                draft: drafts.read(on.value),
                handing: drafts.paths.handing(on.value),
                'onUpdate:draft': (text: string) => drafts.write(on.value!, text),
              }),
          ])
      },
    }),
    {},
    { width: 700, height: 500 },
  )
  await nextTick()
  await nextTick()
  const mic = () => m.q('voice-mic') as HTMLButtonElement
  const press = async (cy: string) => {
    m.q(cy).click()
    await nextTick()
  }
  return {
    ...c,
    m,
    openPlugins,
    drafts,
    on,
    words,
    dictated,
    hearing: () => box.value!.hearing,
    mic,
    press,
    menuIsOpen: () => m.q('dictation-menu').matches(':popover-open'),
    who: () => m.all('dictation-who').map((one) => one.textContent!.trim()),
    marked: () =>
      [...m.q('dictation-menu').querySelectorAll<HTMLElement>('[aria-pressed]')]
        .filter((one) => one.ariaPressed === 'true')
        .map((one) => one.dataset.cy),
    async speak() {
      await press('voice-mic')
      await expect.poll(() => mic().ariaLabel).toBe('Stop recording')
      await new Promise((resolve) => setTimeout(resolve, 150))
      await press('voice-mic')
      await expect.poll(() => c.dictation.transcribe.mock.calls.length).toBeGreaterThan(0)
    },
    fix: (label: string) =>
      m.all('notice-fix').find((one) => one.textContent?.trim() === label) as HTMLButtonElement,
  }
}

it('does not offer a previously ready plugin while the picker refresh is pending', async () => {
  const old = { chosen: SPEECH, plugins: [SPEECH] }
  const b = await messageBox(old, true)
  const unavailable = 'Set up the fictional plugin to dictate.'
  let answer!: (state: DictationState) => void
  const fresh = new Promise<DictationState>((resolve) => (answer = resolve))
  b.dictation.read.mockImplementation((wait?: true) => (wait ? fresh : Promise.resolve(old)))

  await b.press('dictation-who')
  await expect.poll(b.menuIsOpen).toBe(true)
  expect(b.dictation.read).toHaveBeenCalledWith(true)
  expect(b.m.all(`dictation-choose-${SPEECH.id}`)).toEqual([])
  expect(b.m.q('dictation-choose-own').textContent).toContain('This Mac')
  answer({ chosen: { ...SPEECH, unavailable }, plugins: [{ ...SPEECH, unavailable }] })
  await expect.poll(() => b.m.q('dictation-menu').textContent).toContain(unavailable)
  expect(b.m.all(`dictation-choose-${SPEECH.id}`)).toEqual([])
})

it('shows the chosen plugin’s reason at the microphone without starting a recording', async () => {
  const reason = 'Set up the fictional plugin to dictate.'
  const b = await messageBox({
    chosen: { ...SPEECH, unavailable: reason },
    plugins: [{ ...SPEECH, unavailable: reason }],
  })
  await b.press('voice-mic')
  await expect.poll(b.menuIsOpen).toBe(true)
  await expect.poll(() => b.m.q('dictation-menu').textContent).toContain(reason)
  expect(b.m.all(`dictation-choose-${SPEECH.id}`)).toEqual([])
  expect(b.dictation.microphone).not.toHaveBeenCalled()
  expect(b.dictation.choose).not.toHaveBeenCalled()
})

it('can check again from the microphone when every plugin needs setup', async () => {
  const b = await messageBox(
    {
      chosen: null,
      plugins: [{ ...SPEECH, unavailable: 'Finish the fictional setup.' }],
    },
    true,
  )
  b.quietly({ chosen: null, plugins: [SPEECH] })
  await b.press('dictation-who')
  await expect.poll(b.menuIsOpen).toBe(true)
  await expect.poll(() => b.m.all(`dictation-choose-${SPEECH.id}`).length).toBe(1)
})

it('shows on a Mac only the microphone until there are two to choose from, then who it is', async () => {
  const b = await messageBox({ chosen: null, plugins: [] }, true)
  expect(b.mic().title).toBe('Speech becomes text on this Mac.')
  expect(b.who()).toEqual([])
  await b.say({ chosen: null, plugins: [SPEECH] })
  expect(b.who()).toEqual(['This Mac'])
  await b.press('dictation-who')
  await expect.poll(b.menuIsOpen).toBe(true)
  const words = b.m.q('dictation-menu').textContent
  for (const said of ['Dictation on this computer', 'This Mac', SPEECH.name, SPEECH.note])
    expect(words).toContain(said)
  expect(b.marked()).toEqual(['dictation-choose-own'])
  const menu = b.m.q('dictation-menu').getBoundingClientRect()
  const above = b.mic().getBoundingClientRect().top - menu.bottom
  expect(above).toBeGreaterThanOrEqual(0)
  expect(above).toBeLessThan(20)
  await b.press(`dictation-choose-${SPEECH.id}`)
  expect(b.dictation.choose).toHaveBeenCalledExactlyOnceWith(SPEECH.id)
  await expect.poll(b.who).toEqual([SPEECH.name])
  expect(b.menuIsOpen()).toBe(false)
  expect(b.mic().title).toBe(SPEECH.note)
  await b.press('dictation-who')
  await expect.poll(() => b.m.all('dictation-choose-own').length).toBe(1)
  await b.press('dictation-choose-own')
  await expect.poll(b.who).toEqual(['This Mac'])
  expect(b.dictation.choose).toHaveBeenLastCalledWith(null)
})

it.each([
  { where: 'a message box', alone: false as const },
  { where: "the assistant's box", alone: { hearsAlong: true } },
])(
  'shows in $where who was chosen in another BroCrew once a person turns back to it',
  async ({ alone }) => {
    const { asked } = microphone()
    const nobody = { chosen: null, plugins: [SPEECH] }
    const b = await messageBox(nobody, true, 250, undefined, alone)
    const who = () => b.m.q('dictation-who').textContent?.trim()
    await expect.poll(who).toBe('This Mac')
    b.quietly({ chosen: SPEECH, plugins: [SPEECH] })
    window.dispatchEvent(new Event('focus'))
    await expect.poll(who).toBe(SPEECH.name)
    expect(b.mic().title).toBe(SPEECH.note)
    b.quietly(nobody)
    window.dispatchEvent(new Event('focus'))
    await expect.poll(who).toBe('This Mac')
    expect(asked).not.toHaveBeenCalled()
  },
)

it('opens the menu without recording on the first press where the computer has no way of its own', async () => {
  const { asked } = microphone()
  const b = await messageBox({ chosen: null, plugins: [SPEECH] })
  expect(b.who()).toEqual([])
  await b.press('voice-mic')
  await expect.poll(b.menuIsOpen).toBe(true)
  expect(b.marked()).toEqual([])
  await b.press(`dictation-choose-${SPEECH.id}`)
  await expect.poll(() => b.mic().title).toBe(SPEECH.note)
  expect(asked).not.toHaveBeenCalled()
  // One choice, and it is made: just the microphone.
  expect(b.who()).toEqual([])
  await b.press('voice-mic')
  await expect.poll(() => asked.mock.calls.length).toBe(1)
  expect(b.menuIsOpen()).toBe(false)
})

describe('a choice another BroCrew on this computer has made meanwhile', () => {
  const own: DictationState = { chosen: null, plugins: [SPEECH] }
  async function chosenElsewhere(boxOf?: (draft: string) => string) {
    const { asked } = microphone()
    const b = await messageBox({ chosen: SPEECH, plugins: [SPEECH] }, true, 250, boxOf)
    b.quietly(own)
    return { ...b, asked, start: vi.spyOn(b.voice, 'start') }
  }
  /** The next question to main, which it answers when it is told to. */
  function held(read: Mock<DictationClient['read']>) {
    let answer: (state: DictationState) => void = () => {}
    read.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    return (state: DictationState) => answer(state)
  }

  it('is the one the microphone records for', async () => {
    const b = await chosenElsewhere()
    await b.press('voice-mic')
    await expect.poll(() => b.start.mock.calls.length).toBe(1)
    expect(b.asked).not.toHaveBeenCalled()
    expect(b.who()).toEqual(['This Mac'])
  })

  it('leaves this Mac to dictate, and offers no choice, where no plugin turns speech into text', async () => {
    const { asked } = microphone()
    const b = await messageBox({ chosen: null, plugins: [] }, true)
    const start = vi.spyOn(b.voice, 'start')
    expect(b.who()).toEqual([])
    await b.press('voice-mic')
    await expect.poll(() => start.mock.calls.length).toBe(1)
    expect(b.menuIsOpen()).toBe(false)
    expect(asked).not.toHaveBeenCalled()
    expect(b.dictation.transcribe).not.toHaveBeenCalled()
    expect(b.dictation.choose).not.toHaveBeenCalled()
  })

  it('counts also when main tells of a change before it has answered', async () => {
    const b = await chosenElsewhere()
    const [first, second] = [held(b.dictation.read), held(b.dictation.read)]
    await b.press('voice-mic')
    await b.say(own)
    first({ chosen: SPEECH, plugins: [SPEECH] })
    await nextTick()
    expect(b.asked).not.toHaveBeenCalled()
    second(own)
    await expect.poll(() => b.start.mock.calls.length).toBe(1)
    expect(b.asked).not.toHaveBeenCalled()
  })

  it.each([
    ['is gone', null, undefined],
    ['holds another draft', 'second', () => 'the same box'],
  ])('starts no microphone once its message box %s', async (_, on, boxOf) => {
    const b = await chosenElsewhere(boxOf)
    const answer = held(b.dictation.read)
    await b.press('voice-mic')
    b.on.value = on
    await nextTick()
    answer(own)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(b.start).not.toHaveBeenCalled()
    expect(b.asked).not.toHaveBeenCalled()
  })
})

it('keeps its menu whole where there is little room above', async () => {
  const other = { id: 'fictional-other', name: 'Fictional Other', note: SPEECH.note.repeat(6) }
  const b = await messageBox({ chosen: null, plugins: [SPEECH, other] }, true, 120)
  await b.press('dictation-who')
  await expect.poll(b.menuIsOpen).toBe(true)
  const menu = b.m.q('dictation-menu')
  const at = menu.getBoundingClientRect()
  expect(at.top).toBeGreaterThanOrEqual(0)
  expect(at.bottom).toBeLessThanOrEqual(b.mic().getBoundingClientRect().top)
  expect(menu.scrollHeight).toBeGreaterThan(menu.clientHeight)
})

it('stops and keeps the recording although its plugin was removed while speaking', async () => {
  microphone()
  const b = await messageBox()
  await b.press('voice-mic')
  await expect.poll(() => b.mic().ariaLabel).toBe('Stop recording')
  await b.say({ chosen: null, plugins: [] })
  await b.press('voice-mic')
  expect(b.menuIsOpen()).toBe(false)
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(1)
  await b.answer({ ok: false, error: null })
  expect(b.m.q('recording-kept').textContent).toContain(`Couldn't reach ${SPEECH.name}.`)
})

it('leads to the plugins where dictation needs one', async () => {
  const b = await messageBox({ chosen: null, plugins: [] })
  await b.press('voice-mic')
  await expect.poll(b.menuIsOpen).toBe(true)
  expect(b.m.q('dictation-menu').textContent).toContain(
    'Needs a plugin that turns speech into text.',
  )
  await b.press('dictation-open-plugins')
  expect(b.openPlugins).toHaveBeenCalledOnce()
  expect(b.menuIsOpen()).toBe(false)
})

it('says nothing about plugins before they have answered, and asks when the menu opens', async () => {
  const b = await messageBox({ chosen: null, plugins: null })
  const asked = b.dictation.read.mock.calls.length
  await b.press('voice-mic')
  await expect.poll(() => b.dictation.read.mock.calls.length).toBe(asked + 1)
  expect(b.m.q('dictation-menu').textContent).not.toContain('Needs a plugin')
  // They may never answer; their own page says why.
  await b.press('dictation-open-plugins')
  expect(b.openPlugins).toHaveBeenCalledOnce()
})

it('offers every plugin of this kind by its own name and sentence', async () => {
  const other = { id: 'fictional-other', name: 'Fictional Other', note: 'It keeps recordings.' }
  const b = await messageBox({ chosen: other, plugins: [SPEECH, other] })
  expect(b.who()).toEqual([other.name])
  const words = b.m.q('dictation-menu').textContent
  for (const one of [SPEECH, other]) {
    expect(words).toContain(one.name)
    expect(words).toContain(one.note)
  }
  expect(b.marked()).toEqual([`dictation-choose-${other.id}`])
})

/** A WAV file: its head, and how many seconds of sound follow it. */
const wave = (sound: ArrayBuffer) => {
  const file = new DataView(sound)
  const word = (at: number) => String.fromCharCode(...new Uint8Array(sound, at, 4))
  expect([word(0), word(8), word(12), word(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
  expect([file.getUint16(22, true), file.getUint32(24, true), file.getUint16(34, true)]).toEqual([
    1, 16_000, 16,
  ])
  expect(file.getUint32(40, true)).toBe(sound.byteLength - 44)
  const samples = new Int16Array(sound.slice(44))
  expect(samples.some((sample) => Math.abs(sample) > 10_000)).toBe(true)
  return samples.length / 16_000
}

it('locks the choice from the press until the recording is text or was not heard', async () => {
  microphone()
  const other = { id: 'fictional-other', name: 'Fictional Other', note: 'It keeps recordings.' }
  const b = await messageBox({ chosen: SPEECH, plugins: [SPEECH, other] })
  const locked = () => (b.m.q('dictation-who') as HTMLButtonElement).disabled
  expect(locked()).toBe(false)
  await b.press('voice-mic')
  await expect.poll(() => b.mic().ariaLabel).toBe('Stop recording')
  expect(locked()).toBe(true)
  await b.press('voice-mic')
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(1)
  expect(locked()).toBe(true)
  await b.answer({ ok: false, error: 'Fictional trouble.' })
  expect(locked()).toBe(false)
})

it('gives a kept recording to whoever is chosen now, and only when the person presses for it', async () => {
  microphone()
  const other = { id: 'fictional-other', name: 'Fictional Other', note: 'It keeps recordings.' }
  const b = await messageBox({ chosen: SPEECH, plugins: [SPEECH, other] })
  const asked = () => b.dictation.transcribe.mock.calls.map((call) => call[1])
  await b.speak()
  await b.answer({ ok: false, error: null })
  await b.press('dictation-who')
  await expect.poll(() => b.m.all(`dictation-choose-${other.id}`).length).toBe(1)
  await b.press(`dictation-choose-${other.id}`)
  await expect.poll(b.who).toEqual([other.name])
  expect(asked()).toEqual([SPEECH.id])
  b.fix('Try again').click()
  await expect.poll(asked).toEqual([SPEECH.id, other.id])
  const [first, second] = b.dictation.transcribe.mock.calls
  expect(new Uint8Array(second![2])).toEqual(new Uint8Array(first![2]))
  await b.answer({ ok: false, error: null })
  expect(b.m.q('recording-kept').textContent).toContain(`Couldn't reach ${other.name}. Try again.`)
  b.fix('Try again').click()
  await expect.poll(asked).toEqual([SPEECH.id, other.id, other.id])
  await b.answer({ ok: true, text: 'Purple robot.' })
  expect(b.drafts.read('first')).toBe('Keep my draft Purple robot.')
})

it('sends a kept recording to whom the person sees, not to one chosen meanwhile in another BroCrew', async () => {
  microphone()
  const other = { id: 'fictional-other', name: 'Fictional Other', note: 'It keeps recordings.' }
  const b = await messageBox({ chosen: SPEECH, plugins: [SPEECH, other] })
  const asked = () => b.dictation.transcribe.mock.calls.map((call) => call[1])
  await b.speak()
  await b.answer({ ok: false, error: null })
  b.quietly({ chosen: other, plugins: [SPEECH, other] })
  b.fix('Try again').click()
  await expect.poll(asked).toEqual([SPEECH.id, SPEECH.id])
  await expect.poll(b.who).toEqual([other.name])
  await b.answer({ ok: false, error: null })
  b.fix('Try again').click()
  await expect.poll(asked).toEqual([SPEECH.id, SPEECH.id, other.id])
})

it('turns a kept recording into text on this Mac where its plugin turns out not to be installed', async () => {
  const { audio } = microphone()
  const b = await messageBox({ chosen: SPEECH, plugins: null }, true)
  await userEvent.click(b.mic())
  await audio.resume()
  await expect.poll(() => b.mic().ariaLabel).toBe('Stop recording')
  await new Promise((resolve) => setTimeout(resolve, 1_000))
  await b.press('voice-mic')
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(1)
  await b.answer({ ok: false, error: null })
  await b.say({ chosen: null, plugins: [] })
  expect(b.dictation.transcribe).toHaveBeenCalledOnce()
  b.fix('Try again').click()
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(2)
  const [, by, sound] = b.dictation.transcribe.mock.calls[1]!
  expect(by).toBeNull()
  expect(wave(sound)).toBeGreaterThan(0.8)
  await b.answer({ ok: true, text: 'Purple robot.' })
  expect(b.drafts.read('first')).toBe('Keep my draft Purple robot.')
  expect(b.m.all('recording-kept')).toHaveLength(0)
  expect(b.mic().disabled).toBe(false)
})

it('leads to where macOS allows speech recognition, and keeps the recording meanwhile', async () => {
  const { audio } = microphone()
  const b = await messageBox({ chosen: SPEECH, plugins: null }, true)
  await userEvent.click(b.mic())
  await audio.resume()
  await expect.poll(() => b.mic().ariaLabel).toBe('Stop recording')
  await new Promise((resolve) => setTimeout(resolve, 300))
  await b.press('voice-mic')
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(1)
  await b.answer({ ok: false, error: null })
  const settings = () =>
    b.m.all('notice-fix').find((one) => /^Open .* Settings$/.test(one.textContent!.trim()))
  expect(settings()).toBeUndefined()
  await b.say({ chosen: null, plugins: [] })
  b.fix('Try again').click()
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(2)
  await b.answer({ ok: false, error: VOICE_ERRORS.speech })
  settings()!.click()
  expect(b.voice.openSettings).toHaveBeenCalledExactlyOnceWith('speech')
  b.fix('Try again').click()
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(3)
  await b.answer({ ok: true, text: 'Purple robot.' })
  expect(b.drafts.read('first')).toBe('Keep my draft Purple robot.')
})

it('shows what there is to choose from when a kept recording has nobody to go to', async () => {
  microphone()
  const other = { id: 'fictional-other', name: 'Fictional Other', note: 'It keeps recordings.' }
  const b = await messageBox({ chosen: SPEECH, plugins: null })
  await b.speak()
  await b.answer({ ok: false, error: null })
  await b.say({ chosen: null, plugins: [other] })
  await userEvent.click(b.fix('Try again'))
  expect(b.menuIsOpen()).toBe(true)
  await b.press(`dictation-choose-${other.id}`)
  await expect.poll(() => b.mic().title).toBe(other.note)
  expect(b.dictation.transcribe).toHaveBeenCalledOnce()
  b.fix('Try again').click()
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(2)
  expect(b.dictation.transcribe.mock.calls[1]![1]).toBe(other.id)
})

it('records, hands the sound to the plugin and puts its text into the draft', async () => {
  const { stream } = microphone()
  const b = await messageBox()
  await b.speak()
  const [, plugin, sound] = b.dictation.transcribe.mock.calls[0]!
  expect(plugin).toBe(SPEECH.id)
  // Every WebM file begins with these four bytes.
  expect([...new Uint8Array(sound).slice(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3])
  expect(stream.active).toBe(true)
  expect(b.m.q('voice-status').textContent).toContain('Transcribing')
  expect(b.mic().disabled).toBe(true)
  await b.answer({ ok: true, text: 'Purple robot.' })
  expect(b.drafts.read('first')).toBe('Keep my draft Purple robot.')
  expect(b.m.all('voice-status')).toHaveLength(0)
  expect(b.mic().disabled).toBe(false)
})

it('puts the text into a message box that has no draft book, as spoken words', async () => {
  microphone()
  const b = await messageBox(undefined, false, 250, undefined, { hearsAlong: false })
  await b.speak()
  await b.answer({ ok: true, text: ' Purple robot. ' })
  expect(b.words.value).toBe('Keep my words Purple robot.')
  expect(b.dictated).toEqual(['Purple robot.'])
  expect(b.mic().disabled).toBe(false)
})

it('forgets its own recording when a box without a draft book goes away, also one on its way', async () => {
  microphone()
  const b = await messageBox(undefined, false, 250, undefined, { hearsAlong: false })
  await b.speak()
  b.on.value = null
  await nextTick()
  expect(b.dictation.cancel).toHaveBeenCalledExactlyOnceWith(
    b.dictation.transcribe.mock.calls[0]![0],
  )
  await b.answer({ ok: true, text: 'Purple robot.' })
  expect(b.words.value).toBe('Keep my words')
  expect(b.dictated).toEqual([])
})

describe('while one speaks', () => {
  /** A piece of the recording going on is answered by `early`, a whole one as before. */
  function triesSoFar(b: Awaited<ReturnType<typeof messageBox>>) {
    const early: ((result: DictationResult) => void)[] = []
    const whole = b.dictation.transcribe.getMockImplementation()!
    b.dictation.transcribe.mockImplementation((id, plugin, sound, soFar) =>
      soFar ? new Promise((resolve) => early.push(resolve)) : whole(id, plugin, sound),
    )
    const calls = () => b.dictation.transcribe.mock.calls.filter((call) => call[3] === true)
    return { early, calls }
  }
  /** A press as a person's: then the page may play sound, and the made-up voice sounds. */
  const speakInto = async (b: Awaited<ReturnType<typeof messageBox>>, audio: AudioContext) => {
    await userEvent.click(b.mic())
    await audio.resume()
  }
  const stopAndSend = async (b: Awaited<ReturnType<typeof messageBox>>) => {
    await b.press('voice-mic')
    await expect
      .poll(() => b.dictation.transcribe.mock.calls.filter((call) => !call[3]).length)
      .toBe(1)
  }

  it('tells how loud the voice is, also in an ordinary box, which sends nothing before Stop', async () => {
    const { audio } = microphone()
    const b = await messageBox()
    await speakInto(b, audio)
    await expect.poll(() => b.hearing().level).toBeGreaterThan(0.5)
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    expect(b.dictation.transcribe).not.toHaveBeenCalled()
    expect(b.hearing().heard).toBe('')
    await stopAndSend(b)
    expect(b.hearing().level).toBe(0)
  })

  it('records without the loudness and the words so far where the sound cannot be followed', async () => {
    microphone()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(window, 'AudioContext').mockImplementation(() => {
      throw new DOMException('fictional', 'NotSupportedError')
    })
    const b = await messageBox()
    await b.speak()
    await b.answer({ ok: true, text: 'Purple robot.' })
    expect(b.drafts.read('first')).toBe('Keep my draft Purple robot.')
    expect(b.hearing().level).toBe(0)
    expect(warned).toHaveBeenCalledWith(
      'The sound of the voice cannot be followed.',
      expect.anything(),
    )
  })

  it('shows the first words so far after about a second where the box hears along, never as its text', async () => {
    const { audio } = microphone()
    const b = await messageBox(undefined, false, 250, undefined, { hearsAlong: true })
    const so = triesSoFar(b)
    await speakInto(b, audio)
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(1)
    const [, plugin, sound] = so.calls()[0]!
    expect(plugin).toBe(SPEECH.id)
    const first = wave(sound)
    expect(first).toBeGreaterThan(0.5)
    expect(first).toBeLessThan(2.5)
    so.early.shift()!({ ok: true, text: ' Purple ' })
    await expect.poll(() => b.hearing().heard).toBe('Purple')
    // The next goes when this answer is back, a second after the one before at the soonest.
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(2)
    expect(wave(so.calls()[1]![2])).toBeGreaterThan(first)
    expect(b.words.value).toBe('Keep my words')
    await stopAndSend(b)
    expect(b.dictation.cancel).toHaveBeenCalledExactlyOnceWith(so.calls()[1]![0])
    expect(b.hearing()).toMatchObject({ heard: 'Purple', active: true })
    await b.answer({ ok: true, text: 'Purple robot.' })
    expect(b.words.value).toBe('Keep my words Purple robot.')
    expect(b.dictated).toEqual(['Purple robot.'])
    expect(b.hearing()).toMatchObject({ heard: '', active: false })
  })

  it('shows the first words within about two seconds of the voice when the plugin takes most of a second', async () => {
    const { audio } = microphone()
    const b = await messageBox(undefined, false, 250, undefined, { hearsAlong: true })
    const whole = b.dictation.transcribe.getMockImplementation()!
    b.dictation.transcribe.mockImplementation((id, plugin, sound, soFar) =>
      soFar
        ? new Promise((resolve) => setTimeout(() => resolve({ ok: true, text: 'Purple' }), 800))
        : whole(id, plugin, sound),
    )
    await speakInto(b, audio)
    const voice = performance.now()
    await expect.poll(() => b.hearing().heard, { interval: 20, timeout: 4_000 }).toBe('Purple')
    // 1.8 s on hosted machines; room for a busy one.
    expect(performance.now() - voice).toBeLessThan(3_000)
    await stopAndSend(b)
  })

  it('sends no more pieces to a plugin that cannot hear the first, and gives its words after Stop as before', async () => {
    const { audio } = microphone()
    const b = await messageBox(undefined, false, 250, undefined, { hearsAlong: true })
    const so = triesSoFar(b)
    const disconnected = vi.spyOn(AudioNode.prototype, 'disconnect')
    await speakInto(b, audio)
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(1)
    so.early.shift()!({ ok: false, error: 'A fictional plugin reads no such file.' })
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    expect(so.calls()).toHaveLength(1)
    // Nobody takes the sound any more.
    expect(disconnected.mock.contexts.some((node) => node instanceof ScriptProcessorNode)).toBe(
      true,
    )
    expect(b.m.all('voice-error')).toHaveLength(0)
    expect(b.hearing().heard).toBe('')
    await stopAndSend(b)
    expect(b.dictation.cancel).not.toHaveBeenCalled()
    await b.answer({ ok: true, text: 'Purple robot.' })
    expect(b.words.value).toBe('Keep my words Purple robot.')
    expect(b.m.all('voice-error')).toHaveLength(0)
  })

  it('goes on after a failed piece once the plugin has answered one, also without words', async () => {
    const { audio } = microphone()
    const b = await messageBox(undefined, false, 250, undefined, { hearsAlong: true })
    const so = triesSoFar(b)
    await speakInto(b, audio)
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(1)
    so.early.shift()!({ ok: true, text: '  ' })
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(2)
    so.early.shift()!({ ok: false, error: 'The fictional service is busy.' })
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(3)
    expect(b.hearing().heard).toBe('')
    so.early.shift()!({ ok: true, text: 'Purple' })
    await expect.poll(() => b.hearing().heard).toBe('Purple')
    await stopAndSend(b)
  })

  it('goes on after a failed piece once a piece has given words', async () => {
    const { audio } = microphone()
    const b = await messageBox(undefined, false, 250, undefined, { hearsAlong: true })
    const so = triesSoFar(b)
    await speakInto(b, audio)
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(1)
    so.early.shift()!({ ok: true, text: 'Purple' })
    await expect.poll(() => b.hearing().heard).toBe('Purple')
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(2)
    so.early.shift()!({ ok: false, error: 'The fictional service is busy.' })
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(3)
    expect(b.hearing().heard).toBe('Purple')
    expect(b.m.all('voice-error')).toHaveLength(0)
    so.early.shift()!({ ok: true, text: 'Purple robot' })
    await expect.poll(() => b.hearing().heard).toBe('Purple robot')
    await stopAndSend(b)
  })

  it('lets a try that gives way or comes late change nothing, also in the next recording, and cancels it before the whole recording goes', async () => {
    const { audio } = microphone()
    const b = await messageBox(undefined, false, 250, undefined, { hearsAlong: true })
    const so = triesSoFar(b)
    await speakInto(b, audio)
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(1)
    // It gave its place to a whole recording: the next piece goes all the same.
    so.early.shift()!({ ok: false, error: null })
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(2)
    expect(b.m.all('voice-error')).toHaveLength(0)
    expect(b.m.all('recording-kept')).toHaveLength(0)
    await stopAndSend(b)
    const cancelled = b.dictation.cancel.mock.invocationCallOrder[0]!
    const wholeSent = b.dictation.transcribe.mock.invocationCallOrder.at(-1)!
    expect(b.dictation.cancel).toHaveBeenCalledExactlyOnceWith(so.calls()[1]![0])
    expect(cancelled).toBeLessThan(wholeSent)
    await b.answer({ ok: true, text: 'Purple robot.' })
    expect(b.words.value).toBe('Keep my words Purple robot.')
    await userEvent.click(b.mic())
    await expect.poll(() => so.calls().length, { timeout: 3_000 }).toBe(3)
    so.early.shift()!({ ok: true, text: 'Too late' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(b.hearing().heard).toBe('')
    so.early.shift()!({ ok: true, text: 'Green' })
    await expect.poll(() => b.hearing().heard).toBe('Green')
    await b.press('voice-mic')
  })
})

it('keeps the recording after a failure, through a trip elsewhere, until it is text', async () => {
  microphone()
  const b = await messageBox()
  await b.speak()
  await b.answer({ ok: false, error: 'Add your fictional key in Settings → Plugins.' })
  expect(b.m.q('recording-kept').textContent).toContain('Add your fictional key')
  expect(b.mic().disabled).toBe(true)
  b.on.value = null
  await nextTick()
  b.on.value = 'first'
  await nextTick()
  expect(b.m.q('recording-kept').textContent).toContain('Add your fictional key')
  b.fix('Try again').click()
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(2)
  const [first, second] = b.dictation.transcribe.mock.calls
  expect(new Uint8Array(second![2])).toEqual(new Uint8Array(first![2]))
  b.on.value = 'second'
  await nextTick()
  await b.answer({ ok: true, text: 'Purple robot.' })
  expect(b.drafts.read('first')).toBe('Keep my draft Purple robot.')
  expect(b.drafts.read('second')).toBe('')
})

it('says which plugin gave no answer, and forgets the recording on Discard', async () => {
  microphone()
  const b = await messageBox()
  await b.speak()
  await b.answer({ ok: false, error: null })
  expect(b.m.q('recording-kept').textContent).toContain(
    "Couldn't reach Fictional Speech. Try again.",
  )
  b.fix('Discard').click()
  await nextTick()
  expect(b.m.all('recording-kept')).toHaveLength(0)
  expect(b.mic().disabled).toBe(false)
})

it('cancels while the plugin works, and a late text joins nothing', async () => {
  microphone()
  const b = await messageBox()
  await b.speak()
  await b.press('voice-cancel')
  expect(b.dictation.cancel).toHaveBeenCalledExactlyOnceWith(
    b.dictation.transcribe.mock.calls[0]![0],
  )
  await b.answer({ ok: true, text: 'too late' })
  expect(b.drafts.read('first')).toBe('Keep my draft')
})

it('lets nothing go out when Cancel comes before the sound was read', async () => {
  microphone()
  const b = await messageBox()
  let read!: () => void
  const reading = vi
    .spyOn(Blob.prototype, 'arrayBuffer')
    .mockImplementation(() => new Promise((done) => (read = () => done(new ArrayBuffer(8)))))
  await b.press('voice-mic')
  await expect.poll(() => b.mic().ariaLabel).toBe('Stop recording')
  await b.press('voice-mic')
  await expect.poll(() => reading.mock.calls.length).toBe(1)
  await b.press('voice-cancel')
  read()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(b.dictation.transcribe).not.toHaveBeenCalled()
  expect(b.m.all('recording-kept')).toHaveLength(0)
})

it('waits for the answer about the microphone before it records', async () => {
  const { asked } = microphone()
  const b = await messageBox()
  const answers: ((allowed: boolean) => void)[] = []
  b.dictation.microphone.mockImplementation(() => new Promise((done) => answers.push(done)))
  await b.press('voice-mic')
  await expect.poll(() => answers.length).toBe(1)
  expect(asked).not.toHaveBeenCalled()
  expect(b.mic().ariaLabel).toBe('Dictate')
  await b.press('voice-cancel')
  answers.shift()!(true)
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(asked).not.toHaveBeenCalled()
  await b.press('voice-mic')
  await expect.poll(() => answers.length).toBe(1)
  answers.shift()!(false)
  await expect.poll(() => b.m.all('voice-error').length).toBe(1)
  expect(asked).not.toHaveBeenCalled()
  expect(b.dictation.transcribe).not.toHaveBeenCalled()
})

it('forgets the recording of a deleted conversation, also one on its way', async () => {
  microphone()
  const b = await messageBox()
  const slot = draftKey('sess_fictional')
  b.on.value = slot
  await nextTick()
  await b.speak()
  // What a window asks about when a conversation is deleted in another one.
  expect(draftedConversations(b.drafts)).toEqual(['sess_fictional'])
  dropTheirDrafts(b.drafts, ['sess_fictional'])
  expect(draftedConversations(b.drafts)).toEqual([])
  expect(b.dictation.cancel).toHaveBeenCalledOnce()
  expect(b.drafts.paths.recorded()).toEqual([])
  await b.answer({ ok: true, text: 'too late' })
  expect(b.drafts.read(slot)).toBe('')
})

it('saves words that were sent as gone, although a recording is still kept there', async () => {
  microphone()
  const b = await messageBox()
  const saves: SavedDrafts[] = []
  const keeper = keepDraftsOnDisk(b.drafts, (saved) => void saves.push(saved), {
    closing: () => false,
    delayMs: 1,
  })
  await b.speak()
  await b.answer({ ok: false, error: 'Fictional trouble.' })
  b.drafts.write('first', '')
  await nextTick()
  b.drafts.write('second', 'other words')
  await expect
    .poll(() => saves.flatMap((one) => one.drafts).map((one) => one.slot))
    .toContain('second')
  keeper.flush()
  keeper.stop()
  expect(saves.flatMap((one) => one.cleared ?? [])).toContain('first')
  expect(saves.flatMap((one) => one.drafts).filter((one) => one.slot === 'first')).toEqual([])
  expect(b.m.all('recording-kept')).toHaveLength(1)
})

it('forgets a recording whose conversation is gone', async () => {
  microphone()
  const b = await messageBox()
  await b.speak()
  b.drafts.keepOnly([])
  expect(b.dictation.cancel).toHaveBeenCalledOnce()
  await b.answer({ ok: true, text: 'too late' })
  expect(b.drafts.read('first')).toBe('')
})

it('sends nothing when the person cancels or leaves while speaking', async () => {
  microphone()
  const b = await messageBox()
  for (const end of [() => b.press('voice-cancel'), async () => void (b.on.value = 'second')]) {
    await b.press('voice-mic')
    await expect.poll(() => b.mic().ariaLabel).toBe('Stop recording')
    await end()
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(b.dictation.transcribe).not.toHaveBeenCalled()
  }
})

it('says when the microphone is not allowed, and leads to where it is', async () => {
  vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockRejectedValue(
    new DOMException('fictional refusal', 'NotAllowedError'),
  )
  const b = await messageBox()
  await b.press('voice-mic')
  await expect.poll(() => b.m.all('voice-error').length).toBe(1)
  expect(b.m.q('voice-error').textContent).toContain('Microphone not allowed.')
  await b.press('notice-fix')
  expect(b.voice.openSettings).toHaveBeenCalledWith('microphone')
})
