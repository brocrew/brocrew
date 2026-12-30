import type { AskLedgerReference } from './ask-delivery-contracts'
import type { AppNotice } from './app-notice'
import type { HandedPath } from './attachment-contracts'
import type { MoveOrigin } from './move-contracts'
import { isAWorkReport, type AgentMessageKind, type WorkReport } from './work-report-contracts'

export interface HumanFinalContext {
  promptOrdinal: number
  prompt: string
}

export interface HumanTurnAnswer extends HumanFinalContext {
  final: { ordinal: number; text: string; at: number | null } | null
  /** Its turn ended normally and no answer to it is known, so none is on its way. */
  unanswered?: true
}

export interface HumanAnswers {
  latest: HumanTurnAnswer | null
  /** The newest one that has its final answer; `latest` may still wait for its own. */
  lastFinal?: HumanTurnAnswer | null
  /** The ledger assigns late content to its last turn until another turn opens. */
  active: HumanFinalContext | null
}

export type PromptUpdateBaseline = Readonly<
  Partial<
    Record<
      | 'rules'
      /** The whole-notes version a conversation was told before notes were told one by one. */
      | 'notes'
      /** Present once a conversation is told its notes one by one. */
      | 'note:'
      | `note:${string}`
      | 'plugins'
      | 'starter'
      | 'peers'
      | 'methods-availability'
      | 'methods-left-out'
      | 'memory-nudge'
      | `method:${string}`
      | `skill:${string}`
      | `memory:${string}`,
      string | { readonly revision: string; readonly path: string }
    >
  >
>

/**
 * A turn this app sent, kept in the same ordered stream as provider events because
 * providers do not report our input back. Deliberately not a `RuntimeEvent`.
 */
export interface UserTurnEvent {
  /**
   * The profile facts the agent knows since this accepted input. Absent when none changed with it:
   * an earlier turn since the last compaction or reset, or the start, says them.
   */
  promptUpdates?: PromptUpdateBaseline
  originalOpening?: AskLedgerReference
  askHandoffAttempt?: AskLedgerReference
  /** Positive observation at the window-caller boundary. Missing on legacy/imported rows. */
  humanInitiated?: boolean
  /** Beside `humanInitiated`: the person's assistant passed these words on. They stay the person's. */
  viaAssistant?: true
  /** Beside `viaAssistant`: the assistant that passed them on. It hears of the answer. */
  passedOnBy?: string
  /** The original person message forwarded by a Move press. */
  movedFrom?: MoveOrigin
  type: 'user_turn'
  text: string
  /**
   * Attached paths, kept apart from `text` so the transcript can tell what BroBot added
   * from the sender's words. `messageWithHandedPaths` composes the one string the provider
   * receives. Absent when nothing was attached.
   */
  attachments?: HandedPath[]
  /**
   * Who wrote the words when it was not a person typing in a window: `provider_transcript`
   * marks turns imported from provider-home JSONL (unverifiable); `app_authored` marks
   * words BroBot composed or carried, set by `whoseWordsTheseAre` (whose-words.ts), where
   * any caller that is not a window defaults to it. Still a user turn because the provider
   * receives it and the turn row and fold key off this event.
   */
  attribution?: 'provider_transcript' | 'app_authored'
  /**
   * The work subject of an app-authored turn (e.g. a child's reply, a stall notice); the
   * transcript picks the entry from it. Absent on the plan go-ahead.
   */
  work?: WorkReport
  /**
   * Session handle of the conversation whose words BroBot carried: the `message_agent`
   * caller, or the `carriedFor` conversation (a routed question or a reply). Always written
   * with `relayedFromProfile` when the identity resolves; the renderer names the relayer
   * from `relayedFromProfile`.
   */
  relayedFrom?: string
  /**
   * The relayer's identity slug, resolved at the host via `identityOf`, never a display
   * name. Absent when the relayer has no identity or on older rows; the renderer then shows
   * `AN_UNNAMED_RELAYER`. Only written alongside `relayedFrom`.
   */
  relayedFromProfile?: string
  /**
   * The piece a `give_work` brief or `update_work` new brief delivers. Recorded because the
   * label is not in `text` and must not be parsed from it. Ledger order differs by branch
   * (idle: this turn before `work_given`; held: `work_given` before this turn at flush), so
   * join in both directions. Dropped on replay if it is not an id this app could mint
   * (stored-event-codec.ts).
   */
  piece?: string
  /**
   * The piece's label, so a page starting at this turn can name the piece without the
   * `work_given` row. Only beside `piece`; replay drops a malformed label.
   */
  label?: string
  /**
   * The piece of this conversation these words drive when they name one (`derivePieces`).
   * Absent when they name none, in which case they drive every open piece, and absent
   * beside `piece`. Dropped on replay if not a stored id.
   */
  drives?: string
  /**
   * The kind `message_agent` recorded for an agent's message (its `MessageSentEvent.kind`),
   * worked out from the work it names; written only for an agent caller. Older rows may hold
   * retired kinds, so readers check `isAgentMessageKind`.
   */
  says?: AgentMessageKind
  /**
   * The subject of an app-authored turn reporting something the app observed; only
   * alongside `attribution`. Absent on the plan go-ahead, so older app-authored rows still
   * read as go-aheads.
   */
  appNotice?: AppNotice
  /** The answer this delivery carries, without the surrounding question notice. */
  answeredQuestion?: AnsweredQuestion
  /** Kept on what the person's assistant gets: the stretches of `text` another agent wrote. */
  agentsWords?: readonly AgentsStretch[]
  /**
   * The messages one turn delivered together, oldest first, written only with two or more.
   * Then the top level carries only the joined text, so read through `theMessagesOf`,
   * never the top-level authorship.
   */
  parts?: readonly UserTurnPart[]
  /**
   * This turn's opening words asked to stop the previous turn; pieces that stop cut are
   * driven by this turn (`derivePieces`). Turn-level only, never on a part.
   */
  askedForTheStop?: true
  /**
   * Started with no new words after a sign-in repair, so the agent answers the message its
   * thread already holds; `text` is empty. Turn-level only.
   */
  carriesOn?: true
  /**
   * The host carried the retained give on after an account change, rather than a repaired copy.
   * Present only with carriesOn; the window displays this fact without inferring it from a provider.
   * Of the turn, never of a message part.
   */
  carriedOnAfterAccountChange?: true
  /**
   * The full text handed to the provider: `text` plus the framing lines BroBot adds and,
   * on Codex, the lead. Absent when nothing was handed over (e.g. /compact on Codex); the
   * transcript draws `text`, not this.
   */
  sent?: string
  /**
   * On Codex, the conversation's own text sent in front of `sent`: whole or only the
   * changed sections, and how many of `sent`'s characters it takes.
   */
  lead?: LeadInFront
}

export interface LeadInFront {
  readonly is: 'whole' | 'what-changed'
  /** How many of the message's `sent` characters it is, the blank line after it not counted. */
  readonly chars: number
}

/**
 * The keys that say whose words a turn is, as one value: `whoseWordsTheseAre` produces it
 * and the mailbox and held rows carry it whole, so a held row and its turn agree.
 * `relayedFromProfile` never appears without `relayedFrom`.
 */
export type TurnAuthorship = Pick<
  UserTurnEvent,
  | 'humanInitiated'
  | 'viaAssistant'
  | 'passedOnBy'
  | 'attribution'
  | 'work'
  | 'relayedFrom'
  | 'relayedFromProfile'
  | 'appNotice'
  | 'says'
  | 'answeredQuestion'
  | 'agentsWords'
  | 'movedFrom'
>

/** Where in a text the words begin, and where they end. */
export type AgentsStretch = readonly [from: number, to: number]

export interface AnsweredQuestion {
  readonly requestId: string
  /** The answering conversation, or null when a person answered. */
  readonly answeredBy: string | null
  /** Answer-only text, bounded to the message family's preview limit. */
  readonly answer: string
  readonly cannotAnswer?: true
  readonly clipped?: true
}

/**
 * One message of a multi-message turn (see `UserTurnEvent.parts`); turn-level fields such
 * as `sent` and `lead` belong to the whole turn.
 */
export type UserTurnPart = Omit<
  UserTurnEvent,
  | 'type'
  | 'parts'
  | 'askedForTheStop'
  | 'carriesOn'
  | 'carriedOnAfterAccountChange'
  | 'sent'
  | 'lead'
  | 'promptUpdates'
  | 'askHandoffAttempt'
>

/**
 * `ReplyUndeliveredEvent.because` for an answer that was held for a busy giver and then
 * lost rather than refused. Not a `REPLY_DELIVERIES` member because the replying agent
 * was truthfully told held or kept at the time.
 */
export const AN_ANSWER_HELD_THEN_LOST = 'held-then-lost'

/**
 * The answer a held message carries: an 'answered' work report whose owner matches
 * `relayedFrom`, otherwise null (also for a non-report value). Shared by the host and the
 * stored-row repair so both ask the same question.
 */
export function theAnswerItCarries(authorship: {
  readonly work?: WorkReport
  readonly relayedFrom?: string
}): (WorkReport & { readonly owner: string }) | null {
  const { work } = authorship
  if (!isAWorkReport(work)) return null
  const replier: unknown = work.owner
  return work.state === 'answered' &&
    typeof replier === 'string' &&
    authorship.relayedFrom === replier
    ? { ...work, owner: replier }
    : null
}
