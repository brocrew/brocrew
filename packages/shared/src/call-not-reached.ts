/**
 * How a call for BroCrew's own tools reads when it never reached the app, or its answer was lost.
 * The agent host says the sentence to the agent; the window reads it back from the recorded answer.
 * A changed sentence would leave the rows recorded with the old one unread.
 */

/** The app was away: the call never left the server. */
export const NOT_CARRIED_OUT =
  'BroCrew is not connected right now, so this call was not carried out.'

/** The link was lost while the call was on its way. */
export const MAYBE_CARRIED_OUT =
  'The connection to BroCrew was lost during this call, so it may or may not have been carried out.'
