import type { BackgroundWorkEnding } from '../../../shared/runtime-ipc'

/**
 * Words for one piece of background work: its state, its hover sentence, and the notes beside
 * a shortfall. Every surface reads them, so none names a state its own way.
 */

export type BackgroundOutcome = BackgroundWorkEnding['outcome']

export type BackgroundState = 'running' | 'unfinished' | BackgroundOutcome

export const BACKGROUND_WORD: Record<BackgroundState, string> = {
  /** Not `running…`, which the tool row uses for a call still waiting on its result. */
  running: 'still running',
  /** Set by `stopDetachedWork` at a session boundary when no ending has arrived. Not an outcome. */
  unfinished: 'did not finish',
  /** `ENDING_WORD.completed`'s word. Produced by `task_notification` / `task_updated` `completed`. */
  completed: 'finished',
  /** `ENDING_WORD.failed`'s word. Produced by the same two frames carrying `failed`. */
  failed: 'failed',
  stopped: 'stopped',
  /** An ending with no recognised status. It does not say the work failed. */
  unknown: 'ended, outcome not reported',
}

/**
 * Hover text. None says the turn is over: work can detach mid-turn and end before the turn does.
 */
export const BACKGROUND_SENTENCE: Record<BackgroundState, string> = {
  running: 'Last reported running',
  unfinished: 'Outcome unknown; conversation no longer running',
  completed: 'it kept running after the receipt, and finished',
  failed: 'it kept running after the receipt, and failed',
  stopped: 'stopped before it finished',
  unknown: 'Ended after the receipt. Outcome unknown.',
}

/** An ending outranks `unfinished`, so an ending that arrives after a reopen still shows. */
export function backgroundState(work: {
  outcome?: BackgroundOutcome
  unfinished?: boolean
}): BackgroundState {
  if (work.outcome !== undefined) return work.outcome
  return work.unfinished === true ? 'unfinished' : 'running'
}

/** `dropped` counts rows past the cap and rows with no id, so the note gives no reason. */
export function droppedNote(dropped: number): string {
  return dropped === 1
    ? 'and 1 more is running that this list cannot name'
    : `and ${dropped} more are running that this list cannot name`
}

export function cutNote(cut: number): string {
  return cut === 1 ? '+1 more character' : `+${cut} more characters`
}
