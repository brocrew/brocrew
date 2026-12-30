import type { TurnEnding } from '@brobot2/shared'
import type { PublicationEpoch } from '../data-version'

/**
 * Subjects of change notices. A notice names what must be read again and carries no
 * replacement data, but for `turn-endings`, which says how turns ended so that nothing is
 * read for it. Live state and kept-file deltas travel on RUNTIME_STATES_CHANNEL instead. Derive the type from these values so validation
 * and the preload filter share the same vocabulary.
 */
export const RUNTIME_CHANGE_SUBJECTS = [
  'conversations',
  'agents',
  'work',
  'persons',
  'starred-conversations',
  'scheduled-work',
  'turn-endings',
  /** What a Files reading reads: a file kept, a task added or retitled, a name, a removal. */
  'files',
  /** What a Team graph reading reads: a conversation's status and last update, its turns, names. */
  'team-graph',
  'documents',
] as const

/** One of {@link RUNTIME_CHANGE_SUBJECTS}. */
export type RuntimeChangeSubject = (typeof RUNTIME_CHANGE_SUBJECTS)[number]

/**
 * ⚑ **The whole payload**: which population is stale. See {@link RUNTIME_CHANGED_CHANNEL}.
 *
 * ⚠️ **A message per subject rather than a list of them**, so a reader never has to decide what a
 * partially-understood message means: a subject it does not know is one message it drops, and every
 * other message is unaffected.
 */
export interface RuntimeChangeMessage {
  readonly what: RuntimeChangeSubject
  /** On a `persons` or `conversations` notice: the publication it was made at. */
  readonly published?: { readonly epoch: PublicationEpoch; readonly seq: number }
  /** On a `conversations` notice: agents whose local process stopped or is on its way out. */
  readonly stopped?: readonly string[]
  /** On a `turn-endings` notice: each turn that ended, oldest first. */
  readonly endings?: readonly ConversationTurnEnding[]
}

/** A conversation's turn that ended, and how. */
export interface ConversationTurnEnding {
  readonly conversation: string
  readonly ending: TurnEnding
}
