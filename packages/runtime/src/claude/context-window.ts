import type { ContextReading } from '../events'

// Documented Claude model sizes, not a measurement of the session's active cap.
// Recheck these entries when changing the bundled Claude Code version:
// https://code.claude.com/docs/en/model-config#extended-context
// https://platform.claude.com/docs/en/models/overview
const KNOWN_WINDOWS = new Map<string, number>([
  ['claude-haiku-4-5', 200_000],
  ['claude-haiku-4-5-20251001', 200_000],
  ['claude-haiku-5-5', 1_000_000],
  ['claude-sonnet-5', 1_000_000],
  ['claude-sonnet-5-5', 1_000_000],
  ['claude-sonnet-5-6', 1_000_000],
  ['claude-opus-4-8', 1_000_000],
  ['claude-opus-4-8[1m]', 1_000_000],
  ['claude-opus-5', 1_000_000],
  ['claude-opus-5[1m]', 1_000_000],
  ['claude-opus-5-5', 1_000_000],
  ['claude-opus-5-5[1m]', 1_000_000],
  ['claude-opus-5-6', 1_000_000],
  ['claude-opus-5-6[1m]', 1_000_000],
  ['claude-fable-5-2', 1_000_000],
  ['claude-opus-4-6[1m]', 1_000_000],
  ['claude-sonnet-4-6[1m]', 1_000_000],
])

const SELECTION_SETS_THE_WINDOW = new Set(['claude-opus-4-6', 'claude-sonnet-4-6'])

/** The top-level message's model supplies the denominator for its later usage frames. */
export class ClaudeContextWindow {
  private selected: string | undefined
  private window: number | undefined

  selectModel(model: string | undefined): void {
    this.selected = model
    this.window = undefined
  }

  startMessage(reported: string): void {
    this.window = KNOWN_WINDOWS.get(reported)
    if (!SELECTION_SETS_THE_WINDOW.has(reported)) return
    // Claude Code strips [1m] from the API request. The SDK selection disambiguates the bare ID.
    if (this.selected === reported) this.window = 200_000
    else if (this.selected === `${reported}[1m]`) this.window = KNOWN_WINDOWS.get(this.selected)
  }

  reading(used: number): Exclude<ContextReading, { kind: 'unknown' }> {
    return this.window === undefined
      ? { kind: 'tokens', used }
      : { kind: 'proportional', used, window: this.window, windowSource: 'model-table' }
  }
}
