import type { TranscriptItem } from './transcript-message-contracts'
import { drawsAsACard } from './draws-as-a-card'

/**
 * Whose words a row carries, decided from its kind and fields, never its text.
 * Rows from another conversation are drawn in a card shifted right.
 */

/**
 * Whose words a KIND carries.
 *
 * | value | means |
 * |---|---|
 * | `this-conversation` | the person, or this conversation's own agent and what it did — the two participants |
 * | `another-conversation` | an agent in a DIFFERENT conversation — always from outside |
 * | `the-app` | the app speaking in its own voice (a notice, a go-ahead, a report of a person's decision) |
 * | `shared-memory` | a note in the agent's memory store, which any conversation of that agent may write — no sender, by design |
 * | `depends-on-the-row` | decided by {@link fromOutside}, per row |
 * | `unknown` | a payload this app cannot read |
 */
export type WhoseWords =
  | 'this-conversation'
  | 'another-conversation'
  | 'the-app'
  | 'shared-memory'
  | 'depends-on-the-row'
  | 'unknown'

/**
 * `satisfies` makes a new TranscriptItem kind a compile error until classified here.
 * notice, appNotice and continuation are the app's words, so they are not carded.
 */
export const WHOSE_WORDS = {
  user: 'this-conversation',
  assistant: 'this-conversation',
  tool: 'this-conversation',
  thinking: 'this-conversation',
  plan: 'this-conversation',
  subAgent: 'this-conversation',
  image: 'this-conversation',
  permission: 'this-conversation',
  userInput: 'this-conversation',
  memoryRecall: 'this-conversation',
  turnSummary: 'this-conversation',
  commandSummary: 'this-conversation',
  codeChange: 'this-conversation',
  continuation: 'the-app',
  appNotice: 'the-app',
  notice: 'the-app',
  compaction: 'the-app',
  reset: 'the-app',
  memoryLoaded: 'the-app',
  memoryNote: 'shared-memory',
  relayed: 'another-conversation',
  workReport: 'depends-on-the-row',
  queued: 'depends-on-the-row',
  unknown: 'unknown',
} as const satisfies Readonly<Record<TranscriptItem['kind'], WhoseWords>>

/** Returns the wide type: indexing the as-const table would narrow away 'another-conversation'. */
export function whoseWordsOf(kind: TranscriptItem['kind']): WhoseWords {
  return WHOSE_WORDS[kind]
}

/** The sender's profile slug, or undefined when unnamed. */
export interface FromOutside {
  readonly sender: string | undefined
}

/** A relayed row is always from outside; a work report or held row only when `relayed` is true. */
export function fromOutside(item: TranscriptItem): FromOutside | null {
  switch (item.kind) {
    case 'relayed':
      return { sender: item.relayedFromProfile }
    case 'workReport':
      return item.relayed === true ? { sender: item.relayedFromProfile } : null
    case 'queued':
      return item.relayed === true ? { sender: item.relayedFromProfile } : null
    default: {
      // Catches a future 'another-conversation' kind, unnamed.
      return whoseWordsOf(item.kind) === 'another-conversation' ? { sender: undefined } : null
    }
  }
}

/** fromOutside decides whether a carded row is also shifted. */
export function inACard(item: TranscriptItem): boolean {
  if (fromOutside(item) !== null) return true
  if (item.kind === 'workReport') return true
  if (item.kind === 'tool') return drawsAsACard(item)
  return item.kind === 'queued' && item.report !== undefined
}

export const TO_WORD = 'to'

/** A card's recipient when the surface gives no agent name; never a provider name. */
export const THIS_CONVERSATION = 'this conversation'

/** Capitalized, for the start of a heading. */
export const THIS_CONVERSATION_FIRST = 'This conversation'
