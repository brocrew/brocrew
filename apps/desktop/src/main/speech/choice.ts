import { z } from 'zod'
import type { SpeechChoice, SpeechPlugin } from '../../shared/speech-choice'
import type { SpeechPlugins } from '../plugins/lifecycle/speech'

/** Plugins start seconds after the app, and are away while they are updated. */
const ASK_AGAIN = 3_000
const TRIES = 20

export const KeptPlugin = z.object({ id: z.string(), name: z.string(), note: z.string() })

interface ChoiceDeps {
  /** What a person chose, as kept on this computer. */
  readonly kept: () => SpeechPlugin | null
  readonly keep: (plugin: SpeechPlugin | null) => void
  readonly list: () => Promise<SpeechPlugins> | undefined
  /** The choice moved, or what there is to choose from. */
  readonly changed: () => void
  readonly ending: AbortSignal
}

/** Which plugin a person chose for one thing, among those that offer it. */
export class PluginChoice {
  /** The plugins there were to choose from when that was last known. */
  private known: readonly SpeechPlugin[] | null = null
  private asking: Promise<void> | undefined
  private reading: Promise<boolean> | undefined
  private installed: readonly string[] = []
  constructor(private readonly deps: ChoiceDeps) {}

  /**
   * What was chosen, at once: the plugins start seconds after the app and are gone while they are
   * updated, and this must not turn to another way meanwhile. It stops counting only when a whole
   * list says that the plugin is gone.
   */
  now(): SpeechChoice {
    const kept = this.deps.kept()
    if (!kept || this.known === null) return { chosen: kept, plugins: this.known }
    const chosen =
      this.known.find(({ id }) => id === kept.id) ??
      (this.installed.includes(kept.id)
        ? { ...kept, unavailable: 'This plugin doesn’t offer this here.' }
        : null)
    return { chosen, plugins: this.known }
  }

  /** What is known now, at once. The plugins are asked beside it, and a change is told. */
  state(): SpeechChoice {
    this.asking ??= this.askThePlugins().finally(() => {
      this.asking = undefined
    })
    return this.now()
  }

  async refresh(): Promise<SpeechChoice> {
    if (!(await this.askOnce())) this.state()
    return this.now()
  }

  private async askThePlugins(): Promise<void> {
    for (let tries = 0; tries < TRIES && !this.deps.ending.aborted; tries++) {
      if (tries > 0) await new Promise((again) => setTimeout(again, ASK_AGAIN).unref())
      if (await this.askOnce()) return
    }
  }

  private askOnce(): Promise<boolean> {
    return (this.reading ??= this.readList().finally(() => {
      this.reading = undefined
    }))
  }

  private async readList(): Promise<boolean> {
    const list = await this.deps.list()?.catch(() => undefined)
    if (!list?.complete) return false
    const before = JSON.stringify(this.now())
    this.known = list.plugins
    this.installed = list.installed
    if (JSON.stringify(this.now()) !== before) this.deps.changed()
    return true
  }

  choose(id: string | null): void {
    const plugin = id === null ? null : this.now().plugins?.find((one) => one.id === id)
    if (plugin === undefined || plugin?.unavailable !== undefined)
      throw new Error('This plugin is not there to choose.')
    this.deps.keep(plugin === null ? null : KeptPlugin.parse(plugin))
    this.deps.changed()
  }
}
