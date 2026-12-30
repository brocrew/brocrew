import { A_BACKGROUND_TASK_ENDED } from '../../../shared/app-notice'
import { TURN_ATTRIBUTION_KEYS, theMessagesOf } from '../../../shared/runtime-ipc'
import { sessionDisclosures, type HeldGrant } from '../session-disclosures'
import { livenessFor, type HostedSession, type WordsForTheNextStart } from './hosted-session'
import type {
  UnqueuedMessageEvent,
  MailboxKind,
  QueuedMessageEvent,
  TranscriptEvent,
} from '../../../shared/conversation-events'
import {
  theAnswerItCarries,
  AN_ANSWER_HELD_THEN_LOST,
} from '../../../shared/human-answer-contracts'
import { type IntoItsLedger, type WhereHeldWordsWait, isANoticeForItsNextInput } from './deliveries'
import { RecordWriteFailed } from '../record-write'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { FactsAQueueCarries, TurnFacts } from '../message-records'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { type QueuedMessage, newQueuedMessageId } from '../queued-message'
import { whoseWordsTheseAre, WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS } from './whose-words'
import { THE_APP_ITSELF, type Caller } from '../conversation-caller'
import type { RuntimeEventMessage, RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { transcriptMessageForDisplay } from '../../error-presentation'
import type { TurnOrigin } from '../turn-origin'
import type { OneLook } from './answer-reads'
import type { SessionStore } from '../../db/session-store'
import {
  type LedgerAppends,
  type RowToAppend,
  appendTheseRowsInTransaction,
} from '../../database/index'

/** What LedgerWrites reaches in RuntimeHost, each read only when called. */
interface LedgerWritesHost {
  launches(): { readonly closed: boolean }
  lookingAtItsRecord(): Map<string, Map<string, OneLook>>
  slots(): ReadonlyMap<string, SessionSlot>
  /** Its server is asked whether it still runs it, and its record is read afresh once it does. */
  isAskedOfItsServer(sessionId: string): boolean
  startupRepairs(): ReadonlySet<string>
  repairingStartup(): boolean
  profileOf(conversation: string): string | null
  isTheAssistant(conversation: string): boolean
  closeOffersForRecordedHandoff(session: HostedSession, handoff?: object): void
  sayWhenItsWorkMoved(conversation: string): void
  askOnceTheQueueLeftItUndriven(session: HostedSession): void
  grantsOf(conversation: string): readonly HeldGrant[]
  flushQueued(session: HostedSession): void
  givenBriefNoticeStillGoes(pieceId: string, noticeId: string): boolean
  now(): number
  originOf(by: Caller): TurnOrigin | null
  publishOurs(session: HostedSession, event: IntoItsLedger): void
  rememberWordsHeldAtAStop(sessionId: string, held: QueuedMessage): void
  settleBeforeUse(owner: string): Promise<void>
  thePieceTheseWordsDrive(recipient: string, facts: TurnFacts): string | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  withCurrentAgentState(message: RuntimeEventMessage): RuntimeEventMessage
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
  writeTheRecord<T>(sessionId: string, table: string, write: () => Promise<T>): Promise<T>
  ledgerAppends(): LedgerAppends
}

type LedgerWritesDeps = {
  readonly store: Pick<
    SessionStore,
    'append' | 'nextOrdinal' | 'queuedPromptProgress' | 'recordedOne' | 'theOpenTurn'
  >
}

/** Rows this app writes into a conversation's ledger: into a running one, held for its next start, or appended when nothing runs it. */
export class LedgerWrites {
  constructor(
    private readonly readDeps: () => LedgerWritesDeps,
    private readonly host: LedgerWritesHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): LedgerWritesDeps {
    return this.readDeps()
  }

  publishRecordedOurs(
    session: HostedSession,
    written: RuntimeEventMessage,
    moveHandoff?: object,
    personalHandover?: number,
  ): void {
    const event = written.event
    if (event.type === 'user_turn' && personalHandover === session.personalHandover) {
      const parts = theMessagesOf(event)
      if (
        parts.some((part) =>
          TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || part[key] === undefined),
        )
      ) {
        session.personalWorkTurn = this.deps.store.theOpenTurn(session.id)?.id ?? null
      }
    }
    if (moveHandoff !== undefined && session.moveRequestHandoff === moveHandoff) {
      session.moveRequestTurn = null
      session.moveRequestRowPending = false
      const turn = this.deps.store.theOpenTurn(session.id)
      if (
        event.type === 'user_turn' &&
        turn !== null &&
        event.parts === undefined &&
        TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || event[key] === undefined)
      ) {
        session.moveRequestTurn = { id: turn.id }
      }
    }
    this.emitOurs(session, written)
    if (event.type === 'user_turn') this.host.closeOffersForRecordedHandoff(session, moveHandoff)

    if (event.type === 'user_turn' && session.itsWorkWasReadBeforeItsWords) {
      session.itsWorkWasReadBeforeItsWords = false
      try {
        this.host.sayWhenItsWorkMoved(session.id)
      } catch (error) {
        console.warn(
          `runtime host could not read what ${session.id} holds as its words landed: ${errorMessage(error)}`,
        )
      }
    }
    if (event.type === 'message_unqueued' && event.reason !== 'sent') {
      this.recordAnAnswerItsGiverNeverGot(session, event)
      queueMicrotask(() => this.host.askOnceTheQueueLeftItUndriven(session))
    }
  }

  emitOurs(session: HostedSession, message: RuntimeEventMessage): void {
    if (!this.aWindowSeesIt(session)) return
    this.emit(session, message)
  }

  aWindowSeesIt(session: HostedSession): boolean {
    return session.sink.alive || this.host.lookingAtItsRecord().has(session.id)
  }

  emit(session: HostedSession, message: RuntimeEventMessage): void {
    if (session.sentOrdinal !== null && message.ordinal < session.sentOrdinal) {
      console.error(
        `runtime session ${session.id}: ordinal ${message.ordinal} went out after ` +
          `${session.sentOrdinal} — something published from inside another event's window, and ` +
          'this conversation will report it as arriving out of order',
      )
    }
    session.sentOrdinal = Math.max(session.sentOrdinal ?? message.ordinal, message.ordinal)
    const outgoing =
      message.event.type === 'reopened'
        ? {
            ...message,
            workAncestry: {
              update: true as const,
              agents: [],
              tools: [],
              dispatches: [],
              after: session.workAncestryAfter,
              ...session.workAncestry.context(),
            },
          }
        : message
    const shown = transcriptMessageForDisplay(
      this.host.withCurrentAgentState(outgoing),
      session.provider,
    )
    session.sink.send(shown)
    this.showTheWindowsThatDoNotHoldIt(session.id, session.sink.ownerId, shown)
  }

  publishAgentInfoIfChanged(session: HostedSession): void {
    const next = JSON.stringify(session.handle.agentInfo ?? {})
    if (next === session.lastAgentInfo) return
    session.lastAgentInfo = next
    if (!session.sink.alive) return
    session.sink.sendLiveness({ sessionId: session.id, liveness: livenessFor(session) })
  }

  publishStateIfChanged(session: HostedSession): void {
    session.grants ??= this.host.grantsOf(session.id)
    // One call, feeding both the key and the message. Reading `sessionDisclosures` twice would be
    // two chances to key on something other than what is sent.
    const disclosures = sessionDisclosures(session)
    const next = JSON.stringify(disclosures)
    if (next === session.lastDisclosures) return
    session.lastDisclosures = next
    if (!session.sink.alive) return
    session.sink.sendLiveness({
      sessionId: session.id,
      liveness: livenessFor(session, disclosures),
    })
  }

  recordAnAnswerItsGiverNeverGot(giver: HostedSession, ending: UnqueuedMessageEvent): void {
    const answer = theAnswerItCarries(ending)
    if (answer === null) return
    this.writeIntoItsLedger(answer.owner, {
      type: 'reply_undelivered',
      piece: answer.piece,
      parent: giver.id,
      because: AN_ANSWER_HELD_THEN_LOST,
    })
  }

  writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void {
    if (!this.host.repairingStartup() && this.host.startupRepairs().has(sessionId)) {
      void this.host
        .settleBeforeUse(sessionId)
        .then(() => this.writeIntoItsLedger(sessionId, row, landed))
        .catch((error: unknown) => {
          if (!(error instanceof RecordWriteFailed)) {
            console.warn(`runtime host could not write into ${sessionId}: ${errorMessage(error)}`)
          }
        })
      return
    }
    const slot = this.host.slots().get(sessionId)
    if (slot?.session != null) {
      this.host.publishOurs(slot.session, row)
      this.itIsDown(row, landed)
      return
    }
    if (slot !== undefined && !this.host.isAskedOfItsServer(sessionId)) {
      void slot.arrived
        .then(() => {
          const neverRegistered = this.host.slots().get(sessionId) === slot && slot.session === null
          if (neverRegistered) {
            if (this.appendIntoItsLedger(sessionId, row)) this.itIsDown(row, landed)
          } else this.writeIntoItsLedger(sessionId, row, landed)
        })
        .catch((error: unknown) => {
          if (!(error instanceof RecordWriteFailed)) {
            console.warn(
              `runtime deferred write failed: session=${sessionId} table=events error=${errorMessage(error)}`,
            )
          }
        })
      return
    }
    if (this.appendIntoItsLedger(sessionId, row)) this.itIsDown(row, landed)
  }

  private itIsDown(row: IntoItsLedger, landed: (() => void) | undefined): void {
    landed?.()
    // A conversation nobody named is called by its work's title, so every list that names
    // conversations reads again.
    if (row.type === 'work_retitled') this.host.theWorldMoved('conversations')
  }

  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind = 'notice',
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    id?: string,
    /** Sender and attachment facts when an outbound message is held before starting. */
    left?: WordsForTheNextStart,
  ): void {
    if (this.host.startupRepairs().has(sessionId)) {
      void this.host
        .settleBeforeUse(sessionId)
        .then(() => {
          if (this.host.launches().closed) kept?.('nowhere')
          else this.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left)
        })
        .catch((error: unknown) => {
          if (!(error instanceof RecordWriteFailed)) {
            console.warn(
              `runtime host could not hold words for ${sessionId}: ${errorMessage(error)}`,
            )
          }
          kept?.('nowhere')
        })
      return
    }
    const slot = this.host.slots().get(sessionId)
    const session = slot?.session ?? null
    if (slot !== undefined && session === null && !onItsWayOut(slot)) {
      void slot.arrived.then(() => {
        try {
          const neverRegistered = this.host.slots().get(sessionId) === slot && slot.session === null
          if (!neverRegistered) this.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left)
          else this.holdForTheNextStart(sessionId, null, text, facts, kind, kept, id, left)
        } catch (error) {
          console.warn(
            `runtime host could not hold words for ${sessionId}'s start: ${errorMessage(error)}`,
          )
          kept?.('nowhere')
        }
      })
      return
    }
    this.holdForTheNextStart(sessionId, session, text, facts, kind, kept, id, left)
  }

  /**
   * While everything is paused, a provider's own notice that background work ended waits with the
   * messages of its conversation. A conversation being closed keeps none: what its close ended is
   * nothing to start it again for.
   */
  keepsNotice(
    sessionId: string,
    notice: string,
    everything: { readonly paused: boolean },
  ): Promise<boolean> {
    return new Promise((answer) => {
      const slot = this.host.slots().get(sessionId)
      if (!everything.paused || slot === undefined || onItsWayOut(slot)) return answer(false)
      this.holdUntilItStarts(
        sessionId,
        `${A_BACKGROUND_TASK_ENDED}\n\n${notice}`,
        { appNotice: 'background-work-that-ended-in-a-pause' },
        'notice',
        (where) => answer(where !== 'nowhere'),
      )
    })
  }

  /**
   * This app's own words, held for a conversation, and the row that records them; or, with `left`, a
   * caller's words held for a service while services are off.
   */
  wordsThisAppHolds(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    id?: string,
    left?: WordsForTheNextStart,
  ): { readonly held: QueuedMessage; readonly row: QueuedMessageEvent } {
    const drives = this.host.thePieceTheseWordsDrive(sessionId, facts)
    const from = left === undefined ? null : this.host.originOf(left.by)
    // Keep the exact incident piece with its reminder as well as with an agent note.
    const itNames =
      from?.who === 'a-caller-with-an-id' ||
      facts.appNotice === 'a-work-wait-needs-attention' ||
      facts.appNotice === 'a-given-brief-could-not-start'
        ? (facts.aboutPiece?.piece ?? null)
        : null
    const rebriefs =
      left?.rebriefs === undefined ? {} : { ...left.rebriefs, rebrief: true as const }
    const providerFailure =
      kind === 'notice' &&
      facts.appNotice === 'a-provider-turn-failed' &&
      facts.providerFailureHolder !== undefined
        ? { providerFailureHolder: facts.providerFailureHolder }
        : {}
    const held: QueuedMessage = {
      id: id ?? newQueuedMessageId(),
      kind,
      text,
      since: this.host.now(),
      attachments: left?.attachments ?? [],
      authorship: whoseWordsTheseAre(
        left?.by ?? THE_APP_ITSELF,
        this.host.profileOf,
        facts,
        left === undefined ? WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS : left.says,
        this.host.isTheAssistant(sessionId) ? sessionId : null,
      ),
      ...rebriefs,
      ...providerFailure,
      ...(drives === null ? {} : { drives }),
      ...(from === null ? {} : { origin: from }),
      ...(facts.asks === undefined ? {} : { asks: facts.asks }),
      ...(facts.unansweredQuestion === undefined
        ? {}
        : { unansweredQuestion: facts.unansweredQuestion }),
      ...(facts.messageAct === undefined ? {} : { messageAct: facts.messageAct }),
      ...(itNames === null ? {} : { about: itNames }),
    }
    const row: QueuedMessageEvent = {
      type: 'message_queued',
      messageId: held.id,
      kind,
      text,
      ...(held.attachments.length > 0 ? { attachments: [...held.attachments] } : {}),
      ...held.authorship,
      ...rebriefs,
      ...providerFailure,
      ...(facts.appNotice === 'a-given-brief-could-not-start' ? { forItsNextStart: true } : {}),
      ...(drives === null ? {} : { drives }),
      ...(itNames === null ? {} : { about: itNames }),
      ...(held.asks === undefined ? {} : { asks: held.asks }),
      ...(held.unansweredQuestion === undefined
        ? {}
        : { unansweredQuestion: held.unansweredQuestion }),
      ...(held.messageAct === undefined ? {} : { messageAct: held.messageAct }),
    }
    return { held, row }
  }

  private holdForTheNextStart(
    sessionId: string,
    session: HostedSession | null,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    id?: string,
    left?: WordsForTheNextStart,
  ): void {
    if (
      facts.appNotice === 'a-given-brief-could-not-start' &&
      (id === undefined ||
        facts.aboutPiece === undefined ||
        !this.host.givenBriefNoticeStillGoes(facts.aboutPiece.piece, id) ||
        this.deps.store.queuedPromptProgress(sessionId, id, facts.appNotice) !== 'missing')
    ) {
      kept?.('nowhere')
      return
    }
    const { held, row } = this.wordsThisAppHolds(sessionId, text, facts, kind, id, left)
    if (session !== null && session.finalizing === null && isANoticeForItsNextInput(held)) {
      // Recorded now; it rides the next ordinary input and starts no turn of its own.
      this.host.publishOurs(session, row)
      session.noticesForItsNextInput.push(held)
      this.host.theWorldMoved('work')
      kept?.('its-ledger', held.id)
      return
    }
    if (session !== null && session.finalizing === null) {
      this.host.publishOurs(session, row)
      session.mailbox.push(held)
      this.publishStateIfChanged(session)
      this.host.flushQueued(session)
      this.host.theWorldMoved('work')
      kept?.('its-mailbox', held.id)
      return
    }
    let down: boolean
    if (session !== null) {
      this.host.publishOurs(session, row)
      down = true
    } else down = this.appendIntoItsLedger(sessionId, { ...row, forItsNextStart: true })
    this.host.rememberWordsHeldAtAStop(sessionId, held)
    this.host.theWorldMoved('work')
    kept?.(down ? 'its-ledger' : 'nowhere', held.id)
  }

  /** Written as it is pressed, also while its program starts: after a quit, the record alone says so. */
  writeAtOnce(sessionId: string, row: IntoItsLedger): void {
    if (this.host.slots().get(sessionId)?.session === null) this.appendIntoItsLedger(sessionId, row)
    else this.writeIntoItsLedger(sessionId, row)
  }

  appendIntoItsLedger(sessionId: string, row: IntoItsLedger): boolean {
    return this.writeWhileNothingRunsIt(sessionId, row)
  }

  writeWhileNothingRunsIt(sessionId: string, row: TranscriptEvent): boolean {
    try {
      const written = this.host.writeRecord(sessionId, 'events', () => {
        const ordinal = this.deps.store.nextOrdinal(sessionId)
        const at = this.host.now()
        this.deps.store.append(sessionId, ordinal, row, at)
        return { sessionId, ordinal, at, event: row }
      })
      this.showTheWindowsLookingAt(sessionId, written)
      return true
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) throw error
      return false
    }
  }

  async appendWhileNothingRunsIt(sessionId: string, row: TranscriptEvent): Promise<boolean> {
    const at = this.host.now()
    try {
      await this.host.writeTheRecord(sessionId, 'events', () =>
        this.host
          .ledgerAppends()
          .appendTheseRows([{ sessionId, event: row, at, ordinal: { atLeast: 0 } }], ([ordinal]) =>
            this.showTheWindowsLookingAt(sessionId, {
              sessionId,
              ordinal: ordinal!,
              at,
              event: row,
            }),
          ),
      )
      return true
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) throw error
      return false
    }
  }

  showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void {
    if (!this.host.lookingAtItsRecord().has(sessionId)) return
    const provider = this.deps.store.recordedOne(sessionId)?.provider
    this.sendToTheWindowsLookingAt(sessionId, null, () =>
      transcriptMessageForDisplay(this.host.withCurrentAgentState(message), provider),
    )
  }

  showTheWindowsThatDoNotHoldIt(
    sessionId: string,
    holder: string,
    shown: RuntimeEventMessage,
  ): void {
    this.sendToTheWindowsLookingAt(sessionId, holder, () => ({ ...shown, notHeldHere: true }))
  }

  private sendToTheWindowsLookingAt(
    sessionId: string,
    holder: string | null,
    compose: () => RuntimeEventMessage,
  ): void {
    const looking = this.host.lookingAtItsRecord().get(sessionId)
    if (looking === undefined) return
    for (const [owner, { sink }] of looking) {
      if (owner === holder) continue
      if (!sink.alive) {
        looking.delete(owner)
        continue
      }
      try {
        sink.send(compose())
      } catch (error) {
        console.warn(
          `runtime host could not show ${sessionId}'s new row to a window: ${errorMessage(error)}`,
        )
      }
    }
    if (looking.size === 0) this.host.lookingAtItsRecord().delete(sessionId)
  }

  appendInTheTransaction(conversation: string, event: TranscriptEvent): () => void {
    const { row, once } = this.aRowForItsLedger(conversation, event)
    const [ordinal] = appendTheseRowsInTransaction(this.deps.store, [row])
    return () => once(ordinal!)
  }

  aRowForItsLedger(
    conversation: string,
    event: TranscriptEvent,
  ): { readonly row: RowToAppend; readonly once: (ordinal: number) => void } {
    const slot = this.host.slots().get(conversation)
    const session = slot?.session ?? null
    if (slot !== undefined && session === null) {
      throw new Error(`${conversation} is starting, so ${event.type} cannot be written into it now`)
    }
    const at = this.host.now()
    const row: RowToAppend = {
      sessionId: conversation,
      event,
      at,
      ordinal: { atLeast: session === null ? 0 : session.ordinal },
    }
    return { row, once: (ordinal) => this.itsRowIsDown(conversation, session, event, ordinal, at) }
  }

  private itsRowIsDown(
    conversation: string,
    session: HostedSession | null,
    event: TranscriptEvent,
    ordinal: number,
    at: number,
  ): void {
    const message: RuntimeEventMessage = { sessionId: conversation, ordinal, at, event }
    if (session !== null) session.ordinal = Math.max(session.ordinal, ordinal + 1)
    try {
      if (session === null) this.showTheWindowsLookingAt(conversation, message)
      else this.emitOurs(session, message)
    } catch (error) {
      console.warn(
        `runtime host wrote ${event.type} into ${conversation}'s record and could not show it: ${errorMessage(error)}`,
      )
    }
  }
}
