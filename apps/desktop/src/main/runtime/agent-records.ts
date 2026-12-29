import type { Provider } from '@brobot2/shared'
import type { ProviderUsageReading, UsageWindowSeen } from '../../shared/runtime-ipc'
import type { WorkThatNamesIt } from '../../shared/piece-called'
import type { PieceHeld } from '../db/session-store'

export interface ProfileReport {
  /** Named like give_work's `profile` argument, so a caller can pass it straight on. */
  readonly profile: string
  readonly displayName: string | null
  /** Null when none is saved and its conversations name none, or more than one. */
  readonly provider: Provider | null
  /** Present only for a service, whose one conversation its callers share. */
  readonly isAService?: true
}

export const PROFILES_PER_PAGE = 50

export interface ProfileReading {
  readonly profiles: readonly ProfileReport[]
  readonly count: number
  readonly next?: string
  /** Lets a caller choosing whom to give work to keep to a usage cap a person set. */
  readonly usage: Readonly<Record<Provider, readonly ProviderUsageReading[]>>
  readonly windowsSeen: Readonly<Record<Provider, readonly UsageWindowSeen[]>>
  /** When it was read, epoch ms. */
  readonly readAt: number
}

export type RulesOnARecord =
  { readonly is: 'they-begin'; readonly line: string } | { readonly is: 'none' }

/** `a-person` when no conversation started it; `you` when the reader did. */
export type WhoStartedIt =
  | { readonly is: 'a-person' }
  | { readonly is: 'you' }
  | { readonly is: 'an-agent'; readonly conversation: string; readonly called: string }

/** No running state here: get_agent_status reports that. */
export interface ConversationOnARecord {
  readonly conversation: string
  readonly named: WorkThatNamesIt | null
  readonly startedBy: WhoStartedIt
  readonly startedAt: number
  readonly lastChangedAt: number
  /**
   * The end of its chain of replacements, or null when it was not replaced or the chain has no end.
   */
  readonly inItsPlace: {
    readonly conversation: string
    readonly named: WorkThatNamesIt | null
  } | null
  /** Epoch ms; present only when archived. */
  readonly archivedAt?: number
}

/** `a-person` when no conversation gave it; an agent giver is named under this piece. */
type WhoGaveIt =
  | { readonly is: 'a-person' }
  | { readonly is: 'you' }
  | { readonly is: 'an-agent'; readonly conversation: string; readonly called: string }

export interface PieceOnARecord {
  readonly held: PieceHeld
  readonly givenBy: WhoGaveIt
}

/** What the person can take back or stop in a conversation, each with the id that does it. */
export interface WhatThePersonCanEnd {
  /** Their own messages that still wait to go out. */
  readonly waiting: readonly { readonly id: string; readonly text: string }[]
  /** Helpers and commands in the background, where their program can stop one. */
  readonly inTheBackground: readonly { readonly id: string; readonly text: string }[]
}
