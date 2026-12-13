import type { RuntimeEventSink, Caller } from '../conversation-caller'
import { sessionSignInKey } from './sign-ins'
import {
  aRowADeliveryCanStart,
  type NewSessionRecord,
  type SessionStore,
} from '../../db/session-store'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MailboxKind, QueuedMessageEvent } from '../../../shared/conversation-events'
import type { TurnFacts, ThePieceWrittenDown } from '../message-records'
import type { AgentMessageKind } from '../../../shared/work-report-contracts'
import type { WorkGivenEvent, WorkSentEvent } from '../../../shared/task-events'
import {
  type QueueOutcome,
  TURN_ATTRIBUTION_KEYS,
  type ProviderHomesReprovision,
  type RuntimeEventMessage,
  type WordsKeptForItsStart,
} from '../../../shared/runtime-ipc'
import { recheckHandedPaths } from '../handed-path'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { ItStoppedUnderTheDelivery } from './deliveries'
import { TurnInProgress } from '@brobot2/runtime'
import { newQueuedMessageId, rowOfHeldMessage, type QueuedMessage } from '../queued-message'
import { heldOrder, type PressStamp } from '../../../shared/mailbox'
import { whoseWordsTheseAre, type WhatTheGateDecided, type WhatTheGateIsAsked } from './whose-words'
import type { HostedSession } from './hosted-session'
import type { ModelAndEffort } from '../../../shared/model-choice-contracts'
import type { ConversationTitledEvent } from '../../../shared/conversation-title'
import type { GivenFolder } from '../../../shared/work-folders'
import type { Provider } from '@brobot2/shared'
import type { TurnOrigin } from '../turn-origin'
import type { RequestState } from '../../../shared/question-contracts'
import type { SessionSlot } from './session-slot'
import type { BytesToKeep } from '../kept-files'
import type { HeldQueue } from './held-queue'
import type { SendNotices } from './send-notices'
import type { ServiceStarts } from './service-starts'

type QueuedDeliveriesDeps = {
  readonly store: Pick<
    SessionStore,
    | 'append'
    | 'create'
    | 'defaultConversationTitle'
    | 'nextOrdinal'
    | 'recordGive'
    | 'recordedOne'
    | 'titleConversation'
  >
}

/** What QueuedDeliveries reaches in RuntimeHost, each read only when called. */
interface QueuedDeliveriesHost {
  requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession
  sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession
  assertCanTakeTurn(
    session: HostedSession,
    verb: 'queue',
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided>
  originOf(by: Caller): TurnOrigin | null
  itJoinsWhatWaits(session: HostedSession, text: string, from: TurnOrigin | null): boolean
  itStoppedUnder(session: HostedSession): boolean
  aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean
  somethingIsOnItsWayTo(session: HostedSession): boolean
  theWorkOnItsWayTo(session: HostedSession, giveUpAt: number): Promise<void>
  howItsQuestionEnded(asker: string, requestId: string): Exclude<RequestState, 'open'> | null
  itTakesAMessageStraightIn: HeldQueue['itTakesAMessageStraightIn']
  itWaitsForItsLimit(session: HostedSession, aPersonsOwn: boolean): boolean
  theReceiverOf: ServiceStarts['theReceiverOf']
  workSetsOffTo(session: HostedSession): { arrived: () => void }
  sendAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    how: {
      readonly facts: TurnFacts
      readonly ifItLosesTheRace: 'pass-it-on'
      readonly says: AgentMessageKind | null
      readonly messageToHold: (
        authorship: QueuedMessage['authorship'],
        drives: string | null,
      ) => QueuedMessage
      readonly onAStop?: 'start-it-again'
    },
  ): Promise<WordsKeptForItsStart | void>
  noteTheSending: SendNotices['noteTheSending']
  assertAcceptsMessages(session: HostedSession, verb: 'queue'): void
  thePieceTheseWordsDrive(recipient: string, facts: TurnFacts): string | null
  forgetTheMoveHandoff(session: HostedSession, by: Caller): void
  closeMoveOffersForReply(session: HostedSession, by: Caller): void
  publishOurs(session: HostedSession, event: QueuedMessageEvent): void
  publishStateIfChanged(session: HostedSession): void
  copyHomeWhenIdle(provider: Provider, key: string): Promise<void>
  reopenForWhatWaits(session: HostedSession): void
  flushQueued(session: HostedSession): void
  takeLedgerOrdinal(session: HostedSession): number
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
  keepAgain(files: readonly BytesToKeep[]): void
  showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  rememberLedgerOrdinal(session: HostedSession, ordinal: number): void
  restoreArchiveForNewWork(owner: string): (() => void) | null
  theWorldMoved(what: 'work' | 'conversations'): void
  writeIntoItsLedger(sessionId: string, row: WorkSentEvent): void
  now(): number
  slots(): ReadonlyMap<string, SessionSlot>
  deliveryWaitMs(): number
  anEarlierPressIsUnsettled(conversation: string, pressed: PressStamp): boolean
  profileOf(): (conversation: string) => string | null
  homeCopies(): ReadonlyMap<
    Provider,
    ReadonlyMap<
      string,
      Pick<ProviderHomesReprovision['profiles'][number], 'state'> & {
        readonly newerOnly?: true
        readonly stillWanted?: () => boolean
      }
    >
  >
}

/** Queue handover and the ledger records it writes when it delivers work. */
export class QueuedDeliveries {
  constructor(
    private readonly readDeps: () => QueuedDeliveriesDeps,
    private readonly host: QueuedDeliveriesHost,
  ) {}

  private get deps(): QueuedDeliveriesDeps {
    return this.readDeps()
  }

  private get slots(): ReadonlyMap<string, SessionSlot> {
    return this.host.slots()
  }

  private get deliveryWaitMs(): number {
    return this.host.deliveryWaitMs()
  }

  private get profileOf(): (conversation: string) => string | null {
    return this.host.profileOf()
  }

  private get homeCopies(): ReadonlyMap<
    Provider,
    ReadonlyMap<
      string,
      Pick<ProviderHomesReprovision['profiles'][number], 'state'> & {
        readonly newerOnly?: true
        readonly stillWanted?: () => boolean
      }
    >
  > {
    return this.host.homeCopies()
  }

  aPersonsWindowMayTakeIt(sessionId: string, window: RuntimeEventSink): boolean {
    if (!window.aPersonIsBehindIt) return false
    const slot = this.slots.get(sessionId)
    if (slot === undefined || slot.ownerId !== null) return false
    if (!slot.aDeliveryStartedItWithNoWindow) return false
    if (slot.spawnedBy !== null || slot.commandedBy !== null) return false
    const row = this.deps.store.recordedOne(sessionId)
    return row !== null && aRowADeliveryCanStart(row)
  }

  async queueAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: TurnFacts,
    says: AgentMessageKind | null,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
    onAStop?: (to: string) => Promise<QueueOutcome>,
    /** A person's Queue press: where it stands in the held order, kept through a lost race. */
    pressed?: PressStamp,
  ): Promise<QueueOutcome> {
    // Messages share the reach check with sendAs. Give already resolved its recipient.
    const session =
      facts.giving === undefined
        ? this.host.requireToMessage(sessionId, by, facts.messageAct)
        : this.host.sessionFor(sessionId, () => {})
    let itsSignInMovedOn = false
    try {
      await this.host.assertCanTakeTurn(session, 'queue', {
        text,
        attached: attachments.length,
        from: this.host.originOf(by),
      })
    } catch (error) {
      if (onAStop !== undefined && this.host.itStoppedUnder(session)) return onAStop(sessionId)
      if (!this.host.aReopenCarriesIt(error, by, session)) throw error
      itsSignInMovedOn = true
    }
    const from = this.host.originOf(by)
    const handed = await recheckHandedPaths(attachments, session.cwd)
    if ('refusal' in handed) throw new Error(handed.refusal)
    const giveUpAt = Date.now() + this.deliveryWaitMs
    while (this.host.somethingIsOnItsWayTo(session) && Date.now() < giveUpAt) {
      await this.host.theWorkOnItsWayTo(session, giveUpAt)
    }
    let itsQuestionIsOver = false
    if (facts.asks !== undefined) {
      try {
        itsQuestionIsOver =
          this.host.howItsQuestionEnded(facts.asks.asker, facts.asks.requestId) !== null
      } catch (error) {
        console.warn(
          `runtime host could not ask whether ${facts.asks.requestId} still waits: ${errorMessage(error)}`,
        )
      }
    }
    let idle = false
    if (!itsSignInMovedOn && !itsQuestionIsOver) {
      // Card 743 · a press behind an earlier press still in its checks is held, never sent first.
      const straightIn =
        this.host.itTakesAMessageStraightIn(session, mode) &&
        (pressed === undefined || !this.host.anEarlierPressIsUnsettled(sessionId, pressed))
      // A held message needs the current limit fact before its first publication too.
      idle = !this.host.itWaitsForItsLimit(session, from?.who === 'a-person') && straightIn
    }
    const giving = facts.giving ?? null
    const carried = facts.giving ?? facts.rebriefing ?? null
    const theRebriefMark = facts.rebriefing === undefined ? {} : { rebrief: true as const }
    const toProfile =
      from?.who === 'a-caller-with-an-id' && says !== null ? this.profileOf(session.id) : null
    const receiver =
      from?.who === 'a-caller-with-an-id' && says !== null
        ? this.host.theReceiverOf(session.id, facts)
        : {}
    const messageToHold = (
      authorship: QueuedMessage['authorship'],
      drives: string | null,
    ): QueuedMessage => {
      const about =
        from?.who === 'a-caller-with-an-id' ||
        facts.appNotice === 'a-work-wait-needs-attention' ||
        facts.appNotice === 'inputs-added-to-a-piece'
          ? (facts.aboutPiece?.piece ?? null)
          : null
      return {
        id: newQueuedMessageId(),
        kind,
        text,
        since: this.host.now(),
        attachments: handed.paths,
        authorship,
        ...(carried === null
          ? {}
          : { piece: carried.piece, label: carried.label, ...theRebriefMark }),
        ...(drives === null ? {} : { drives }),
        ...(from === null ? {} : { origin: from }),
        ...(facts.asks === undefined ? {} : { asks: facts.asks }),
        ...(facts.messageAct === undefined ? {} : { messageAct: facts.messageAct }),
        ...(about === null ? {} : { about }),
        ...(pressed === undefined ? {} : { pressed }),
      }
    }
    if (idle) {
      const onItsWay = giving === null ? null : this.host.workSetsOffTo(session)
      try {
        await this.host.sendAs(sessionId, text, by, attachments, {
          facts,
          ifItLosesTheRace: 'pass-it-on',
          says,
          messageToHold,
          ...(onAStop === undefined ? {} : { onAStop: 'start-it-again' as const }),
        })
      } catch (error) {
        if (error instanceof ItStoppedUnderTheDelivery && onAStop !== undefined) {
          onItsWay?.arrived()
          return onAStop(sessionId)
        }
        if (!(error instanceof TurnInProgress) && !this.host.aReopenCarriesIt(error, by, session)) {
          throw error
        }
        onItsWay?.arrived()
        return this.queueAs(
          sessionId,
          text,
          by,
          attachments,
          kind,
          facts,
          says,
          'after-a-lost-race',
          onAStop,
          pressed,
        )
      } finally {
        onItsWay?.arrived()
      }
      if (giving !== null) this.recordTheGive(session, giving, null)
      if (says !== null) {
        this.host.noteTheSending(
          from,
          session,
          says,
          facts.aboutPiece ?? null,
          null,
          toProfile,
          text,
          receiver,
        )?.('sent')
      }
      return { outcome: 'sent' }
    }
    if (onAStop !== undefined && this.host.itStoppedUnder(session)) return onAStop(sessionId)
    this.host.assertAcceptsMessages(session, 'queue')
    const held = messageToHold(
      whoseWordsTheseAre(by, this.profileOf, facts, says ?? undefined),
      this.host.thePieceTheseWordsDrive(session.id, facts),
    )
    const { id } = held
    const queued = rowOfHeldMessage(held)
    if (giving !== null) {
      this.recordTheGive(session, giving, id, null, { queued, mailboxEntry: held })
    } else {
      const aPlainReply = TURN_ATTRIBUTION_KEYS.every((key) => held.authorship[key] === undefined)
      if (aPlainReply) this.host.forgetTheMoveHandoff(session, by)
      this.host.publishOurs(session, queued)
      if (aPlainReply) this.host.closeMoveOffersForReply(session, by)
      if (mode === 'with-what-waits' && !this.host.itJoinsWhatWaits(session, text, from)) {
        held.alone = true
        const behind = session.mailbox.findIndex((one) => one.alone !== true)
        session.mailbox.splice(behind < 0 ? session.mailbox.length : behind, 0, held)
      } else if (held.pressed !== undefined) {
        // Card 743 · a press takes its pressed place, behind anything that goes alone.
        const after = session.mailbox.findIndex(
          (one) => one.alone !== true && heldOrder(held, one) < 0,
        )
        session.mailbox.splice(after < 0 ? session.mailbox.length : after, 0, held)
      } else session.mailbox.push(held)
    }
    if (says !== null) {
      this.host.noteTheSending(
        from,
        session,
        says,
        facts.aboutPiece ?? null,
        id,
        toProfile,
        text,
        receiver,
      )?.('queued')
    }
    this.host.publishStateIfChanged(session)
    const copy = this.homeCopies.get(session.provider)?.get(sessionSignInKey(session))
    if (
      itsSignInMovedOn &&
      copy?.state === 'pending' &&
      (copy.newerOnly !== true || copy.stillWanted !== undefined)
    )
      void this.host.copyHomeWhenIdle(session.provider, sessionSignInKey(session))
    else if (itsSignInMovedOn) this.host.reopenForWhatWaits(session)
    else this.host.flushQueued(session)
    return { outcome: 'queued', messageId: id }
  }

  recordTheGive(
    target: HostedSession | string,
    piece: ThePieceWrittenDown,
    messageId: string | null,
    /** The model and effort a give to a service asked for, kept for its turn. */
    pairAsked: ModelAndEffort | null = null,
    opening?: {
      readonly conversation?: NewSessionRecord
      readonly queued?: QueuedMessageEvent
      readonly mailboxEntry?: QueuedMessage
      readonly recordAlongside?: { readonly table: string; readonly write: () => void }
    },
  ): void {
    const session = typeof target === 'string' ? null : target
    const owner = typeof target === 'string' ? target : target.id
    const at = this.host.now()
    // A give that starts a conversation writes its title in the same record as its first task, so
    // neither stands without the other.
    const titled: ConversationTitledEvent | null =
      piece.conversationTitle === undefined || piece.giver === null
        ? null
        : {
            type: 'titled',
            title: piece.conversationTitle,
            author: { kind: 'agent', conversation: piece.giver },
          }
    // A conversation nobody named is called by its first task's title. A title announces itself.
    const names = titled === null && this.deps.store.defaultConversationTitle(owner) === null
    let next = session === null ? this.deps.store.nextOrdinal(owner) : 0
    const nextOrdinal = (): number =>
      session === null ? next++ : this.host.takeLedgerOrdinal(session)
    const titledAt = titled === null ? null : nextOrdinal()
    const queued = opening?.queued
    const queuedAt = queued === undefined ? null : nextOrdinal()
    const ordinal = nextOrdinal()
    const event: WorkGivenEvent = {
      type: 'work_given',
      piece: piece.piece,
      label: piece.label,
      parent: piece.parent,
      givenBy: piece.giver,
      title: piece.title,
      brief: piece.brief,
      definitionOfDone: piece.definitionOfDone,
      // Leave messageId absent rather than null: derivePieces reads its absence.
      ...(messageId === null ? {} : { messageId }),
      ...(piece.givenFolder === null ? {} : { givenFolder: piece.givenFolder }),
      ...(pairAsked === null ? {} : { asked: pairAsked }),
    }
    const giver = piece.giver
    const giverSession = giver === null ? null : (this.slots.get(giver)?.session ?? null)
    const { receipt, publishArchiveRestoration } = this.host.writeRecord(
      owner,
      opening?.recordAlongside === undefined
        ? 'work,work_resource,events,archived_conversation'
        : `work,events,${opening.recordAlongside.table}`,
      () => {
        this.host.keepAgain(piece.inputBytes)
        if (opening?.conversation !== undefined) this.deps.store.create(opening.conversation)
        if (titled !== null && titledAt !== null) {
          this.deps.store.titleConversation(owner, titledAt, titled, at)
        }
        if (queued !== undefined && queuedAt !== null) {
          this.deps.store.append(owner, queuedAt, queued, at)
        }
        this.deps.store.recordGive(
          {
            piece: piece.piece,
            parent: piece.parent,
            number: piece.number,
            owner,
            givenBy: piece.giver,
            title: piece.title,
            brief: piece.brief,
            folder: piece.folder,
            inputs: piece.inputs,
          },
          ordinal,
          event,
          at,
        )
        opening?.recordAlongside?.write()
        if (giver === null) return { receipt: null, publishArchiveRestoration: null }
        const sent = workSent({ ...piece, as: 'given', to: owner })
        const giverOrdinal = Math.max(
          giverSession?.ordinal ?? 0,
          this.deps.store.nextOrdinal(giver),
        )
        this.deps.store.append(giver, giverOrdinal, sent, at)
        return {
          receipt: { sessionId: giver, ordinal: giverOrdinal, event: sent, at },
          publishArchiveRestoration: this.host.restoreArchiveForNewWork(owner),
        }
      },
    )
    const publish = (
      ord: number,
      event: WorkGivenEvent | ConversationTitledEvent | QueuedMessageEvent,
    ): void => {
      const row = { sessionId: owner, ordinal: ord, at, event }
      if (session === null) this.host.showTheWindowsLookingAt(owner, row)
      else this.host.emitOurs(session, row)
    }
    if (session !== null) {
      this.host.rememberLedgerOrdinal(session, ordinal)
      if (opening?.mailboxEntry !== undefined) session.mailbox.push(opening.mailboxEntry)
    }
    if (receipt !== null && giverSession !== null) {
      giverSession.ordinal = receipt.ordinal + 1
      this.host.rememberLedgerOrdinal(giverSession, receipt.ordinal)
    }
    if (titled !== null && titledAt !== null) {
      publish(titledAt, titled)
    }
    if (queued !== undefined && queuedAt !== null) publish(queuedAt, queued)
    publish(ordinal, event)
    if (receipt !== null) {
      if (giverSession === null) this.host.showTheWindowsLookingAt(receipt.sessionId, receipt)
      else this.host.emitOurs(giverSession, receipt)
    }
    publishArchiveRestoration?.()
    // Publish the change only after the work is written.
    this.host.theWorldMoved('work')
    if (names) this.host.theWorldMoved('conversations')
  }

  /** Write the receipt for a new brief into its giver's ledger. */
  noteWhatItGave(giver: string, sent: WorkSentFacts): void {
    this.host.writeIntoItsLedger(giver, workSent(sent))
  }
}

type WorkSentFacts = Omit<WorkSentEvent, 'type' | 'givenFolder'> & {
  readonly givenFolder?: GivenFolder | null
}

function workSent(sent: WorkSentFacts): WorkSentEvent {
  return {
    type: 'work_sent',
    piece: sent.piece,
    label: sent.label,
    as: sent.as,
    to: sent.to,
    title: sent.title,
    brief: sent.brief,
    ...(sent.givenFolder == null ? {} : { givenFolder: sent.givenFolder }),
  }
}
