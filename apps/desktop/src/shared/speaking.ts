import type { SpeechChoice } from './speech-choice'
import { isVoiceId } from './voice'

/** Who speaks on this computer: reads a text aloud, and gives agents a voice. */
export interface SpeakingState extends SpeechChoice {
  /** Whether that was ever settled. Until then agents may use every plugin that speaks. */
  readonly decided: boolean
}
/** `waiting`: someone else is speaking through the plugin. */
export type SpeakingPhase = 'waiting' | 'playing'
/**
 * `error` is the plugin's own sentence, or null when it gave no answer at all; `off`: it was not
 * running.
 */
export type SpokenResult =
  { readonly ok: true } | { readonly ok: false; readonly error: string | null; readonly off?: true }
export interface SpeakingAgent {
  readonly slug: string
  readonly name: string
}
/**
 * Has a plugin read a text in the computer's own voice, in one line with what agents say there: it
 * reads that way for whoever has no voice of their own. No profile can be called this.
 */
export const NOBODYS_VOICE: SpeakingAgent = { slug: "the computer's own voice", name: 'BroCrew' }
export interface SpeakingClient {
  /** What is known now, at once; the plugins are asked beside it, and a change is told. */
  read(): Promise<SpeakingState>
  choose(plugin: string | null): Promise<SpeakingState>
  onChanged(listener: () => void): () => void
  /** Has the plugin named read a text of this agent aloud; answers when it ends. */
  speak(id: string, plugin: string, text: string, agent: SpeakingAgent): Promise<SpokenResult>
  onPhase(listener: (id: string, phase: SpeakingPhase) => void): () => void
  stop(id: string): Promise<void>
}
export const SPEAKING_CHANNELS = {
  read: 'speaking:read',
  choose: 'speaking:choose',
  changed: 'speaking:changed',
  speak: 'speaking:speak',
  phase: 'speaking:phase',
  stop: 'speaking:stop',
} as const
export const isSpeakingId = isVoiceId
