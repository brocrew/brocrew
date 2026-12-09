/**
 * beginTurn() returns null when the session takes no turns or a turn is already held.
 * SessionMachine.refusedTurn() returns a plain Error for the first, TurnInProgress for the second,
 * both with this text. TurnInProgress keeps the name 'Error' because the renderer's readableError
 * strips a `\w*Error:` prefix.
 */
export const TURN_REFUSED = 'cannot send: session is not active or a turn is in progress'

export class TurnInProgress extends Error {
  constructor() {
    super(TURN_REFUSED)
  }
}
