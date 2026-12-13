import { errorMessage } from '@brobot2/runtime/wire-values'
import { pieceLine } from '../../../shared/piece-called'
import type { QueueOutcome } from '../../../shared/runtime-ipc'
import type {
  AgentMessageKind,
  PieceAConversationGave,
  PieceRow,
} from '../../../shared/task-contracts'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { THE_APP_ITSELF, type Caller } from '../conversation-caller'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { NewBriefDelivery, Told } from '../message-records'
import { resourcesSaid, type WhatMadeItFalse } from '../reply-rails'
import type { DeliveryAndWindow } from './delivery-and-window'
import {
  AStartAfterItsWordsWereKept,
  deliveryOf,
  ItEndedBeforeItsNewBrief,
  ITS_RECORD_WOULD_NOT_TAKE_IT,
  ItsPlaceWasTaken,
  notTold,
} from './deliveries'
import type { HostedSession } from './hosted-session'
import type { QuestionDelivery } from './question-delivery'
import type { SendAndQueue } from './send-and-queue'
import type { SessionSlot } from './session-slot'

type PieceUpdateDeliveryDeps = Pick<RuntimeHostDeps, 'store'>

interface PieceUpdateDeliveryHost {
  deliverWhenItRuns: DeliveryAndWindow['deliverWhenItRuns']
  deliveryWaitMs(): number
  holdUntilItStarts: QuestionDelivery['holdUntilItStarts']
  itsGiveStillWaits(piece: PieceRow): boolean
  queueMessage: SendAndQueue['queueMessage']
  slots(): ReadonlyMap<string, SessionSlot>
  somethingIsOnItsWayTo(session: HostedSession): boolean
  takeBackWhatALaterFactMadeFalse(piece: PieceAConversationGave, fact: WhatMadeItFalse): void
  takesADeliveryNow(sessionId: string): boolean
  theOneInItsPlace(sessionId: string): string
  theWorkOnItsWayTo(session: HostedSession, giveUpAt: number): Promise<void>
  whatToCallTheConversation(conversation: string): string
}

/** Delivers a changed brief or added inputs to the piece's holder. */
export class PieceUpdateDelivery {
  constructor(
    private readonly readDeps: () => PieceUpdateDeliveryDeps,
    private readonly host: PieceUpdateDeliveryHost,
  ) {}

  private get deps(): PieceUpdateDeliveryDeps {
    return this.readDeps()
  }

  async tellItsOwnerOfItsInputs(
    piece: Pick<PieceRow, 'piece' | 'label' | 'owner'> & { readonly title: string | null },
    giver: string,
    inputs: readonly { readonly resource: string; readonly name: string }[],
  ): Promise<Told> {
    const text = `${this.host.whatToCallTheConversation(giver)} added files to ${pieceLine(piece.label, piece.title)}. ${resourcesSaid('Its new inputs', inputs)}`
    if (this.host.theOneInItsPlace(piece.owner) !== piece.owner) return deliveryOf(null)
    const facts = {
      appNotice: 'inputs-added-to-a-piece' as const,
      aboutPiece: { piece: piece.piece, label: piece.label },
    }
    try {
      return deliveryOf(
        await this.host.queueMessage(piece.owner, text, THE_APP_ITSELF, [], 'notice', facts),
      )
    } catch (error) {
      if (error instanceof AStartAfterItsWordsWereKept)
        return deliveryOf({ outcome: 'queued', messageId: error.messageId })
      console.warn(
        `runtime host could not tell ${piece.owner} of the new inputs of ${piece.label}: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  async tellItsOwnerItsNewBrief(
    piece: PieceAConversationGave,
    brief: string,
    by: Caller,
    withItsGive: boolean,
  ): Promise<Told<NewBriefDelivery>> {
    try {
      if (withItsGive) {
        const delivered = await this.toItsHolderAlone(piece, brief, by, null, (to) =>
          this.whereTheGiveItRidesStands(to, piece),
        )
        if (delivered === null) return deliveryOf(null)
        if (delivered.outcome === 'sent') {
          this.host.takeBackWhatALaterFactMadeFalse(piece, 'rebriefed')
          return { delivery: 'sent' }
        }
        return { delivery: 'with-its-give' }
      }
      if (this.host.theOneInItsPlace(piece.owner) !== piece.owner) return deliveryOf(null)
      if (this.itHasEnded(piece.owner, piece.piece)) return { delivery: 'after-it-ended' }
      // Held for the holder's next input, in its giver's words: nothing starts it to deliver it, and
      // the flush that carries it ends it unsent if the piece ends first.
      const held = await new Promise<Told<NewBriefDelivery>>((resolve) => {
        this.host.holdUntilItStarts(
          piece.owner,
          brief,
          {},
          'work',
          (where) =>
            resolve(
              where === 'nowhere'
                ? { delivery: 'not-delivered', whyNotTold: ITS_RECORD_WOULD_NOT_TAKE_IT }
                : { delivery: 'held' },
            ),
          undefined,
          { by, attachments: [], rebriefs: { piece: piece.piece, label: piece.label } },
        )
      })
      return held.delivery === 'held' && this.itHasEnded(piece.owner, piece.piece)
        ? { delivery: 'after-it-ended' }
        : held
    } catch (error) {
      if (error instanceof ItEndedBeforeItsNewBrief) return { delivery: 'after-it-ended' }
      console.warn(
        `runtime host could not hand ${piece.owner} the new brief of ${piece.label}: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  private itHasEnded(holder: string, piece: string): boolean {
    try {
      const row = this.deps.store.piecesOwnedBy(holder).find((one) => one.piece === piece)
      return row !== undefined && !TASK_IS_OPEN[row.state]
    } catch (error) {
      console.warn(
        `runtime host could not ask whether ${piece} of ${holder} has ended: ${errorMessage(error)}`,
      )
      return false
    }
  }

  private async whereTheGiveItRidesStands(holder: string, piece: PieceRow): Promise<QueueOutcome> {
    const session = this.host.slots().get(holder)?.session ?? null
    if (session !== null) {
      const giveUpAt = Date.now() + this.host.deliveryWaitMs()
      while (this.host.somethingIsOnItsWayTo(session) && Date.now() < giveUpAt) {
        await this.host.theWorkOnItsWayTo(session, giveUpAt)
      }
    }
    if (this.itHasEnded(holder, piece.piece)) throw new ItEndedBeforeItsNewBrief()
    const give = piece.messageId
    if (give !== null && this.host.itsGiveStillWaits(piece)) {
      return { outcome: 'queued', messageId: give }
    }
    const now = this.deps.store.piecesOwnedBy(holder).find((one) => one.piece === piece.piece)
    if (now?.stalledBecause === 'message_never_sent') {
      throw new Error(`the give of ${piece.label} ended without being sent`)
    }
    return { outcome: 'sent' }
  }

  private async toItsHolderAlone(
    piece: Pick<PieceRow, 'owner' | 'label'>,
    text: string,
    by: Caller,
    says: AgentMessageKind | null,
    atTheHolder: (
      holder: string,
      onAStop?: (to: string) => Promise<QueueOutcome>,
    ) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome | null> {
    const holder = piece.owner
    if (this.host.theOneInItsPlace(holder) !== holder) return null
    const deliver = (
      to: string,
      onAStop?: (to: string) => Promise<QueueOutcome>,
    ): Promise<QueueOutcome> =>
      to === holder
        ? atTheHolder(to, onAStop)
        : Promise.reject(new ItsPlaceWasTaken(to, holder, piece.label))
    const started = (address: string): Promise<QueueOutcome> =>
      this.host.deliverWhenItRuns(address, text, by, [], says, (to) => deliver(to))
    return this.host.takesADeliveryNow(holder) ? deliver(holder, started) : started(holder)
  }
}
