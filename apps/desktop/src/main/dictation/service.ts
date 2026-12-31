import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DICTATION_PIECE,
  DICTATION_TEXT,
  type DictationResult,
  type DictationState,
} from '../../shared/dictation'
import { VOICE_ERRORS, type VoiceError } from '../../shared/voice'
import type { PluginSettingsController } from '../plugins/settings'
import { KeptPlugin, PluginChoice } from '../speech/choice'
import { OnItsWay, type SpeechFiles } from '../speech/on-its-way'
import { readSettingsObject, writeDictationChoice } from '../update-settings'
import type { HeardOnThisMac } from '../voice/file'
import { createRecordings, type TextOfRecording } from './recordings'

/** The app's line to its plugins takes eight calls at once, and Settings and Cancel need some. */
const AT_ONCE = 4

/** The text of a recording is a file beside it. */
const textBeside = async (file: string): Promise<string> =>
  (await readFile(file + DICTATION_TEXT, 'utf8')).trim()

export type OwnWay = (
  file: string,
  language: string | undefined,
  asking: (is: boolean) => void,
  signal: AbortSignal,
) => Promise<HeardOnThisMac>

/**
 * Speech as text: who does it on this computer, as a person chose, and each recording's way there,
 * for dictation through a plugin and for agents. A recording and its text are files only while that
 * takes.
 */
export class DictationService {
  /** What a person said to the end. */
  private readonly work = new OnItsWay()
  /** The beginning of a recording still going on: one at a time. */
  private readonly soFar = new OnItsWay()
  /** Agents' recordings. A person's words so far don't wait for them. */
  private readonly forAgents = new OnItsWay()
  private readonly choice: PluginChoice
  /** An agent's recording as text. */
  readonly textOf: TextOfRecording
  constructor(
    private readonly files: SpeechFiles,
    settingsFile: string,
    private readonly plugins: Pick<PluginSettingsController, 'dictationPlugins' | 'transcribe'>,
    /** The choice moved, or what there is to choose from. */
    changed: () => void,
    /** This computer's own way to turn a file into text, where it has one. */
    private readonly own?: OwnWay,
  ) {
    this.choice = new PluginChoice({
      kept: () => KeptPlugin.safeParse(readSettingsObject(settingsFile).dictation).data ?? null,
      keep: (plugin) => writeDictationChoice(settingsFile, plugin),
      list: () => plugins.dictationPlugins?.(),
      changed,
      ending: this.work.ending,
    })
    this.textOf = createRecordings({
      chosen: () => this.state().chosen,
      through: (plugin, file) => this.forAgents.run((signal) => this.through(plugin, file, signal)),
      own: own && ((file, language, asking) => own(file, language, asking, this.forAgents.ending)),
      newFolder: () => files.newFolder(),
      remove: (folder) => files.remove(folder),
      textBeside,
    })
  }

  state(): DictationState {
    return this.choice.state()
  }

  refresh(): Promise<DictationState> {
    return this.choice.refresh()
  }
  choose(id: string | null): DictationState {
    this.choice.choose(id)
    return this.choice.now()
  }

  /**
   * `plugin`: null for this computer's own way, which takes a WAV file. `soFar`: a piece of a
   * recording still going on, as a WAV file, for the words while one speaks. It goes only when
   * nothing else a person said is on its way, and a whole recording takes its place at once.
   */
  async transcribe(
    id: string,
    plugin: string | null,
    recording: Uint8Array,
    soFar = false,
  ): Promise<DictationResult> {
    if (soFar && this.work.size + this.soFar.size > 0) return { ok: false, error: null }
    if (!soFar) this.soFar.cancelAll()
    if (this.work.size + this.forAgents.size >= AT_ONCE)
      return { ok: false, error: 'Other recordings are still on their way. Try again later.' }
    return (soFar ? this.soFar : this.work).run(async (signal) => {
      let folder: string | undefined
      try {
        folder = await this.files.newFolder()
        const file = join(
          folder,
          soFar || plugin === null ? `recording${DICTATION_PIECE}` : 'recording.webm',
        )
        await writeFile(file, recording, { mode: 0o600 })
        return await (plugin === null
          ? this.onThisComputer(file, signal)
          : this.through(plugin, file, signal))
      } catch (error) {
        if (signal.aborted) return { ok: false, error: null }
        console.warn(`Dictation through ${plugin ?? 'this computer'} failed.`, error)
        // The window asks for no more pieces of this recording; nobody reads the sentence.
        return { ok: false, error: soFar ? 'The plugin did not answer the piece.' : null }
      } finally {
        if (folder) await this.files.remove(folder)
      }
    }, id)
  }

  private async onThisComputer(file: string, signal: AbortSignal): Promise<DictationResult> {
    if (!this.own) return { ok: false, error: null }
    const heard = await this.own(file, undefined, () => {}, signal)
    if ('error' in heard)
      return {
        ok: false,
        error: VOICE_ERRORS[heard.error as VoiceError] || VOICE_ERRORS.recognition,
      }
    return { ok: true, text: await textBeside(file) }
  }

  private async through(
    plugin: string,
    file: string,
    signal: AbortSignal,
  ): Promise<DictationResult> {
    if (!this.plugins.transcribe) return { ok: false, error: null }
    const came = await this.plugins.transcribe(plugin, file, signal)
    if ('off' in came) return { ok: false, error: null, off: true }
    if (came.error !== null) return { ok: false, error: came.error }
    return { ok: true, text: await textBeside(file) }
  }

  cancel(id: string): void {
    this.work.cancel(id)
    this.soFar.cancel(id)
  }

  close(): void {
    for (const one of [this.work, this.soFar, this.forAgents]) one.close()
  }
}
