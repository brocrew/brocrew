/**
 * Ledger events for messages: queued, unqueued (how a held message ended), sent to another
 * conversation, and a reply that did not land.
 */
import type { TheQuestionItAsks } from './ask-delivery-contracts'
import type { HandedPath } from './attachment-contracts'
import type { TurnAuthorship } from './human-answer-contracts'
import type { AgentMessageKind } from './task-contracts'

/** Where a person's Queue press stands: when it was pressed, and its number among the host's. */
export interface PressStamp {
  readonly at: number
  readonly n: number
}

/**
 * What a held message's opening and ending rows both record: its words and whose words they are.
 * The ending repeats them so a transcript page holding it without the opening can rebuild the row
 * and offer an unsent message back, attachments included. The author keys are named one by one,
 * so a later turn-only fact does not silently become a ledger key.
 */
interface HeldMessageFields extends Pick<
  TurnAuthorship,
  | 'movedFrom'
  | 'work'
  | 'relayedFrom'
  | 'relayedFromProfile'
  | 'appNotice'
  | 'answeredQuestion'
  | 'attribution'
  | 'says'
> {
  /**
   * The held message's id: what a cancel takes and the ending repeats. Optional only for rows
   * queued before messages had ids (mailboxOf skips those); never pair an unnamed ending with an
   * unnamed beginning.
   */
  messageId?: string
  /**
   * For a held brief, the words actually sent are the piece's newest brief at send time; the
   * user_turn records what went.
   */
  text: string
  /** Absent rather than empty when nothing is attached, as on UserTurnEvent. */
  attachments?: HandedPath[]
}

/**
 * A message held while a turn runs. It is not a user_turn, so it opens no turn row until it is
 * sent. It is written when held so a restart cannot lose it, and a message_unqueued always
 * records how it ended. The author keys are on the held row too, not only the turn it becomes, so
 * a held app-authored report or agent message is not drawn as the person's own while it waits; a
 * held plan go-ahead has no other subject, so attribution alone marks it as the app's words.
 */
export interface QueuedMessageEvent extends HeldMessageFields {
  type: 'message_queued'
  /** Absent on old rows, which mailboxOf reads as `work`; always written now. */
  kind?: MailboxKind
  /**
   * The piece a held brief delivers, kept so a held message rebuilt after a restart still names it.
   */
  piece?: string
  /** The held brief's label; present only beside piece. */
  label?: string
  /**
   * UserTurnEvent.drives on the held row: while these words wait, work they drive is held for them.
   */
  drives?: string
  /**
   * The piece an agent's held note or follow-up names (unlike drives). Only used for the sender
   * line of a message rebuilt after a restart; not carried onto the user_turn.
   */
  about?: string
  /** The ledger holding the failure notice's receipt. */
  providerFailureHolder?: string
  retryAfterUsageRefusal?: { readonly account: string | null; readonly at: number }
  /**
   * The question a held question notice asks, so after a restart a notice whose question stopped
   * waiting is taken back unsent.
   */
  asks?: TheQuestionItAsks
  /** The question an unanswered notice is about, used to retract the notice on settlement. */
  unansweredQuestion?: TheQuestionItAsks
  /** The explicit Message action that recorded these words. */
  messageAct?: string
  /** A person's Queue press: where it stands in the held order ({@link heldOrder}). */
  pressed?: PressStamp
  /**
   * The held words are a new brief of piece (update_work), not the original; present only beside
   * piece.
   */
  rebrief?: true
  /**
   * Held for a conversation that was not running, to go at its next start. The launch sweep
   * (settleStrandedMessages) leaves it waiting until a life begins after it.
   */
  forItsNextStart?: true
  /** True while a live Send owns delivery. False returns the same message to the queue. */
  sendInProgress?: boolean
  /** The number they were on their way to a server with when the link was lost: they may have arrived. */
  sentAs?: string
}

/**
 * How a held message ended; written exactly once per held message.
 *
 * - handover: a provider handoff may have happened; delivery is unconfirmed.
 * - sent: a user_turn follows and opens the turn.
 * - cancelled: a person, or the agent that gave the work, took it back.
 * - retracted: the app took back its own notice; detail says why.
 * - abandoned: the conversation ended or it could not be sent. It may have reached the provider if
 *   the ending landed mid-handover.
 */
export interface UnqueuedMessageEvent extends HeldMessageFields {
  type: 'message_unqueued'
  reason: 'sent' | 'cancelled' | 'retracted' | 'abandoned' | 'handover'
  /**
   * A specific reason when the generic one would mislead: an attached file deleted before sending,
   * or an ending that landed mid-handover (the app cannot know if the provider got it). Always
   * present on retracted.
   */
  detail?: string
}

/**
 * A reply or held answer/message that never reached the giver, written in the replier's own ledger
 * (the giver may not be running) so the loss is visible. The piece stays answered. Also written
 * later when held words end unsent, so it need not directly follow the WorkRepliedEvent.
 */
export interface ReplyUndeliveredEvent {
  type: 'reply_undelivered'
  /** The piece that was answered (WorkRepliedEvent.piece). */
  piece?: string
  /**
   * The question this conversation answered, when the lost words were that answer rather than a
   * piece's reply: held behind the asker's running turn, then settled unsent by the next launch.
   */
  question?: string
  /** The held message's id, when the lost words were a message this conversation sent. */
  message?: string
  /** The giver conversation's id, not its name, since it may have ended. */
  parent: string
  /**
   * The REPLY_DELIVERIES word the replier was given, or AN_ANSWER_HELD_THEN_LOST. A plain string
   * because this module cannot import main's vocabulary (the renderer checks it with
   * isUndeliveredReason).
   */
  because: string
  /**
   * Why it did not land, in the app's own words, never the raw error; absent on
   * AN_ANSWER_HELD_THEN_LOST rows.
   */
  detail?: string
}

/**
 * The sender's own record of a message it sent to another conversation; the recipient's ledger
 * holds the full words. onBehalfOfAPerson comes from the sending slot's ownerIsAPerson, never from
 * a tool argument, and says a person is there, not that the words are theirs.
 */
export interface MessageSentEvent {
  type: 'message_sent'
  /** The conversation the words went to. */
  to: string
  /** The identity behind {@link to}, or null when that conversation has no identity. */
  toProfile: string | null
  /** Matches the identity echoed by this sending call's tool_result. */
  messageAct?: string
  /** The validated address used by the sending tool, unchanged. */
  addressedAs?: string
  /** The receiver's conversation name when this delivery was admitted. */
  toLabel?: string
  /**
   * Set by message_agent from the work the message names: `follow-up` for work given to the
   * receiver, otherwise `note`. The sender does not choose it.
   */
  kind: AgentMessageKind
  delivery: 'sent' | 'queued'
  /** The held message's id — present on the `queued` branch only, and the handle a cancel names. */
  messageId?: string
  /** The piece the message named, if any. */
  piece?: string
  /** That piece's label, so the sender's card need not walk the tree; only beside piece. */
  label?: string
  /** Derived from the sending slot, never stated by a caller; see the interface note. */
  onBehalfOfAPerson: boolean
  /**
   * The sent words, cut (never refused) at PREVIEW_CHARS UTF-16 units; clipped marks a cut. Absent
   * on old rows.
   */
  text?: string
  /** True exactly when text is cut; the whole is in the recipient's conversation. */
  clipped?: true
}

/** App notices share the queue, but people cannot cancel them; only notices may be retracted. */
export const MAILBOX_KINDS = ['work', 'question', 'notice'] as const

export type MailboxKind = (typeof MAILBOX_KINDS)[number]
