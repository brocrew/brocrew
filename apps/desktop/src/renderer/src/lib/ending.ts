import type { TurnEnding } from '../../../shared/runtime-ipc'

/**
 * Words for a turn's end_reason. `completed` has a word too, so a missing word is not read as a
 * clean finish.
 */

export const ENDING_WORD: Record<TurnEnding, string> = {
  completed: 'finished',
  failed: 'failed',
  interrupted: 'interrupted',
  ended: 'cut off',
  unknown: 'unknown',
}

/** `unknown` says we saw no ending, not that the turn did not finish. */
export const ENDING_SENTENCE: Record<TurnEnding, string> = {
  completed: 'its last turn finished',
  failed: 'its last turn failed',
  /**
   * Passive because the app writes `interrupted` too, for example when a conversation is closed
   * mid-turn (close() calls forceEnd).
   */
  interrupted: 'its last turn was stopped before it finished',
  ended: 'it stopped while a turn was still running',
  unknown: 'Turn outcome unknown',
}

export function endedUnfinished(ending: TurnEnding | null): ending is TurnEnding {
  return ending !== null && ending !== 'completed'
}

export function endingLabel(ending: TurnEnding | null): { word: string; sentence: string } | null {
  return ending === null ? null : { word: ENDING_WORD[ending], sentence: ENDING_SENTENCE[ending] }
}
