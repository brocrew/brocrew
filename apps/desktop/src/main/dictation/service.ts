import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  DICTATION_TEXT,
  type DictationPlugin,
  type DictationResult,
  type DictationState,
} from '../../shared/dictation'
import type { DictationList } from '../plugins/lifecycle/dictation'
import type { PluginSettingsController } from '../plugins/settings'
import { readSettingsObject, writeDictationChoice } from '../update-settings'
import type { HeardOnThisMac } from '../voice/file'
import { createRecordings, type TextOfRecording } from './recordings'

/** Plugins start seconds after the app, and are away while they are updated. */
const ASK_AGAIN = 3_000
const TRIES = 20

/** The app's line to its plugins takes eight calls at once, and Settings and Cancel need some. */
const AT_ONCE = 4

const Choice = z.object({ id: z.string(), name: z.string(), note: z.string() })

/** The text of a recording is a file beside it. */
const textBeside = async (file: string): Promise<string> =>
  (await readFile(file + DICTATION_TEXT, 'utf8')).trim()

export type OwnWay = (
  file: string,
  language: string | undefined,
  asking: (is: boolean) => void,
  signal: AbortSignal,
) => Promise<HeardOnThisMac>

/** The recordings on their way; agents work in the temp folder, so not there. */
export const dictationFolder = (userData: string): string => join(userData, 'dictation')

/**
 * Speech as text: who does it on this computer, as a person chose, and each recording's way there,
 * for dictation through a plugin and for agents. A recording and its text are files only while that
 * takes.
 */
export class DictationService {
  private readonly running = new Map<string, AbortController>()
  /** The plugins there were to choose from when that was last known. */
  private known: readonly DictationPlugin[] | null = null
  private asking: Promise<void> | undefined
  private readonly ending = new AbortController()
  /** An agent's recording as text. */
  readonly textOf: TextOfRecording
  constructor(
    private readonly folder: string,
    private readonly settingsFile: string,
    private readonly plugins: Pick<PluginSettingsController, 'dictationPlugins' | 'transcribe'>,
    /** The choice moved, or what there is to choose from. */
    private readonly changed: () => void,
    /** This computer's own way to turn a file into text, where it has one. */
    own?: OwnWay,
  ) {
    this.textOf = createRecordings({
      chosen: () => this.state().chosen,
      through: (plugin, file) => this.whileOpen((signal) => this.through(plugin, file, signal)),
      own: own && ((file, language, asking) => own(file, language, asking, this.ending.signal)),
      newFolder: () => this.newFolder(),
      remove: (folder) => this.remove(folder),
      textBeside,
    })
    // What a quit or a crash in the middle of one left behind; nothing clears Windows' temp folder.
    try {
      rmSync(folder, { recursive: true, force: true })
    } catch (error) {
      console.warn('Recordings left behind could not be deleted.', error)
    }
  }

  private kept(): DictationPlugin | null {
    return Choice.safeParse(readSettingsObject(this.settingsFile).dictation).data ?? null
  }

  /**
   * What was chosen, at once: the plugins start seconds after the app and are gone while they are
   * updated, and dictation must not turn to another way meanwhile. It stops counting only when a
   * whole list says that the plugin is gone.
   */
  private chosen(): DictationPlugin | null {
    const kept = this.kept()
    if (kept === null || this.known === null) return kept
    return this.known.find((one) => one.id === kept.id) ?? null
  }

  private now(): DictationState {
    return { chosen: this.chosen(), plugins: this.known }
  }

  /** What is known now, at once. The plugins are asked beside it, and a change is told. */
  state(): DictationState {
    void this.ask()
    return this.now()
  }

  /** One that is installed and no longer offers this stays chosen until the person picks another. */
  private withTheChosen({ installed, plugins }: DictationList): readonly DictationPlugin[] {
    const kept = this.kept()
    const silent = kept && installed.includes(kept.id) && !plugins.some(({ id }) => id === kept.id)
    return silent ? [...plugins, kept] : plugins
  }

  private ask(): Promise<void> {
    return (this.asking ??= this.askThePlugins().finally(() => {
      this.asking = undefined
    }))
  }

  private async askThePlugins(): Promise<void> {
    for (let tries = 0; tries < TRIES && !this.ending.signal.aborted; tries++) {
      if (tries > 0) await new Promise((again) => setTimeout(again, ASK_AGAIN).unref())
      const before = JSON.stringify(this.known)
      const list = await this.plugins.dictationPlugins?.().catch(() => undefined)
      if (list?.complete) this.known = this.withTheChosen(list)
      if (JSON.stringify(this.known) !== before) this.changed()
      if (list?.complete) return
    }
  }

  choose(id: string | null): DictationState {
    const plugin = id === null ? null : this.known?.find((one) => one.id === id)
    if (plugin === undefined) throw new Error('This plugin does not turn speech into text.')
    writeDictationChoice(this.settingsFile, plugin)
    this.changed()
    return this.now()
  }

  async transcribe(id: string, plugin: string, recording: Uint8Array): Promise<DictationResult> {
    if (this.running.size >= AT_ONCE)
      return { ok: false, error: 'Other recordings are still on their way. Try again later.' }
    // Counted before the first wait: one more press must find its place taken.
    const abort = this.begin(id)
    let folder: string | undefined
    try {
      folder = await this.newFolder()
      const file = join(folder, 'recording.webm')
      await writeFile(file, recording, { mode: 0o600 })
      return await this.through(plugin, file, abort)
    } catch (error) {
      if (!abort.aborted) console.warn(`Dictation through ${plugin} failed.`, error)
      return { ok: false, error: null }
    } finally {
      this.running.delete(id)
      if (folder) await this.remove(folder)
    }
  }

  private begin(id: string): AbortSignal {
    const abort = new AbortController()
    this.running.set(id, abort)
    return AbortSignal.any([abort.signal, this.ending.signal])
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

  private async newFolder(): Promise<string> {
    mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    return mkdtemp(join(this.folder, 'recording-'))
  }

  private async remove(folder: string): Promise<void> {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch((error: unknown) =>
      console.warn('A recording could not be deleted.', error),
    )
  }

  /** While `work` runs, closing the app ends it. */
  private async whileOpen<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const id = randomUUID()
    try {
      return await work(this.begin(id))
    } finally {
      this.running.delete(id)
    }
  }

  cancel(id: string): void {
    this.running.get(id)?.abort()
  }

  close(): void {
    this.ending.abort()
  }
}
