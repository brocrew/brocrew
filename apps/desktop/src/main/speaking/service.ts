import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type {
  SpeakingAgent,
  SpeakingPhase,
  SpeakingState,
  SpokenResult,
} from '../../shared/speaking'
import type { SpeakingPlugin } from '../plugins/lifecycle/speaking'
import type { SpeechPlugins } from '../plugins/lifecycle/speech'
import type { PluginSettingsController } from '../plugins/settings'
import { KeptPlugin, PluginChoice } from '../speech/choice'
import { OnItsWay, type SpeechFiles } from '../speech/on-its-way'
import { readSettingsObject, writeSpeakingChoice } from '../update-settings'

/** A window reads one text at a time; the line to the plugins has little room for more. */
const AT_ONCE = 2

const Ids = z.array(z.string())
const Kept = z.object({
  /** Absent until it is settled; null is this computer's own voice. */
  chosen: KeptPlugin.nullable().optional().catch(undefined),
  /** Every plugin that was installed when this computer first had a choice. */
  before: Ids.optional().catch(undefined),
  /** The plugins that speak and have said that they can. */
  met: Ids.catch([]),
  /** The plugins that speak and said that they cannot yet. */
  unready: Ids.catch([]),
})

/**
 * Who speaks on this computer, as a person chose: it counts for reading aloud and for agents. This
 * computer's own voice is the window's.
 */
export class SpeakingService {
  private readonly work = new OnItsWay()
  private readonly choice: PluginChoice<SpeakingPlugin>
  constructor(
    private readonly files: SpeechFiles,
    private readonly settingsFile: string,
    private readonly plugins: Pick<PluginSettingsController, 'speakingPlugins' | 'speak'>,
    /** The choice moved, or what there is to choose from. */
    changed: () => void,
  ) {
    this.choice = new PluginChoice({
      kept: () => this.kept().chosen ?? null,
      keep: (chosen) => writeSpeakingChoice(settingsFile, { ...this.kept(), chosen }),
      list: () => plugins.speakingPlugins?.(this.kept().met),
      listed: (list) => this.meet(list),
      changed,
      ending: this.work.ending,
    })
  }

  private kept(): z.infer<typeof Kept> {
    const kept = readSettingsObject(this.settingsFile).speaking ?? {}
    return Kept.safeParse(kept).data ?? { met: [], unready: [] }
  }

  /**
   * A plugin that agents already spoke through before there was a choice is the one chosen. It is
   * asked that once; one installed later counts only when the person chooses it. A plugin that
   * cannot speak yet, because its voices are still missing, is asked again each time.
   */
  private meet({ installed, plugins }: SpeechPlugins<SpeakingPlugin>) {
    const { chosen, before = installed, met, unready: were } = this.kept()
    const said = plugins.filter(({ id, used }) => used !== null && !met.includes(id))
    const ready = said.filter((one) => one.ready)
    const unready = plugins
      .filter(({ id, used, ready }) => !ready || (used === null && were.includes(id)))
      .map(({ id }) => id)
    const inUse =
      chosen === undefined ? ready.find(({ id, used }) => used && before.includes(id)) : undefined
    const kept = {
      chosen: inUse ? { id: inUse.id, name: inUse.name, note: inUse.note } : chosen,
      // One that is removed and comes back is a new one.
      before: before.filter((id) => installed.includes(id)),
      met: [...met.filter((id) => installed.includes(id)), ...ready.map(({ id }) => id)],
      unready,
    }
    if (JSON.stringify(kept) !== JSON.stringify(this.kept()))
      writeSpeakingChoice(this.settingsFile, kept)
    return {
      offered: plugins.filter(({ id }) => !unready.includes(id)),
      settled: inUse !== undefined,
    }
  }

  private with(choice: Omit<SpeakingState, 'decided'>): SpeakingState {
    return { ...choice, decided: this.kept().chosen !== undefined }
  }
  state(): SpeakingState {
    return this.with(this.choice.state())
  }
  choose(id: string | null): SpeakingState {
    this.choice.choose(id)
    return this.with(this.choice.now())
  }

  /** The plugins whose tools agents don't get: someone else speaks, or they cannot speak yet. */
  silent(): readonly string[] {
    const { chosen, met, unready } = this.kept()
    const known = (this.choice.now().plugins ?? []).map(({ id }) => id)
    // Its voices may have come since, or it was slow to answer: asked now, for the next message.
    if (unready.length > 0 || known.some((id) => !met.includes(id))) this.choice.state()
    if (chosen === undefined) return unready
    const speak = [...met, ...unready, ...known]
    return [...new Set(speak)].filter((id) => id !== chosen?.id)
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
