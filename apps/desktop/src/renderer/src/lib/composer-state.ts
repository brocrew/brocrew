/** What the message box is doing, as a conversation's facts decide it. */
export type ComposerState =
  | 'idle'
  /** A turn is running, whoever started it; a send can queue behind it. */
  | 'busy'
  /**
   * Opening the conversation: no turn yet to queue behind or stop.
   * The box locks; the foot's Cancel stops the launch.
   */
  | 'starting'
  /** A permission or a question is waiting on you — a message will not answer it. */
  | 'frozen'

/**
 * A turn is running and can be stopped. Frozen included: a turn waiting on a card will not end on
 * its own.
 */
export function aTurnIsRunning(state: ComposerState): boolean {
  return state === 'busy' || state === 'frozen'
}

/**
 * The box can be written in. Also while a card waits, so whoever is writing when it comes goes on;
 * the words stay in the box until a message can go.
 */
export function takesWriting(state: ComposerState): boolean {
  return state !== 'starting'
}

/** A message can go: now when idle, queued behind the turn when busy. */
export function takesAMessage(state: ComposerState): boolean {
  return state === 'idle' || state === 'busy'
}
