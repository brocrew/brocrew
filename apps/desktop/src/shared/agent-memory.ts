import type { InjectedInstruction, RefusedInstruction } from './instruction-contracts'
/**
 * What an agent has in its memory store now, read live without a conversation, and what a person
 * did to it. `SessionInstructions.agentMemory` is the other reading: what one conversation was
 * given when it opened.
 *
 * Every import here is a type, so the window can use this module; the filesystem work is in
 * `main/runtime/agent-memory-reading.ts` and `main/runtime/agent-memory.ts`. An entry's text is
 * shown and never interpreted.
 */
import type { Provider } from '@brobot2/shared'
import type { ActedBy } from './who-did-it'

/**
 * One provider's store for one agent. An empty list alone would hide which of these it is: never
 * run on this provider, nothing written, not readable (see {@link AgentMemoryStore.refused}), read
 * (the only state with entries), or a page asked past the end.
 */
export type MemoryStoreState =
  'no-home' | 'nothing-written' | 'unreadable' | 'read' | 'past-the-last-page'

/** What each state means, in a person's words. */
export const MEMORY_STORE_IS: Readonly<Record<MemoryStoreState, string>> = {
  'no-home': 'this agent has never run on this provider, so there is no store to read',
  'nothing-written': 'this agent hasn’t written anything down yet',
  unreadable: 'this store is here and this app could not read it — the reasons are listed',
  read: 'what this agent has written down',
  'past-the-last-page': 'this page starts after the last entry this agent has written down',
}

/** What a person did to one entry. */
export const MEMORY_AMENDMENT = ['removed', 'corrected', 'restored'] as const

/** Ordinary edits cannot request a restoration or supply its saved text. */
export const MEMORY_EDIT = ['removed', 'corrected'] as const
export type MemoryEditAct = (typeof MEMORY_EDIT)[number]

/** One of {@link MEMORY_AMENDMENT}. */
export type MemoryAmendmentAct = (typeof MEMORY_AMENDMENT)[number]

/** Describes the edit; the amendment records its actor separately. */
export const AMENDMENT_MEANS: Readonly<Record<MemoryAmendmentAct, string>> = {
  removed: 'this entry was taken out of the agent’s memory',
  corrected: 'the text of this entry was replaced',
  restored: 'this entry was brought back from its saved copy',
}

/**
 * Reading follows a link, because the provider already read the target. Writing does not: it would
 * delete or rewrite a file outside BroCrew's own folders.
 */
const MEMORY_IS_SOMEWHERE_ELSE =
  'This entry’s file lives outside BroCrew’s own folders, so BroCrew will not change it here. The ' +
  'path it really leads to is shown beside it.'

/** One entry in an agent's memory store. */
export interface AgentMemoryEntry extends InjectedInstruction {
  /**
   * `false` when the entry's real file is outside the managed provider-homes root. The write checks
   * again; this keeps the window from offering a control that would refuse.
   */
  readonly amendable: boolean
}

/**
 * One provider's memory store for one agent, at one moment. A reading has one per `Provider`,
 * not only the one the agent uses now: an agent that switched has notes under both.
 */
export interface AgentMemoryStore {
  readonly provider: Provider
  readonly state: MemoryStoreState
  /** The store's directory when there is one to name. */
  readonly dir: string | null
  /** Empty on every state but `read`. */
  readonly entries: readonly AgentMemoryEntry[]
  /** Every source that exists and was not readable, with its reason. */
  readonly refused: readonly RefusedInstruction[]
  /**
   * Paging. `total` is every file a page could show; `limit` counts topic files or notes, and the
   * fixed files are on page one. `nextAfter` is the last topic file or note this page went through,
   * `null` after the last page. The unpaged read is page one as a launch reads it. A store with no
   * home has neither on the unpaged read, and `0` and `null` on the paged one.
   */
  readonly total?: number
  readonly nextAfter?: string | null
}

/** Recovery metadata is absent on legacy completed records; absence is never an observation. */
export interface MemoryObservation {
  /** Undefined on legacy digest-only observations; null records absence. */
  readonly text?: string | null
  readonly unreadable?: true
  readonly cause?: string
}
export type MemoryOutcome = 'pending' | 'done' | 'partial' | 'unchanged'
export interface MemorySettlement {
  readonly by: ActedBy
  readonly at: number
}

export interface MemoryAmendment {
  /** `mem:<folded slug>:<seq>`. */
  readonly id: string
  /** 1-based and increasing per identity. */
  readonly seq: number
  /** Which provider's store this entry was in. */
  readonly provider: Provider
  /** The absolute path this app derived. It may name a file that no longer exists. */
  readonly entry: string
  /** One of {@link MEMORY_AMENDMENT}. */
  readonly act: MemoryAmendmentAct
  readonly by: ActedBy
  /** The text before, verbatim; `null` when there was no entry before a restoration. */
  readonly textBefore: string | null
  /** The text now, or `null` for a removal. The schema checks it against `act`. */
  readonly textAfter: string | null
  /** The deletion restored, or the restoration reversed; absent for ordinary old edits. */
  readonly sourceId?: string
  /** Pending records describe planned text; only an observation establishes the actual outcome. */
  readonly outcome?: MemoryOutcome
  readonly actual?: MemoryObservation
  readonly settlement?: MemorySettlement
  /** When the act was performed — epoch milliseconds, this machine's wall clock. */
  readonly at: number
}

/**
 * Why a person's change did not land. `unreadable`: what is there could not be read, so it is not
 * destroyed. `write-failed`: nothing changed. `not-recorded`: no promise either way; a saved intent
 * stays pending until checked.
 */
export const AMENDMENT_REFUSED = [
  'no-such-entry',
  'somewhere-else',
  'unreadable',
  'write-failed',
  'not-recorded',
  'confirmation-required',
  'changed-or-unreadable',
  'source-changed',
  'pending',
  'closing',
  'interruption-needs-checking',
  'nothing-changed',
  'change-incomplete',
] as const

/** One of {@link AMENDMENT_REFUSED}. */
export type AmendmentRefused = (typeof AMENDMENT_REFUSED)[number]

/** What a person is told for each, with what to do next. */
export const REFUSAL_MEANS: Readonly<Record<AmendmentRefused, string>> = {
  'no-such-entry':
    'this entry is not in the store any more — the agent may have changed it. Look again.',
  'somewhere-else': MEMORY_IS_SOMEWHERE_ELSE,
  unreadable:
    'BroCrew could not read this entry, so it will not change it. The reason is listed beside it.',
  'write-failed': 'the file could not be written. Nothing changed and nothing was recorded.',
  'not-recorded': "BroCrew couldn't record this change. Look at the entry before trying again.",
  'confirmation-required': 'Confirm the change first.',
  'changed-or-unreadable': "This entry changed or couldn't be read. Look again before changing it.",
  'source-changed': "This change can't be undone any more. Look at the entry and its history.",
  pending: 'An earlier change needs checking first.',
  closing: 'BroCrew is closing. Try again after it reopens.',
  'interruption-needs-checking':
    "BroCrew couldn't finish checking an interrupted change. Look at the entry before trying again.",
  'nothing-changed': "The entry wasn't changed. Look again before trying.",
  'change-incomplete':
    "BroCrew couldn't confirm the change finished. Look at the entry and its history.",
}

/** What one attempt did. Both arms carry a fresh reading, so the window never re-reads. */
export type AgentMemoryAmended =
  | {
      readonly done: true
      readonly amendment: MemoryAmendment
      readonly reading: AgentMemoryReading
    }
  | {
      readonly done: false
      readonly refused: AmendmentRefused
      readonly cause?: string
      readonly reading: AgentMemoryReading
    }

/** What a person asked for: the payload of one change. */
export interface MemoryAmendmentAsked {
  readonly confirmed: boolean
  readonly profileId: string
  readonly provider: Provider
  /**
   * The entry as the reading named it. Never used as a path: the main side re-reads the store and
   * looks this string up.
   */
  readonly entry: string
  /** One of {@link MEMORY_AMENDMENT}. */
  readonly act: MemoryEditAct
  /** The replacement for `corrected`; ignored for `removed`. */
  readonly text: string
}

/** A person reverses a recorded change, using only the saved text in its history. */
export interface MemoryUndoAsked {
  readonly profileId: string
  readonly sourceId: string
  readonly confirmed: boolean
}
export interface MemoryCheckAsked {
  readonly profileId: string
  readonly confirmed: boolean
}
export type MemoryChecked =
  | { readonly done: true; readonly reading: AgentMemoryReading }
  | {
      readonly done: false
      readonly refused: AmendmentRefused
      readonly cause?: string
      readonly reading: AgentMemoryReading
    }

/** Unknown internal failures never promise that the entry was unchanged. */
export function memoryChangeRefusal(reason: string | undefined): AmendmentRefused {
  return (AMENDMENT_REFUSED as readonly string[]).includes(reason ?? '')
    ? (reason as AmendmentRefused)
    : 'change-incomplete'
}

/** One change as a writer states it; the store allocates `id`, `seq` and `at`. */
export interface MemoryAmendmentWrite {
  /** The identity whose memory was changed; the store folds it. */
  readonly profileSlug: string
  readonly provider: Provider
  /** The absolute path this app derived. */
  readonly entry: string
  /** One of {@link MEMORY_AMENDMENT}. */
  readonly act: MemoryAmendmentAct
  /** Who this app believes performed the act, at the moment it was performed. */
  readonly by: ActedBy
  /** What was there, verbatim; `null` when there was no entry before a restoration. */
  readonly textBefore: string | null
  /** What is there now, or `null` for a removal. */
  readonly textAfter: string | null
  /** The deletion restored, or the restoration reversed; absent for ordinary old edits. */
  readonly sourceId?: string
}

/** The stores and the changes made to them, read together so they cannot disagree. */
export interface AgentMemoryReading {
  readonly changing?: true
  readonly needsChecking?: true
  /** The identity this is about, folded. */
  readonly profileId: string
  /** One per `Provider`, in a fixed order. */
  readonly stores: readonly AgentMemoryStore[]
  /** Newest first. */
  readonly amendments: readonly MemoryAmendment[]
  /** When this reading was asked for, before the first file was read. */
  readonly readAt: number
}
