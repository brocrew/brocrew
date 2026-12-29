import type { VoiceMaker } from '../../shared/speaking/speech.js'
import { MissingKey, type elevenLabs } from './elevenlabs.js'
import type { voiceStore } from './state.js'

/** ElevenLabs' own speaking-speed range for a voice (1 is normal). */
export const SPEED = { min: 0.7, max: 1.2 }

/** A first part short enough to be heard soon, and later ones well inside what one request takes. */
const FIRST_PART = 300
const PART = 2000

/** Cuts a text after sentences or lines, and only inside one that is longer than a part. */
export function parts(text: string): string[] {
  const made: string[] = []
  let rest = text.trim()
  while (rest) {
    const most = made.length ? PART : FIRST_PART
    if (rest.length <= most) return [...made, rest]
    const within = rest.slice(0, most)
    const ends = [...within.matchAll(/[.!?…。؟](?=\s)|\n/g)]
    const space = within.lastIndexOf(' ')
    let at = ends.length ? ends.at(-1)!.index + 1 : space > 0 ? space : most
    // Never between the two halves of one character.
    if (/[\uD800-\uDBFF]/.test(rest[at - 1]!)) at--
    made.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  return made
}

type Store = ReturnType<typeof voiceStore>
type Api = ReturnType<typeof elevenLabs>

function keyIn(store: Store) {
  const saved = store.key()
  if (!saved) throw new MissingKey()
  return saved
}

/** The voices of the person's account, for the shared speaking parts. */
export const elevenLabsVoices = (store: Store, api: Api): VoiceMaker => ({
  name: 'ElevenLabs',
  kind: 'mp3',
  // Asked for 128 kbit/s, so its size says how long it sounds.
  seconds: (audio) => audio.length / 16_000,
  open() {
    const key = keyIn(store)
    return {
      voices: (signal, search) => api.voices(key, signal, search),
      make: (voiceId, text, signal, speed) => api.make(key, voiceId, text, signal, speed),
    }
  },
  parts: { message: (text) => [text], reading: parts },
  early: true,
  speed: SPEED,
  noVoices:
    'This ElevenLabs account has no voices. Tell the person to add voices to their ElevenLabs account.',
  moreVoices: 'The person can add voices to their ElevenLabs account.',
})

/** What else the settings page and dictation ask of the account, until the plugin closes. */
export function elevenLabsAccount(store: Store, api: Api, closing: AbortSignal) {
  const until = (signal: AbortSignal) => AbortSignal.any([signal, closing])
  return {
    check: async (signal: AbortSignal) => api.check(keyIn(store), until(signal)),
    balance: async (signal: AbortSignal) => api.subscription(keyIn(store), until(signal)),
    transcribe: async (recording: { path: string; bytes: number }, signal: AbortSignal) =>
      api.transcribe(keyIn(store), recording, until(signal)),
  }
}
