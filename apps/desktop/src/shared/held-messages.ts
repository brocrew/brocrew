/** A message one conversation sent another, held for it: whom it went to and the held row's id. */
export interface HeldMessage {
  readonly to: string
  readonly messageId: string
}

/**
 * What the receiving conversation's own rows say became of a held message. `maybe-sent` ended while
 * it was going out, or went on to the conversation that took the receiver's place. `not-found` is a
 * message its rows do not name, or a conversation that is gone.
 */
export type HeldMessageFate = 'waiting' | 'sent' | 'not-sent' | 'maybe-sent' | 'not-found'

/** Most messages one read asks about. */
export const HELD_MESSAGES_PER_READ = 200
