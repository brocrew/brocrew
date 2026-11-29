import type {
  PieceAConversationGave,
  TaskOutcome,
  AgentMessageKind,
} from '../../../shared/task-contracts'
import type { ResourceRow } from '../../db/session-store'
import type { HostedSession } from './hosted-session'
import {
  type WhereAReplyWent,
  AStartAfterItsWordsWereKept,
  whyItWasNotDelivered,
  ITS_RECORD_WOULD_NOT_TAKE_IT,
  type WhereHeldWordsWait,
} from './deliveries'
import { REPLY_LANDED, replyText, workAnswered } from '../reply-rails'
import type { FactsAQueueCarries } from '../message-records'
import { THE_APP_ITSELF, type Caller } from '../conversation-caller'
import { WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS } from './whose-words'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { ReplyUndeliveredEvent, MailboxKind } from '../../../shared/conversation-events'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { QueueOutcome } from '../../../shared/runtime-ipc'
import type { SendRecipientState } from '../../../shared/tool-outcome'

/** What ReplyDelivery reaches in RuntimeHost, each read only when called. */
interface ReplyDeliveryHost {
  whatToCallTheConversation(conversation: string): string
  publishOurs(session: HostedSession, event: ReplyUndeliveredEvent): void
  queueMessage(
    sessionId: string,
    text: string,
    by: Caller,
    attachments?: readonly HandedPath[],
    kind?: MailboxKind,
    facts?: FactsAQueueCarries,
    says?: AgentMessageKind,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome>
  sendFailedAfterRecording(error: unknown): Extract<SendRecipientState, { kind: 'cannot-run' }>
  theOneInItsPlace(sessionId: string): string
  keptForItsNextStart(
    giver: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<{ readonly where: WhereHeldWordsWait; readonly queueId?: string }>
}

/** A reply handed to the conversation that gave the piece, and what became of its delivery. */
export class ReplyDelivery {
  constructor(private readonly host: ReplyDeliveryHost) {}

  /**
   * ⚑ **Put the reply into the conversation that gave the piece** (393).
   *
   * ## ⛔ It goes through `queueMessage`, and that is reuse rather than a shortcut
   *
   * ⚠️ **A brief arrives in an owner as a `user_turn`; a reply arrives in a giver the same way.** The
   * symmetry is the point — `queueMessage` already sends when the target is idle, holds when it is
   * busy, records both in the ledger, and renders in both providers' transcripts. ⛔ A second
   * delivery path would be a second set of answers to *"what happens when the target is busy"*.
   *
   * 🔴 **Called as {@link THE_APP_ITSELF}**, so a reply lands as words and never as a message an
   * agent sent: this is the runtime completing an edge the give already created.
   *
   * ## ⚑ D-017 · R14 — a giver that is not running is STARTED
   *
   * ⚑ `queueMessage` starts it ({@link deliverWhenItRuns}), once, in its line of arrivals — so the
   * reply never goes before what arrived first, and `sent` or `held` says what became of it.
   *
   * ## 🔴 D-030 — a delivery that fails KEEPS the reply
   *
   * ⛔ **Never dropped while its giver can still hear it**: the words are held for it as an answer is
   * held for its asker ({@link holdUntilItStarts}) — in its mailbox while it takes turns in this
   * life (`held`), else in its LEDGER for its next start, whatever starts it (`kept`, with the
   * failure's reason as `why`): a start that failed or was refused, or a quit in flight. ⚑ A launch
   * keeps them unless a crash cut the life that held them
   * ({@link SessionStore.settleStrandedMessages}). ⚑ No retry: a start that keeps failing is never
   * looped on.
   *
   * ## 🔴 A delivery that lands NOWHERE leaves a row (415, HO-021 §5)
   *
   * ⛔ **One of the answers below means the words reached no conversation** (`not-delivered`), and
   * it used to leave nothing behind but a `console.warn`. ⚑ **The PO named that the worst outcome
   * in the system** (*"the one failure mode with no signal"*), so the record is
   * {@link ReplyUndeliveredEvent}, written into the REPLIER's ledger. ⚑ **D-030 · what is left to
   * it**: words nothing holds for the giver — its record would not take them, or they could not be
   * composed.
   */
  async deliverReply(
    piece: PieceAConversationGave,
    input: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
    resources: readonly ResourceRow[],
    /**
     * ⛔ **The conversation that is replying** (415) — the one whose ledger carries
     * {@link ReplyUndeliveredEvent} when these words reach nobody. ⚠️ Passed rather than re-derived:
     * {@link replyToParent} has already resolved it from `by`.
     */
    replier: HostedSession,
    /**
     * ⚑ **D-022 · R2** — a new brief of the piece was still held for the replier: see
     * {@link replyText}.
     */
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    const attempt = await this.deliverReplyTo(piece, input, resources, aNewBriefWaited)
    // 🔴 **A delivery that landed nowhere is written down** (415, HO-021 §5). ⛔ **Decided by a
    // TABLE and not by a list of the bad ones** — see {@link REPLY_LANDED}.
    if (!REPLY_LANDED[attempt.delivered]) {
      this.host.publishOurs(replier, {
        type: 'reply_undelivered',
        piece: piece.piece,
        parent: piece.giver,
        because: attempt.delivered,
        // ⚑ **D-017 · R14** — the true reason, when there is one.
        ...(attempt.why === null ? {} : { detail: attempt.why }),
      })
    }
    return attempt
  }

  /**
   * ⚑ **The attempt itself** (415, split out of {@link deliverReply}) — every `return` here is one
   * of `REPLY_DELIVERIES`, and the caller above turns the ones that landed nowhere into a row.
   */
  private async deliverReplyTo(
    piece: PieceAConversationGave,
    input: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
    resources: readonly ResourceRow[],
    /** ⚑ **D-022 · R2** — see {@link replyText}. */
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    // ⚑ **D-030 · the words, once composed** — composed inside the `try`, so a read that fails is
    // reported as any failed delivery is, and kept for the catch, which holds them.
    let words: { readonly text: string; readonly facts: FactsAQueueCarries } | null = null
    let to = piece.giver
    try {
      words = {
        // ⚑ **D-016 · commit 7 · R3 — the holder by its name**: the piece names the conversation.
        text: replyText(
          piece,
          this.host.whatToCallTheConversation(piece.owner),
          input,
          resources,
          aNewBriefWaited,
        ),
        // 🔴 **The facts beside the words** (406, HO-019 §2) — see {@link workAnswered}.
        // 🔴 **439 · criterion 23 · and WHO answered, as a FIELD** — see
        // {@link UserTurnEvent.relayedFrom}: the giver's ledger holds the answerer as a fact, not
        // only inside a sentence. ⛔ It does not claim the words are the owner's — they are this
        // app's sentence about the owner's reply.
        // ⚑ **510 · the resource ids the sentence names, as a FIELD**, from this scope and never
        // off `piece`: the row here is the piece as the lookup found it, before this reply.
        facts: {
          report: workAnswered(
            piece,
            input,
            resources.map((one) => one.resource),
          ),
          carriedFor: piece.owner,
        },
      }
      const outcome = await this.host.queueMessage(
        piece.giver,
        words.text,
        THE_APP_ITSELF,
        [],
        'work',
        words.facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        (recipient) => {
          to = recipient
        },
      )
      return outcome.outcome === 'sent'
        ? { to, delivered: 'sent', why: null }
        : { to, delivered: 'held', why: null, queueId: outcome.messageId }
    } catch (thrown) {
      // ⚠️ **Everything else is reported and never rethrown.** The piece is already closed; letting
      // a delivery failure escape would turn a recorded reply into a tool error, and the agent
      // would be told its work was not landed when it was. ⚑ The why is in WORDS
      // ({@link whyItWasNotDelivered}); the raw message, with its ids, stays in this warn.
      const error = thrown instanceof AStartAfterItsWordsWereKept ? thrown.failed : thrown
      console.warn(
        `runtime host could not deliver the reply to ${piece.label}: ${errorMessage(error)}`,
      )
      const state = this.host.sendFailedAfterRecording(error)
      const why = whyItWasNotDelivered(error)
      // ⚑ Kept before the start that failed: its giver's next start reads it.
      if (thrown instanceof AStartAfterItsWordsWereKept)
        return { to: thrown.to, delivered: 'kept', why, state }
      if (words === null) return { to, delivered: 'not-delivered', why, state }
      // ⛔ **D-030 · never dropped while its giver can still hear it** — held for the conversation
      // that stands in its place now (D-017 · R10): in its mailbox while it takes turns, else for its
      // next start, whatever starts it. ⚑ No retry: a start that keeps failing is never looped on.
      to = this.host.theOneInItsPlace(piece.giver)
      const kept = await this.host.keptForItsNextStart(to, words.text, words.facts)
      if (kept.where === 'its-mailbox')
        return {
          to,
          delivered: 'held',
          why: null,
          ...(kept.queueId === undefined ? {} : { queueId: kept.queueId }),
        }
      if (kept.where === 'its-ledger') return { to, delivered: 'kept', why, state }
      return { to, delivered: 'not-delivered', why: ITS_RECORD_WOULD_NOT_TAKE_IT, state }
    }
  }
}
