import { isVoiceId } from './voice'

/** A plugin that turns speech into text, by the name and the sentence it brings itself. */
export interface DictationPlugin {
  readonly id: string
  readonly name: string
  /** What happens to recordings, in the plugin's words. */
  readonly note: string
}
/**
 * How the plugin gets a piece of a recording going on: a WAV file of 16 bit, one channel, 16,000 a
 * second, with this ending. A whole recording ends in `.webm`.
 */
export const DICTATION_PIECE = '.wav'
/** The text of a recording is written beside it, under its name with this at the end. */
export const DICTATION_TEXT = '.txt'

/** What turns speech into text on this computer. */
export interface DictationState {
  /** The plugin a person chose, or null for this computer's own way, where it has one. */
  readonly chosen: DictationPlugin | null
  /** The plugins there are to choose from, or null while that is not known. */
  readonly plugins: readonly DictationPlugin[] | null
}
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
  /**
   * Whether the person allows the microphone; macOS asks them the first time, unless `ask` is
   * false: then only a yes given before counts.
   */
  microphone(ask?: boolean): Promise<boolean>
  /**
   * One WebM file with Opus sound, for the plugin named. With `soFar`, a piece of a recording still
   * going on instead, as a WAV file ({@link DICTATION_PIECE}): it gives way to every whole one.
   */
  transcribe(
    id: string,
    plugin: string,
    recording: ArrayBuffer,
    soFar?: boolean,
  ): Promise<DictationResult>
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
