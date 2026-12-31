import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, provide, ref, type Component } from 'vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { providePlaceNavigator } from '../../src/renderer/src/composables/usePlaceNavigator'
import { createDraftBook } from '../../src/renderer/src/lib/drafts'
import type { ClientComposerApi } from '../../src/shared/client-composer-api'
import type { DictationClient, DictationState } from '../../src/shared/dictation'
import type { VoiceResult } from '../../src/shared/voice'
import { desktopClient } from '../lib/desktop-client'
import { inertVoice } from '../lib/inert-window-api'
import { mount, unmountAll } from './harness'

/**
 * The floating assistant's box says that words were spoken once they stand in it, whichever way
 * they were written down, and never before a plugin's words have come.
 */

const SPEECH = { id: 'fictional-speech', name: 'Fictional Speech', note: 'Made up.' }
afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
})

async function box(chosen: DictationState['chosen']) {
  const audio = new AudioContext()
  const tone = audio.createOscillator()
  const out = audio.createMediaStreamDestination()
  tone.connect(out)
  tone.start()
  vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(async () =>
    out.stream.clone(),
  )
  const state: DictationState = { chosen, plugins: [SPEECH] }
  const dictation = {
    read: vi.fn(async () => state),
    choose: vi.fn(async () => state),
    onChanged: () => () => {},
    microphone: vi.fn(async () => true),
    transcribe: vi.fn<DictationClient['transcribe']>(async () => ({ ok: true, text: '' })),
    cancel: vi.fn(async () => {}),
  } satisfies DictationClient
  const voice = {
    ...inertVoice,
    supported: true,
    start: vi.fn<(id: string) => Promise<VoiceResult>>(async () => ({
      ok: true,
      text: 'Hello there',
    })),
  }
  const unused = (): never => {
    throw new Error('Unexpected attachment')
  }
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
  const drafts = createDraftBook()
  const draft = ref('')
  const dictated = vi.fn()
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        providePlaceNavigator({
          backTo: ref(null),
          forwardTo: ref(null),
          back: vi.fn(),
          forward: vi.fn(),
          openPlugins: vi.fn(),
        } as never)
        return () =>
          h('div', { style: { paddingTop: '250px' } }, [
            h(PromptComposer as Component, {
              state: 'idle',
              draft: draft.value,
              handing: drafts.paths.handing('assistant'),
              aside: true,
              'onUpdate:draft': (text: string) => (draft.value = text),
              onDictated: dictated,
            }),
          ])
      },
    }),
    {},
    { width: 700, height: 500 },
  )
  await nextTick()
  const mic = () => m.q('voice-mic') as HTMLButtonElement
  return { m, mic, voice, dictation, dictated, draft }
}

it('says the words this computer wrote down', async () => {
  const b = await box(null)
  b.mic().click()
  await expect.poll(() => b.dictated.mock.calls).toEqual([['Hello there']])
})

it("says nothing before a plugin's words have come", async () => {
  const b = await box(SPEECH)
  b.mic().click()
  await expect.poll(() => b.mic().ariaLabel).toBe('Stop recording')
  await new Promise((resolve) => setTimeout(resolve, 150))
  b.mic().click()
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(1)
  expect(b.voice.start).not.toHaveBeenCalled()
  await nextTick()
  expect(b.dictated).not.toHaveBeenCalled()
})
