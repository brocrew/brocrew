import type { SpeechChoice } from './speech-choice'
import { isVoiceId } from './voice'

/** The text of a recording is written beside it, under its name with this at the end. */
export const DICTATION_TEXT = '.txt'

/** What turns speech into text on this computer. */
export type DictationState = SpeechChoice
/**
 * `error` is the plugin's own sentence, or null when it gave no answer at all; `off`: because it
 * was not running, so it was given nothing.
 */
export type DictationResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: string | null; readonly off?: true }

export interface DictationClient {
  /** What is known now, at once; the plugins are asked beside it, and a change is told. */
  read(): Promise<DictationState>
  choose(plugin: string | null): Promise<DictationState>
  onChanged(listener: () => void): () => void
  /** Whether the person allows the microphone; macOS asks them the first time. */
  microphone(): Promise<boolean>
  /**
   * One WebM file with Opus sound, for the plugin named, or a WAV file for null, this computer's own
   * way.
   */
  transcribe(id: string, plugin: string | null, recording: ArrayBuffer): Promise<DictationResult>
  cancel(id: string): Promise<void>
}
export const DICTATION_CHANNELS = {
  read: 'dictation:read',
  choose: 'dictation:choose',
  changed: 'dictation:changed',
  microphone: 'dictation:microphone',
  transcribe: 'dictation:transcribe',
  cancel: 'dictation:cancel',
} as const
export const isDictationId = isVoiceId
