import type { PickOnItsWay } from '../../shared/agent-state-contracts'
import { heldOrder, type PressStamp } from '../../shared/mailbox'
import type { HandedPath } from '../../shared/attachment-contracts'
import type {
  MailboxKind,
  QueuedMessageEvent,
  TheQuestionItAsks,
} from '../../shared/conversation-events'
import type { TurnAuthorship } from '../../shared/human-answer-contracts'
import { randomUUID } from 'node:crypto'
import type { AStopAskedFor, TurnOrigin } from './turn-origin'
import type { QueuedMessageDisclosure } from '../../shared/runtime-ipc'

export const newQueuedMessageId = (): string => `msg_${randomUUID()}`

export interface QueuedMessage {
  /** The current handoff is waiting to send these words. Cancel returns false once they leave. */
  cancelBeforeSend?: () => boolean
  /** Present on queued words that share a receipt with a Send held for plugin refresh. */
  sendInProgress?: boolean
  /**
   * The number these words were on their way to a server with when the link to it was lost. They go
   * nowhere until that server has said whether it took them.
   */
  sentAs?: string
  /** Its durable queue ending was written before this move's provider handoff. */
  moveHandoverStarted?: true
  /** Held again after a usage-limit refusal that gave no reset time. */
  retryAfterUsageRefusal?: { readonly account: string | null; readonly at: number }
  readonly id: string
  readonly kind: MailboxKind
  /** A held give goes out with its piece's newest brief, read at the handover, not these words. */
  readonly text: string
  /** Epoch ms it was held; shown as "waiting since". */
  readonly since: number
  /**
   * Held beside the text so a message queued behind a turn keeps its attachments;
   * re-checked at the flush.
   */
  readonly attachments: readonly HandedPath[]
  /**
   * The flush builds the user_turn from this record, so the authorship worked out at the
   * door travels with it. `{}` for a person's own words; required so every producer sets it.
   */
  readonly authorship: TurnAuthorship
  /**
   * The piece a brief or new brief delivers (UserTurnEvent.piece). Kept here because the
   * flush composes the sender line, and on the message_queued row so a restart keeps it.
   */
  readonly piece?: string
  readonly label?: string
  /**
   * Set when these words are a new brief of {@link piece} from update_work, so the sender
   * line says so.
   */
  readonly rebrief?: true
  /**
   * UserTurnEvent.drives: the piece of this conversation's these words drive, when they
   * name one. Kept for the flush, like piece.
   */
  readonly drives?: string
  /**
   * The piece these words name, which {@link drives} is not when it hangs under one of this
   * conversation's pieces. Notices about a piece also keep it here, for the check that they
   * still go before delivery.
   */
  readonly about?: string
  readonly providerFailureHolder?: string
  /**
   * The question a question's notice asks; a notice whose question has stopped waiting is
   * retracted, not sent.
   */
  readonly asks?: TheQuestionItAsks
  readonly unansweredQuestion?: TheQuestionItAsks
  readonly messageAct?: string
  /** A person's Queue press: where it stands in the held order. */
  readonly pressed?: PressStamp
  /**
   * Who these words came from, for the sender line the flush composes. Not authorship's
   * relayedFrom, which also marks words the app composed about another conversation.
   */
  readonly origin?: TurnOrigin
  /**
   * Set when somebody asked the running turn to stop so this message is read now; it goes
   * out saying who asked.
   */
  interrupting?: AStopAskedFor
  /**
   * Set on a person's Stop and send words that could not join what waits: they are the replacement,
   * and go first, in a turn of their own. Set after the message is held, for this life only.
   */
  alone?: true
}

/**
 * Shared by both disclosure paths. Fresh objects and array, because the flush mutates the
 * mailbox in place.
 */
export const queuedDisclosure = (
  mailbox: readonly QueuedMessage[] | null | undefined,
  waitsForAPick: PickOnItsWay | null = null,
): readonly QueuedMessageDisclosure[] =>
  (mailbox ?? []).map((queued) => ({
    ...(waitsForAPick === null ? {} : { waitsForAPick }),
    id: queued.id,
    kind: queued.kind,
    text: queued.text,
    since: queued.since,
    ...(queued.authorship.attribution === undefined
      ? {}
      : { attribution: queued.authorship.attribution }),
  }))

export function rowOfHeldMessage(held: QueuedMessage): QueuedMessageEvent {
  return {
    type: 'message_queued',
    messageId: held.id,
    ...(held.sendInProgress === undefined ? {} : { sendInProgress: held.sendInProgress }),
    ...(held.sentAs === undefined ? {} : { sentAs: held.sentAs }),
    kind: held.kind,
    text: held.text,
    ...(held.attachments.length === 0 ? {} : { attachments: [...held.attachments] }),
    ...held.authorship,
    ...(held.piece === undefined ? {} : { piece: held.piece }),
    ...(held.label === undefined ? {} : { label: held.label }),
    ...(held.rebrief === undefined ? {} : { rebrief: held.rebrief }),
    ...(held.drives === undefined ? {} : { drives: held.drives }),
    ...(held.about === undefined ? {} : { about: held.about }),
    ...(held.asks === undefined ? {} : { asks: held.asks }),
    ...(held.unansweredQuestion === undefined
      ? {}
      : { unansweredQuestion: held.unansweredQuestion }),
    ...(held.providerFailureHolder === undefined
      ? {}
      : { providerFailureHolder: held.providerFailureHolder }),
    ...(held.messageAct === undefined ? {} : { messageAct: held.messageAct }),
    ...(held.pressed === undefined ? {} : { pressed: held.pressed }),
    ...(held.retryAfterUsageRefusal === undefined
      ? {}
      : { retryAfterUsageRefusal: held.retryAfterUsageRefusal }),
  }
}

/** Words held for a piece that has since ended are not sent. */
export const thePieceHeldWordsEndWith = (queued: QueuedMessage): string | undefined =>
  queued.piece ??
  (queued.authorship.appNotice === 'inputs-added-to-a-piece' ? queued.about : undefined)

/** The live mailbox uses the same stamped order as its durable fold, behind standalone inputs. */
export function insertHeldMessage(mailbox: QueuedMessage[], held: QueuedMessage): void {
  const after =
    held.pressed === undefined
      ? -1
      : mailbox.findIndex((one) => one.alone !== true && heldOrder(held, one) < 0)
  mailbox.splice(after < 0 ? mailbox.length : after, 0, held)
}
