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
 * The floating assistant's box hands the names of agents to the recogniser. They stay on this
 * computer: with a plugin chosen to write down speech, the plugin gets none of them.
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
    start: vi.fn<(id: string, expected?: readonly string[]) => Promise<VoiceResult>>(async () => ({
      ok: true,
      text: 'Stop Nora',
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
              expectedWords: ['Nora', 'Stop Nora'],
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

it('hands the names to the recogniser where this computer listens itself', async () => {
  const b = await box(null)
  b.mic().click()
  await expect.poll(() => b.voice.start.mock.calls.length).toBe(1)
  expect(b.voice.start.mock.calls[0]![1]).toEqual(['Nora', 'Stop Nora'])
  await expect.poll(() => b.dictated.mock.calls).toEqual([['Stop Nora']])
})

it('gives a chosen plugin no names, and carries nothing out before its words have come', async () => {
  const b = await box(SPEECH)
  b.mic().click()
  await expect.poll(() => b.mic().ariaLabel).toBe('Stop recording')
  await new Promise((resolve) => setTimeout(resolve, 150))
  b.mic().click()
  await expect.poll(() => b.dictation.transcribe.mock.calls.length).toBe(1)
  expect(JSON.stringify(b.dictation.transcribe.mock.calls[0])).not.toContain('Nora')
  expect(b.voice.start).not.toHaveBeenCalled()
  await nextTick()
  expect(b.dictated).not.toHaveBeenCalled()
})
