import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type {
  SpeakingAgent,
  SpeakingPhase,
  SpeakingState,
  SpokenResult,
} from '../../shared/speaking'
import type { PluginSettingsController } from '../plugins/settings'
import { KeptPlugin, PluginChoice } from '../speech/choice'
import { OnItsWay, type SpeechFiles } from '../speech/on-its-way'
import { readSettingsObject, writeSpeakingChoice } from '../update-settings'

/** A window reads one text at a time; the line to the plugins has little room for more. */
const AT_ONCE = 2

/** A person's choice: absent until there is one; null is this computer's own voice. */
const Chosen = KeptPlugin.nullable().optional().catch(undefined)

/**
 * Who speaks on this computer, as a person chose: it counts for reading aloud and for agents. This
 * computer's own voice is the window's.
 */
export class SpeakingService {
  private readonly work = new OnItsWay()
  private readonly choice: PluginChoice
  constructor(
    private readonly files: SpeechFiles,
    private readonly settingsFile: string,
    private readonly plugins: Pick<PluginSettingsController, 'speakingPlugins' | 'speak'>,
    /** The choice moved, or what there is to choose from. */
    changed: () => void,
  ) {
    this.choice = new PluginChoice({
      kept: () => this.chosen() ?? null,
      keep: (plugin) => writeSpeakingChoice(settingsFile, plugin),
      list: () => plugins.speakingPlugins?.(),
      changed,
      ending: this.work.ending,
    })
  }

  private chosen(): z.infer<typeof Chosen> {
    return Chosen.parse(readSettingsObject(this.settingsFile).speaking)
  }

  private with(choice: Omit<SpeakingState, 'decided'>): SpeakingState {
    return { ...choice, decided: this.chosen() !== undefined }
  }
  state(): SpeakingState {
    return this.with(this.choice.state())
  }
  async refresh(): Promise<SpeakingState> {
    return this.with(await this.choice.refresh())
  }
  choose(id: string | null): SpeakingState {
    this.choice.choose(id)
    return this.with(this.choice.now())
  }

  /** The plugins whose tools agents don't get, because someone else speaks. */
  silent(): readonly string[] {
    const chosen = this.chosen()
    if (chosen === undefined) return []
    const known = this.choice.now().plugins ?? this.choice.state().plugins ?? []
    return known.map(({ id }) => id).filter((id) => id !== chosen?.id)
  }

  async speak(
    id: string,
    plugin: string,
    text: string,
    agent: SpeakingAgent,
    phase: (now: SpeakingPhase) => void,
  ): Promise<SpokenResult> {
    if (this.work.size >= AT_ONCE)
      return { ok: false, error: 'Another window is still reading. Try again later.' }
    return this.work.run(async (signal) => {
      let folder: string | undefined
      try {
        if (!this.plugins.speak) return { ok: false, error: null }
        folder = await this.files.newFolder()
        const file = join(folder, 'text.txt')
        await writeFile(file, text, { mode: 0o600 })
        const came = await this.plugins.speak(plugin, file, agent, signal, phase)
        if ('off' in came) return { ok: false, error: null, off: true }
        return came.error === null ? { ok: true } : { ok: false, error: came.error }
      } catch (error) {
        if (!signal.aborted) console.warn(`Reading aloud through ${plugin} failed.`, error)
        return { ok: false, error: null }
      } finally {
        if (folder) await this.files.remove(folder)
      }
    }, id)
  }

  stop(id: string): void {
    this.work.cancel(id)
  }
  close(): void {
    this.work.close()
  }
}
