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
import type { LedgerWrites } from './ledger-writes'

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
  holdUntilItStarts: LedgerWrites['holdUntilItStarts']
}

/** A reply handed to the conversation that gave the piece, and what became of its delivery. */
export class ReplyDelivery {
  constructor(private readonly host: ReplyDeliveryHost) {}

  async deliverReply(
    piece: PieceAConversationGave,
    input: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
    resources: readonly ResourceRow[],
    replier: HostedSession,
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    const attempt = await this.deliverReplyTo(piece, input, resources, aNewBriefWaited)
    if (!REPLY_LANDED[attempt.delivered]) {
      this.host.publishOurs(replier, {
        type: 'reply_undelivered',
        piece: piece.piece,
        parent: piece.giver,
        because: attempt.delivered,
        ...(attempt.why === null ? {} : { detail: attempt.why }),
      })
    }
    return attempt
  }

  private async deliverReplyTo(
    piece: PieceAConversationGave,
    input: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
    resources: readonly ResourceRow[],
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    let words: { readonly text: string; readonly facts: FactsAQueueCarries } | null = null
    let to = piece.giver
    try {
      words = {
        text: replyText(
          piece,
          this.host.whatToCallTheConversation(piece.owner),
          input,
          resources,
          aNewBriefWaited,
        ),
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
      const error = thrown instanceof AStartAfterItsWordsWereKept ? thrown.failed : thrown
      console.warn(
        `runtime host could not deliver the reply to ${piece.label}: ${errorMessage(error)}`,
      )
      const state = this.host.sendFailedAfterRecording(error)
      const why = whyItWasNotDelivered(error)
      if (thrown instanceof AStartAfterItsWordsWereKept)
        return { to: thrown.to, delivered: 'kept', why, state }
      if (words === null) return { to, delivered: 'not-delivered', why, state }
      to = this.host.theOneInItsPlace(piece.giver)
      const kept = await this.keptForItsNextStart(to, words.text, words.facts)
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

  private keptForItsNextStart(
    giver: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<{ readonly where: WhereHeldWordsWait; readonly queueId?: string }> {
    return new Promise((resolve) => {
      try {
        this.host.holdUntilItStarts(giver, text, facts, 'work', (where, queueId) =>
          resolve({ where, ...(queueId === undefined ? {} : { queueId }) }),
        )
      } catch (error) {
        console.warn(`runtime host could not hold the reply for ${giver}: ${errorMessage(error)}`)
        resolve({ where: 'nowhere' })
      }
    })
  }
}
