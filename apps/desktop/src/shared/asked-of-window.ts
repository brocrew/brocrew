import type { Provider } from '@brobot2/shared'

/** Main asks its window to do something for the assistant, and the window says how that ended. */
export const ASKED_OF_WINDOW_CHANNEL = 'app:asked-of-window'
export const WINDOW_DID_CHANNEL = 'app:window-did'

export const OPENS_IN_WINDOW = ['conversation', 'question', 'page', 'agent', 'file'] as const
/** The parts of a conversation's side panel. */
export const SIDE_PANELS = ['agent', 'work', 'files', 'info'] as const

/** What the assistant can do for the person as their own press in the window does it. */
export const PRESSES = [
  'cancel-scheduled',
  'dismiss-reminder',
  'archive',
  'restore',
  'star',
  'unstar',
] as const

/** The rarer things it can do for the person, as their own press does them, with what each needs. */
export const WHAT_CHANGES_NEED = {
  'open-workspace': ['target'],
  'create-workspace': ['name'],
  'rename-workspace': ['name'],
  'unlist-workspace': ['target'],
  'check-updates': [],
  'download-update': [],
  'update-when-quiet': [],
  'update-now': [],
  'cancel-update': [],
  'check-by-itself': [],
  'stop-checking-by-itself': [],
  'add-server': ['target'],
  'rename-connection': ['target', 'name'],
  'remove-server': ['target'],
  'add-key-connection': [],
  'update-plugin': ['target'],
  'install-plugin': ['target'],
  'set-up-plugin': ['target'],
  'start-phone-access': [],
  'stop-phone-access': [],
  'choose-who-speaks': ['target'],
  'choose-who-writes-down': ['target'],
  'rename-agent': ['target'],
  'set-agent-provider': ['target'],
  'turn-skill-on': ['target'],
  'turn-skill-off': ['target'],
  'set-goal': ['target', 'name'],
  'clear-goal': ['target'],
  'export-conversation': ['target'],
  'export-provider-file': ['target'],
  'import-conversation': ['target'],
  'bring-in-conversation': ['target'],
} satisfies Readonly<Record<string, readonly ('target' | 'name')[]>>
type Change = keyof typeof WHAT_CHANGES_NEED
export const CHANGES = Object.keys(WHAT_CHANGES_NEED) as [Change, ...Change[]]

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
  'leave-planning',
  'take-back',
  'stop-background',
  ...FOR_EVERYONE,
  'setting',
] as const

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
  | { readonly kind: 'write'; readonly target: string; readonly words: string }
  | { readonly kind: 'start'; readonly target: string; readonly words: string }
  | {
      readonly kind: (typeof PRESSES)[number]
      /** The id of something scheduled or of one due time of a reminder, or a conversation. */
      readonly target: string
      /** Why something scheduled is cancelled, if the person said; otherwise empty. */
      readonly words: string
    }
  | {
      readonly kind: (typeof CHANGES)[number]
      /** The name of what it is about, or what else tells it apart; empty where it needs none. */
      readonly target: string
      /** Its new name or goal, for a kind that gives one; otherwise empty. */
      readonly name: string
      /** The provider it is from or belongs to, or that an agent gets, if said; otherwise empty. */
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
  | { readonly kind: 'leave-planning'; readonly target: string }
  /** One thing in a conversation, by its id: a message of the person's that still waits there. */
  | { readonly kind: 'take-back'; readonly target: string; readonly id: string }
  /** A helper or a command that runs in the background of a conversation, by its id. */
  | { readonly kind: 'stop-background'; readonly target: string; readonly id: string }
  /** Every agent, so nothing is named. */
  | { readonly kind: (typeof FOR_EVERYONE)[number]; readonly target: '' }
  /** On or off, or the name or colour itself; an empty name is the workspace's own. */
  | { readonly kind: 'setting'; readonly target: (typeof SETTINGS)[number]; readonly to: string }

export interface WindowDid {
  readonly done: boolean
  /** What was done, or why it wasn't; for `waiting`, the list. */
  readonly says: string
}

export type AsksWindow = (asked: AskedOfWindow) => Promise<WindowDid>
