import type { RunningState } from '../../../shared/runtime-ipc'

/** Words for conversation-row presses and answer notices. Imports no store, bridge or host. */

export const OPEN_THE_CONVERSATION = 'Open the conversation'

export const COULD_NOT_BE_OPENED = 'That conversation could not be opened.'

/** `||` rather than `??`: an empty or blank reason falls back to COULD_NOT_BE_OPENED. */
export function refusedToOpen(reason: string | null): string {
  return reason?.trim() || COULD_NOT_BE_OPENED
}

/** What a check of a server conversation says when it could not be made and the host gave no reason. */
export const COULD_NOT_CHECK = "Couldn't check. Try again."

/** What a check that failed says: the host's own words, or {@link COULD_NOT_CHECK}. */
export function couldNotCheck(reason: string | null): string {
  return reason?.trim() || COULD_NOT_CHECK
}

/** Says "take it over" because the press makes this window the owner (claimSession). */
export const TAKE_IT_OVER_TO_ANSWER_HERE = 'Take it over to answer here'

/** Shown on a card another window holds. No press: the app cannot switch windows. */
export const ANSWERED_IN_THE_OTHER_WINDOW =
  'This conversation is open in another window — it is answered there.'

/** Shown where no window holds the conversation, beside TAKE_IT_OVER_TO_ANSWER_HERE. */
export const ANSWERED_ONCE_A_WINDOW_TAKES_IT = 'Open the conversation to answer.'

export const OPEN_IN_ANOTHER_WINDOW = 'open in another window'

/** `in-a-window` cannot say which window owns it, so `held` rules out this one. */
export function openElsewhere(running: RunningState, held: boolean): boolean {
  return running === 'in-a-window' && !held
}
