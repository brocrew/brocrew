import type { ToolItem } from './transcript-tool-contracts'
import { BACKGROUND_WORD, backgroundState } from './background-work'

export const TOOL_OUTCOMES = [
  /** No result yet, and not marked unfinished. */
  'running',
  /** The receipt landed, and the work it describes is still going — `backgroundState`'s `running`. */
  'background',
  /** The provider reported success. */
  'done',
  /** Detached work ran to its end — `BACKGROUND_WORD.completed`, *finished*. */
  'completed',
  /** The provider reported failure. */
  'error',
  /** Detached work reported failure. */
  'failed',
  /** One of this app's tools refused it, or it never arrived: {@link ToolItem.undone}. */
  'undone',
  /** Stopped before it finished; not a failure. */
  'stopped',
  /** It ended with no reported outcome. */
  'unknown',
  /** We stopped watching before it reported back: a foreground call or detached work alike. */
  'unfinished',
] as const

export type ToolOutcome = (typeof TOOL_OUTCOMES)[number]

/** Still going, so these rows never join a collapsed run (tool-runs.ts, via toolSettled). */
export const TOOL_OUTCOMES_IN_FLIGHT: readonly ToolOutcome[] = ['running', 'background']

/**
 * The positive set. didNotPlainlySucceed derives the complement, so a new outcome is not
 * plain success.
 */
export const TOOL_OUTCOMES_DONE: readonly ToolOutcome[] = ['done', 'completed']

/** A detachment outranks result: for a backgrounded call, result.ok only says it detached. */
export function toolOutcome(item: ToolItem): ToolOutcome {
  if (item.background !== undefined) {
    const state = backgroundState(item.background)
    return state === 'running' ? 'background' : state
  }
  if (item.undone !== undefined) return 'undone'
  if (item.result) return item.result.ok ? 'done' : 'error'
  return item.unfinished === true ? 'unfinished' : 'running'
}

/** ⚑ Over, whichever way it went — the gate on joining a collapsible run. */
export function toolSettled(item: ToolItem): boolean {
  return !TOOL_OUTCOMES_IN_FLIGHT.includes(toolOutcome(item))
}

export function didNotPlainlySucceed(item: ToolItem): boolean {
  const outcome = toolOutcome(item)
  return !TOOL_OUTCOMES_IN_FLIGHT.includes(outcome) && !TOOL_OUTCOMES_DONE.includes(outcome)
}

/** Six words come from BACKGROUND_WORD, so a collapsed run and the card say the same thing. */
export const TOOL_OUTCOME_WORD: Readonly<Record<ToolOutcome, string>> = {
  running: 'running',
  background: BACKGROUND_WORD.running,
  done: 'done',
  completed: BACKGROUND_WORD.completed,
  error: 'failed',
  undone: 'not done',
  failed: BACKGROUND_WORD.failed,
  stopped: BACKGROUND_WORD.stopped,
  unknown: BACKGROUND_WORD.unknown,
  unfinished: BACKGROUND_WORD.unfinished,
}

/**
 * A reported durationMs wins over subtracting stamps, which also counts transport.
 * A detached call is timed to background.endedAt, since its receipt lands while it runs.
 * at is the call's stamp, which ToolItem does not carry.
 */
export function toolTook(item: ToolItem, at: number | undefined): string | null {
  const reported = (item.background ?? item.result)?.durationMs
  if (reported !== undefined && Number.isFinite(reported) && reported >= 0)
    return durationWords(reported)
  const to = item.background ? item.background.endedAt : item.result?.at
  if (at === undefined || to === undefined) return null
  const ms = to - at
  if (!Number.isFinite(ms) || ms < 0) return null
  return durationWords(ms)
}

export function durationWords(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}
