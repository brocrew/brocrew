import type { CapabilityStatus } from '../../../shared/runtime-ipc'

/**
 * Whether "Compact now…" is offered, and the sentence under it.
 * While busy it queues behind the turn rather than interrupting.
 */

/** The ellipsis says a confirm follows. */
export const COMPACT_NOW = 'Compact now…'

export const COMPACT_HEADING = 'Compact this conversation now?'

/** For a busy conversation: the press queues behind the turn. */
export const COMPACT_HEADING_AFTER_THE_TURN = 'Compact this conversation when this turn ends?'

/** For a conversation nothing runs: it compacts on the next run. */
const COMPACT_HEADING_WHEN_IT_RUNS = 'Compact this conversation when it next runs?'

/**
 * The facts a conversation listed elsewhere gives, for a card that has no composer: what the host
 * says of it and whether anything runs it. The host decides the rest when the press arrives.
 */
export function compactionFactsOfAListedConversation(input: {
  readonly is: string | undefined
  readonly running: boolean
  readonly who: string
}): CompactionFacts {
  return {
    state:
      input.is === 'needs-you'
        ? 'frozen'
        : input.is === 'disconnected'
          ? 'away'
          : !input.running
            ? 'stopped'
            : input.is === 'active'
              ? 'busy'
              : 'idle',
    closing: false,
    signInSuperseded: false,
    hasQueued: false,
    compactionIsWaiting: false,
    who: input.who,
  }
}

export function compactHeading(intent: 'now' | 'queue'): string {
  return intent === 'queue' ? COMPACT_HEADING_AFTER_THE_TURN : COMPACT_HEADING
}

export function offerHeading(offer: CompactionOffer): string {
  return offer.offered ? (offer.heading ?? compactHeading(offer.intent)) : ''
}

export const COMPACT_LINE = "Summarizes earlier turns; original detail is lost. Can't undo."

export const COMPACT_IT = 'Compact it'
export const KEEP_EVERYTHING = 'Keep everything'

export const THE_COMPACT_COMMAND = '/compact'

export interface CompactionFacts {
  /**
   * `ComposerState`'s four words, or for a listed conversation `stopped` where nothing runs it and
   * `away` where its server can't be reached.
   */
  readonly state: 'idle' | 'busy' | 'starting' | 'frozen' | 'stopped' | 'away'
  readonly closing: boolean
  /** No message goes out on a superseded sign-in. */
  readonly signInSuperseded: boolean
  /** A message is already held behind the running turn. */
  readonly hasQueued: boolean
  /** A held message is the person's own /compact. */
  readonly compactionIsWaiting: boolean
  /** The agent's name, for the sentence. */
  readonly who: string
}

export const NOT_OFFERED = 'Not offered.'
export const NOT_NOW = 'Not now.'

export type CompactionOffer =
  | {
      readonly offered: true
      /** queue from busy; now otherwise. */
      readonly intent: 'now' | 'queue'
      readonly why: string
      /** The confirm's heading where the intent's own does not say it. */
      readonly heading?: string
    }
  | {
      readonly offered: false
      /** {@link NOT_OFFERED} for a capability, {@link NOT_NOW} for this conversation's state. */
      readonly lead: string
      readonly why: string
    }

export const NOT_DECLARED = 'Compaction availability unknown.'

/**
 * The capability is checked before the conversation's facts. facts is null where the
 * surface has no conversation to send to.
 */
export function compactionOffer(
  capability: CapabilityStatus | null,
  facts: CompactionFacts | null,
): CompactionOffer {
  if (capability === null) return { offered: false, lead: NOT_OFFERED, why: NOT_DECLARED }
  if (capability.state !== 'available') {
    return {
      offered: false,
      lead: NOT_OFFERED,
      why:
        capability.state === 'absent'
          ? `${capability.reason} Checked against: ${capability.checkedAgainst}`
          : capability.reason,
    }
  }
  const road = capability.note ?? 'The provider can be asked.'
  const notNow = (why: string): CompactionOffer => ({ offered: false, lead: NOT_NOW, why })
  if (facts === null) return notNow(`${road} This view has no conversation to send it to.`)
  if (facts.closing) return notNow('Applying the change.')
  // Not SIGN_IN_SUPERSEDED_BLOCK: its "above" is wrong beside the bar.
  if (facts.signInSuperseded) {
    return notNow('Reopen on the current sign-in first.')
  }
  if (facts.state === 'starting') return notNow('This conversation is still opening.')
  if (facts.state === 'frozen') {
    return notNow('Answer the request first.')
  }
  if (facts.state === 'away') return notNow('Its server is disconnected.')
  // A compaction queues behind other held messages; only a second /compact is withheld.
  if (facts.state === 'busy' && facts.hasQueued && facts.compactionIsWaiting) {
    return notNow(`Compaction is queued until ${facts.who} finishes.`)
  }
  if (facts.state === 'stopped') {
    return {
      offered: true,
      intent: 'now',
      why: `${road} If requested, it compacts when ${facts.who} next runs.`,
      heading: COMPACT_HEADING_WHEN_IT_RUNS,
    }
  }
  if (facts.state === 'busy') {
    return {
      offered: true,
      intent: 'queue',
      why: `${road} ${facts.who} is working, so it goes when this turn ends.`,
    }
  }
  return { offered: true, intent: 'now', why: road }
}
