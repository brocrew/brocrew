import { vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { useVoiceInput } from '../../src/renderer/src/lib/voice-input'
import type { SpeakingPhase, SpeakingState, SpokenResult } from '../../src/shared/speaking'
import type { VoiceBridge, VoiceResult, VoiceState } from '../../src/shared/voice'
import { mount } from './harness'

export const VOICE = {
  id: 'fictional-voice',
  name: 'Fictional Voice',
  note: 'Text goes to a service.',
}
export const nobody: SpeakingState = { chosen: null, plugins: [], decided: false }

/** The computer's own voice, which says what it was given and ends when it is told to. */
export function ownVoice() {
  const said: {
    text: string
    lang: string
    onstart?(): void
    onend?(): void
    onerror?(event: { error: string }): void
  }[] = []
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      lang = ''
      constructor(readonly text: string) {}
    },
  )
  const cancel = vi.fn()
  vi.stubGlobal('speechSynthesis', { speak: (one: (typeof said)[0]) => said.push(one), cancel })
  return { said, cancel }
}
export function plugins(state: SpeakingState) {
  const now = { state }
  const readings: { text: string; agent: unknown; id: string; end(result: SpokenResult): void }[] =
    []
  let hear: (id: string, phase: SpeakingPhase) => void = () => {}
  let changed = (): void => {}
  const client = {
    read: vi.fn(async () => now.state),
    choose: vi.fn(async (id: string | null) => {
      now.state = { ...now.state, chosen: id ? VOICE : null, decided: true }
      return now.state
    }),
    onChanged: (listener: () => void) => {
      changed = listener
      return () => {}
    },
    speak: vi.fn(
      (id: string, _plugin: string, text: string, agent: unknown) =>
        new Promise<SpokenResult>((end) => readings.push({ id, text, agent, end })),
    ),
    onPhase: (listener: typeof hear) => {
      hear = listener
      return () => {}
    },
    stop: vi.fn(async (id: string) => {
      readings.find((one) => one.id === id)?.end({ ok: false, error: null })
    }),
  }
  // With what stands behind it, which a copy by `...` leaves out: a whole window reads that too.
  const kept = Object.create(Object.getPrototypeOf(window.api) as object) as object
  vi.stubGlobal('api', Object.assign(kept, window.api, { speaking: client }))
  return {
    client,
    readings,
    phase: (id: string, phase: SpeakingPhase) => hear(id, phase),
    quietlyTo(state: SpeakingState) {
      now.state = state
    },
    async turnsTo(state: SpeakingState) {
      now.state = state
      changed()
      await settled()
    },
  }
}
export const settled = async () => {
  for (let i = 0; i < 16; i++) await nextTick()
}

/** A message box's microphone; `before` runs as it is about to open. */
export function microphone(before: () => void = () => {}) {
  let end!: (result: VoiceResult) => void
  let news!: (state: VoiceState) => void
  let id = ''
  const bridge: VoiceBridge = {
    supported: true,
    start: (token) => {
      id = token
      before()
      return new Promise((resolve) => (end = resolve))
    },
    stop: async () => {},
    cancel: async () => {},
    openSettings: async () => {},
    onState(next) {
      news = next
      return () => {}
    },
  }
  let voice!: ReturnType<typeof useVoiceInput>
  const box = {}
  mount(
    defineComponent(() => {
      voice = useVoiceInput({
        bridge: () => bridge,
        draft: ref(''),
        identity: () => box,
        allowed: () => true,
      })
      return () => null
    }),
    {},
  )
  return {
    voice,
    listens: () => news({ id, phase: 'listening' }),
    end: () => end({ ok: true, text: 'x' }),
  }
}
