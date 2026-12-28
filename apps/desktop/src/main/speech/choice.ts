import { z } from 'zod'
import type { SpeechChoice, SpeechPlugin } from '../../shared/speech-choice'
import type { SpeechPlugins } from '../plugins/lifecycle/speech'

/** Plugins start seconds after the app, and are away while they are updated. */
const ASK_AGAIN = 3_000
const TRIES = 20

export const KeptPlugin = z.object({ id: z.string(), name: z.string(), note: z.string() })

interface ChoiceDeps<One extends SpeechPlugin> {
  /** What a person chose, as kept on this computer. */
  readonly kept: () => SpeechPlugin | null
  readonly keep: (plugin: SpeechPlugin | null) => void
  readonly list: () => Promise<SpeechPlugins<One>> | undefined
  /** A whole list came; answers which of them a person can choose, and whether it settled that. */
  readonly listed?: (list: SpeechPlugins<One>) => { offered: readonly One[]; settled: boolean }
  /** The choice moved, or what there is to choose from. */
  readonly changed: () => void
  readonly ending: AbortSignal
}

/** Which plugin a person chose for one thing, among those that offer it. */
export class PluginChoice<One extends SpeechPlugin = SpeechPlugin> {
  /** The plugins there were to choose from when that was last known. */
  private known: readonly SpeechPlugin[] | null = null
  private asking: Promise<void> | undefined
  constructor(private readonly deps: ChoiceDeps<One>) {}

  /**
   * What was chosen, at once: the plugins start seconds after the app and are gone while they are
   * updated, and this must not turn to another way meanwhile. It stops counting only when a whole
   * list says that the plugin is gone.
   */
  now(): SpeechChoice {
    const kept = this.deps.kept()
    const chosen =
      kept === null || this.known === null
        ? kept
        : (this.known.find((one) => one.id === kept.id) ?? null)
    return { chosen, plugins: this.known }
  }

  /** What is known now, at once. The plugins are asked beside it, and a change is told. */
  state(): SpeechChoice {
    this.asking ??= this.askThePlugins().finally(() => {
      this.asking = undefined
    })
    return this.now()
  }

  /** One that is installed and no longer offers this stays chosen until the person picks another. */
  private withTheChosen(
    installed: readonly string[],
    plugins: readonly One[],
  ): readonly SpeechPlugin[] {
    const kept = this.deps.kept()
    const silent = kept && installed.includes(kept.id) && !plugins.some(({ id }) => id === kept.id)
    const offered = plugins.map(({ id, name, note }) => ({ id, name, note }))
    return silent ? [...offered, kept] : offered
  }

  private async askThePlugins(): Promise<void> {
    for (let tries = 0; tries < TRIES && !this.deps.ending.aborted; tries++) {
      if (tries > 0) await new Promise((again) => setTimeout(again, ASK_AGAIN).unref())
      const before = JSON.stringify(this.known)
      let settled = false
      const list = await this.deps.list()?.catch(() => undefined)
      if (list?.complete) {
        const said = this.deps.listed?.(list)
        settled = said?.settled ?? false
        this.known = this.withTheChosen(list.installed, said?.offered ?? list.plugins)
      }
      if (settled || JSON.stringify(this.known) !== before) this.deps.changed()
      if (list?.complete) return
    }
  }

  choose(id: string | null): void {
    const plugin = id === null ? null : this.known?.find((one) => one.id === id)
    if (plugin === undefined) throw new Error('This plugin is not there to choose.')
    this.deps.keep(plugin)
    this.deps.changed()
  }
}
