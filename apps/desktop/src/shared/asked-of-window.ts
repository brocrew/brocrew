import type { Provider } from '@brobot2/shared'

/** Main asks its window to do something for the assistant, and the window says how that ended. */
export const ASKED_OF_WINDOW_CHANNEL = 'app:asked-of-window'
export const WINDOW_DID_CHANNEL = 'app:window-did'

export const OPENS_IN_WINDOW = ['conversation', 'question', 'page', 'agent', 'file'] as const
/** The parts of a conversation's side panel. */
export const SIDE_PANELS = ['agent', 'files', 'info'] as const

/** What the assistant can do for the person as their own press in the window does it. */
export const PRESSES = [
  'cancel-scheduled',
  'dismiss-reminder',
  'archive',
  'restore',
  'star',
  'unstar',
] as const

/** What it does with the words it put into a conversation's message box, once they stand there. */
export const DRAFT_PRESSES = ['take-out-draft', 'bring-back-draft', 'send-draft'] as const

/** How the answer begins for words that stand in a message box and have not gone. */
export const NOT_SENT_YET = 'Not sent yet: '

/**
 * The rarer things it can do for the person, also as their own press does them, each with what has
 * to be said for it.
 */
export const CHANGES = {
  'open-workspace': ['target'],
  'create-workspace': ['name'],
  'rename-workspace': ['name'],
  'check-updates': [],
  'download-update': [],
  'update-when-quiet': [],
  'update-now': [],
  'cancel-update': [],
  'add-server': ['target'],
  'rename-connection': ['target', 'name'],
  'remove-server': ['target'],
  'add-key-connection': [],
  'update-plugin': ['target'],
  'install-plugin': ['target'],
  'set-up-plugin': ['target'],
  'start-phone-access': [],
  'stop-phone-access': [],
  'rename-agent': ['target'],
  'set-agent-provider': ['target'],
  'turn-skill-on': ['target'],
  'turn-skill-off': ['target'],
  'export-conversation': ['target'],
  'export-provider-file': ['target'],
  'import-conversation': ['target'],
} as const satisfies Record<string, readonly ('target' | 'name')[]>

/** What the pause at the top of the window does with every agent at once. */
export const FOR_EVERYONE = ['pause', 'resume', 'stop-now', 'emergency-stop'] as const

/**
 * What the person's page General in Settings switches or sets, without Ask or Auto. Phone access is
 * one of the {@link CHANGES}.
 */
export const SETTINGS = [
  'attention',
  'debug',
  'dock-label',
  'dock-label-name',
  'dock-label-colour',
] as const

/** What the assistant can change for the person as the window's own controls do it. */
export const CONTROLS = [
  'model',
  'plan-first',
  'take-back',
  'stop-background',
  ...FOR_EVERYONE,
  'setting',
  'read-aloud',
  'stop-reading',
  'who-reads',
] as const

interface PassedOnWords {
  readonly target: string
  readonly words: string
  /** The assistant that passes them on. Another may be chosen before they have gone. */
  readonly by: string
}

export type AskedOfWindow =
  /** Everything that waits for the person, with the ids the others take. */
  | { readonly kind: 'waiting' }
  | {
      readonly kind: 'conversation'
      /** Its address, id or link. */
      readonly target: string
      /** The part of its side panel to show with it. */
      readonly panel?: (typeof SIDE_PANELS)[number]
    }
  | {
      readonly kind: Exclude<(typeof OPENS_IN_WINDOW)[number], 'conversation'>
      /**
       * An open question's id, a page's name, an agent's name, or a file: its path under Files, or
       * the id of one kept with a piece of work.
       */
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
  | ({ readonly kind: 'write' } & PassedOnWords)
  | ({ readonly kind: 'start' } & PassedOnWords)
  /** Words for a conversation's message box, where the person reads them before they go. */
  | ({ readonly kind: 'draft' } & PassedOnWords)
  | ({ readonly kind: (typeof DRAFT_PRESSES)[number] } & Omit<PassedOnWords, 'words'>)
  | {
      readonly kind: (typeof PRESSES)[number]
      /** The id of something scheduled or of one due time of a reminder, or a conversation. */
      readonly target: string
      /** Why something scheduled is cancelled, if the person said; otherwise empty. */
      readonly words: string
    }
  | {
      readonly kind: keyof typeof CHANGES
      /** The name of what it is about, or what else tells it apart; empty where it needs none. */
      readonly target: string
      /** Its new name, for a kind that gives one; otherwise empty. */
      readonly name: string
      /** The provider a server or a connection belongs to or an agent gets, if said; otherwise empty. */
      readonly provider: Provider | ''
    }
  /** A conversation's model and effort by name; what the person did not name is empty. */
  | {
      readonly kind: 'model'
      readonly target: string
      readonly model: string
      readonly effort: string
    }
  | { readonly kind: 'plan-first'; readonly target: string }
  /** One thing in a conversation, by its id: a message of the person's that still waits there. */
  | { readonly kind: 'take-back'; readonly target: string; readonly id: string }
  /** A helper or a command that runs in the background of a conversation, by its id. */
  | { readonly kind: 'stop-background'; readonly target: string; readonly id: string }
  /** Every agent, so nothing is named. */
  | { readonly kind: (typeof FOR_EVERYONE)[number]; readonly target: '' }
  /** A conversation's last answer, as the button beside it does. */
  | { readonly kind: 'read-aloud'; readonly target: string }
  | { readonly kind: 'stop-reading'; readonly target: '' }
  /** Who reads aloud on this computer, by name. */
  | { readonly kind: 'who-reads'; readonly target: string }
  /** On or off, or the name or colour itself; an empty name is the workspace's own. */
  | { readonly kind: 'setting'; readonly target: (typeof SETTINGS)[number]; readonly to: string }

export interface WindowDid {
  readonly done: boolean
  /** `false` where nobody knows whether it was done. */
  readonly known?: false
  /** What was done, or why it wasn't; for `waiting`, the list. */
  readonly says: string
}

export type AsksWindow = (asked: AskedOfWindow) => Promise<WindowDid>
