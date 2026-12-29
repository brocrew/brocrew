import type { ContextReading } from '../events'
import { isRecord } from '../wire-values'

type Reading = Exclude<ContextReading, { kind: 'unknown' }>

/**
 * The context sizes Claude Code names in its turn results, one per model, and the model this
 * conversation's readings are of. A model no result has named yet is read as tokens alone.
 */
export class ClaudeContextWindow {
  private readonly sizes = new Map<string, number>()
  private selected: string | undefined
  private model: string | undefined
  /** What the newest reading said, for when its model's size arrives after it. */
  private newest: { readonly used: number; readonly window: number | undefined } | undefined

  selectModel(model: string | undefined): void {
    this.selected = model
    this.model = model
    this.newest = undefined
  }

  /**
   * A result files a model's size under the selected name. The API's own name for that model leaves
   * out `[1m]` and may add a release date.
   */
  startMessage(reported: string): void {
    const asked = this.selected?.replace(/\[1m\]$/, '')
    const isAsked =
      asked !== undefined &&
      reported.startsWith(asked) &&
      /^(-\d{8})?$/.test(reported.slice(asked.length))
    this.model = isAsked ? this.selected : reported
  }

  reading(used: number): Reading {
    const window = this.model === undefined ? undefined : this.sizes.get(this.model)
    this.newest = { used, window }
    const model = this.model ? { model: this.model } : {}
    return window === undefined
      ? { kind: 'tokens', used, ...model }
      : { kind: 'proportional', used, window, windowSource: 'reported', ...model }
  }

  /** Takes in a result's `modelUsage`; the newest reading again when its size is new with it. */
  learn(modelUsage: unknown): Reading | null {
    if (!isRecord(modelUsage)) return null
    for (const [model, usage] of Object.entries(modelUsage)) {
      const window = isRecord(usage) ? usage['contextWindow'] : undefined
      if (typeof window === 'number' && window > 0) this.sizes.set(model, window)
    }
    if (this.newest === undefined || this.model === undefined) return null
    return this.sizes.get(this.model) === this.newest.window ? null : this.reading(this.newest.used)
  }
}
