/** Main asks its window to do something for the assistant, and the window says how that ended. */
export const ASKED_OF_WINDOW_CHANNEL = 'app:asked-of-window'
export const WINDOW_DID_CHANNEL = 'app:window-did'

export const OPENS_IN_WINDOW = ['conversation', 'question', 'page'] as const

/** What the assistant can do for the person as their own press in the window does it. */
export const PRESSES = ['cancel-scheduled', 'dismiss-reminder'] as const

export type AskedOfWindow =
  /** Everything that waits for the person, with the ids the others take. */
  | { readonly kind: 'waiting' }
  | {
      readonly kind: (typeof OPENS_IN_WINDOW)[number]
      /** A conversation's address, id or link, an open question's id, or a page's name. */
      readonly target: string
    }
  /** What the person said to a question put to them, by its id, or to a to-do. */
  | { readonly kind: 'answer'; readonly target: string; readonly words: string }
  | {
      readonly kind: 'to-do'
      readonly target: string
      readonly done: boolean
      readonly words: string
    }
  /** What the person says to an agent: in a conversation, or in a new one with the agent named. */
  | { readonly kind: 'write'; readonly target: string; readonly words: string }
  | { readonly kind: 'start'; readonly target: string; readonly words: string }
  | {
      readonly kind: (typeof PRESSES)[number]
      /** The id of something scheduled, or of one due time of a reminder. */
      readonly target: string
      /** Why something scheduled is cancelled, if the person said; otherwise empty. */
      readonly words: string
    }

export interface WindowDid {
  readonly done: boolean
  /** What was done, or why it wasn't; for `waiting`, the list. */
  readonly says: string
}

export type AsksWindow = (asked: AskedOfWindow) => Promise<WindowDid>
