import type { RuntimeEventSink, Caller } from '../conversation-caller'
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
  copyHomeWhenIdle(provider: Provider, profileId: string): Promise<void>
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

  /**
   * ⚑ **D-017 · R5 — {@link aPersonsWindowTakesIt}'s question, asked without taking anything**: a
   * person's window, and a conversation this app holds a place for — running or still starting —
   * that a delivery started with no window, that no window owns and no agent spawned. ⚠️ Whether it
   * can be handed over NOW (a provider there, not on its way out) is the take's own question
   * ({@link attachHeldSession}).
   */
  aPersonsWindowMayTakeIt(sessionId: string, window: RuntimeEventSink): boolean {
    if (!window.aPersonIsBehindIt) return false
    const slot = this.slots.get(sessionId)
    if (slot === undefined || slot.ownerId !== null) return false
    // ⛔ Only a life a delivery started with no window — never one a door holds for nobody on
    // purpose ({@link SessionSlot.aDeliveryStartedItWithNoWindow}).
    if (!slot.aDeliveryStartedItWithNoWindow) return false
    if (slot.spawnedBy !== null || slot.commandedBy !== null) return false
    // ⛔ …and never a bundle, an adopted conversation or one found in a person's own home: the row
    // rule a delivery's start is asked by ({@link aRowADeliveryCanStart}), read last.
    const row = this.deps.store.recordedOne(sessionId)
    return row !== null && aRowADeliveryCanStart(row)
  }

  /**
   * 🔴 **657 · {@link queueMessage}'s body, and the one fact no caller may state: that this is a
   * second attempt after a lost race.**
   *
   * ⛔ **A message that reads the conversation idle and then loses the handover to another turn is
   * HELD now, not refused** (`650` F6). It comes back through here with `'after-a-lost-race'`,
   * which asks every gate again — the walls, the sign-in, the paths — against the conversation as it
   * now is, and then never takes the idle branch, so it cannot race twice.
   * ⚠️ **Private, and the public verb passes `'as-it-finds-it'`**, because a caller able to ask for
   * a hold could park words behind an idle conversation on purpose. 🔴 **D-027 · `'with-what-waits'`
   * is the third**: a person's Stop and send, whose words are held from the press, never straight
   * in, so the flush its press lets go of sends them — with what waits where they join it
   * ({@link itJoinsWhatWaits}).
   *
   * ⚑ **D-016 · a give's brief is delivered here too** ({@link giveWork}): `says` is `null` and
   * {@link TurnFacts.giving} names the piece. ⛔ **Its piece is written down HERE, once the brief is
   * sent or held**, into the conversation it actually reached ({@link recordTheGive}) — so a refused
   * or failed send leaves no piece (R4). ⚑ **And a new brief** ({@link updateWork}): `says` is
   * `null` and {@link TurnFacts.rebriefing} names the piece, which nothing here writes down —
   * `work_rebriefed` was written first.
   */
  async queueAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: TurnFacts,
    /**
     * ⚑ What the caller said these words are — `null`: a brief or a new brief, which names its
     * piece.
     */
    says: AgentMessageKind | null,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
    /**
     * ⚑ **D-017 · R1 — a delivery that went straight in, and the conversation stops under it before
     * the words are sent or held**: the caller's own start path, handed this conversation — the
     * same one it takes when the conversation does not take a delivery now. *Still closing* is never
     * the answer. ⛔ Absent inside that path, which a second entry would wait on for ever.
     */
    onAStop?: (to: string) => Promise<QueueOutcome>,
    /** A person's Queue press: where it stands in the held order, kept through a lost race. */
    pressed?: PressStamp,
  ): Promise<QueueOutcome> {
    // Messages share the reach check with sendAs. Give already resolved its recipient.
    const session =
      facts.giving === undefined
        ? this.host.requireToMessage(sessionId, by, facts.messageAct)
        : this.host.sessionFor(sessionId, () => {})
    // ⚑ **708 · the same `this.originOf(by)` the held branch records below** — the gate refuses a
    // person's command that carries attachments at the QUEUE, while the composer still holds them.
    // 🔴 **A sign-in that moved on HOLDS the words a reopen carries** ({@link aReopenCarriesIt}): an
    // agent's, this app's, and a person's outside the loop guard. This app reopens the conversation
    // for them ({@link reopenForWhatWaits}) — never the idle branch.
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
    // 🔴 **Who these words came from, for the held branch** (414). ⛔ It is asked HERE rather than
    // only in {@link sendAs} because the two branches part below and only one of them reaches
    // `sendAs`: the busy conversation's copy is rebuilt at the flush, from the mailbox entry, out of
    // whatever was written onto it now.
    const from = this.host.originOf(by)
    // ⛔ **Checked BEFORE it is accepted, not at the flush alone.** A path that is already gone is
    // refused now, while the composer still holds the words and the chip — refusing at the flush
    // instead would take the message away minutes later with nobody watching.
    // 🔴 **And it is checked HERE, above both observations, because 232 made it an AWAIT**: written
    // between the observations and the push it broke the one-at-a-time rule — two queue commands in
    // flight on one session both passed it, and the first message was destroyed. ⚑ Everything from
    // the LAST await above the observations to the push is synchronous, which is what makes the
    // check mean anything — ⚠️ and since `657` that last await is the wait for work on its way,
    // below this check.
    const handed = await recheckHandedPaths(attachments, session.cwd)
    if ('refusal' in handed) throw new Error(handed.refusal)
    // 🔴 **657 · wait for what is already on its way here, and only then decide** — a brief being
    // handed over, whose piece is written down after its handover, and a flush, which holds its
    // message until its handover ends. ⚑ **The loop re-checks synchronously**, so from the last
    // *nothing is on its way* to the push below nothing else runs; ⚠️ and it is bounded — see
    // {@link DEFAULT_DELIVERY_WAIT_MS}.
    const giveUpAt = Date.now() + this.deliveryWaitMs
    while (this.host.somethingIsOnItsWayTo(session) && Date.now() < giveUpAt) {
      await this.host.theWorkOnItsWayTo(session, giveUpAt)
    }
    // ⛔ **Read ONCE, and the branch is decided from it** (415). ⚑ **657 · never idle on a second
    // attempt**, which is what stops a lost race recurring; 🔴 **670 · and never idle while a
    // person's interrupt-and-send holds the queue** — an arriving message waits behind the
    // replacement like the queue does. ⚑ **698 · a method now, because the wake asks it too** —
    // {@link itTakesAMessageStraightIn}.
    // 🔴 **D-010 · several messages may wait** (plan §3.4) — ⚑ **D-027 · and they go together, in
    // one turn, oldest first** ({@link theTurnItTakes}).
    // ⚑ **A question's notice whose question has already stopped waiting never goes straight in** —
    // a start can come after the answer: it is held, and the flush below takes it back unread
    // ({@link whyItNoLongerGoes}).
    let itsQuestionIsOver = false
    if (facts.asks !== undefined) {
      try {
        itsQuestionIsOver =
          this.host.howItsQuestionEnded(facts.asks.asker, facts.asks.requestId) !== null
      } catch (error) {
        // ⚠️ A read that fails sends it, as {@link whyItNoLongerGoes} does: a true thing said late
        // beats losing it.
        console.warn(
          `runtime host could not ask whether ${facts.asks.requestId} still waits: ${errorMessage(error)}`,
        )
      }
    }
    // 🔴 **F074 — and never at its provider's usage limit, unless a person wrote it**: held, it goes
    // at the reset ({@link itWaitsForItsLimit}).
    let idle = false
    if (!itsSignInMovedOn && !itsQuestionIsOver) {
      // Card 743 · a press behind an earlier press still in its checks is held, never sent first.
      const straightIn =
        this.host.itTakesAMessageStraightIn(session, mode) &&
        (pressed === undefined || !this.host.anEarlierPressIsUnsettled(sessionId, pressed))
      // A held message needs the current limit fact before its first publication too.
      idle = !this.host.itWaitsForItsLimit(session, from?.who === 'a-person') && straightIn
    }
    // ⚑ **D-016 · the piece a brief gives** — written down below, once the brief is sent or held.
    const giving = facts.giving ?? null
    // ⚑ **D-016 · the piece the words deliver** — the one a brief gives, or the one a new brief names
    // again (R1); a held message keeps it, and whether it is a new brief.
    const carried = facts.giving ?? facts.rebriefing ?? null
    const theRebriefMark = facts.rebriefing === undefined ? {} : { rebrief: true as const }
    // 🔴 **657 · the sender's receipt names the recipient's profile, and that read happens HERE,
    // before either handover** (`650` F5): a read that failed after the words had gone reached
    // `message_agent` as *"the message was not queued"*. ⚑ Only a message gets a receipt — a brief's
    // record is the piece.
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
      // ⚑ **D-016 · commit 6 · R4 — the piece of this conversation's these words drive**, held with
      // them so the turn they become drives it, and so work they do not drive is not held for them.
      // 🔴 **F088 · and the piece they name, when they are an agent's**, for the sender line the flush
      // composes. A work reminder also keeps its exact incident piece for its final delivery check,
      // and a files-added notice the holder's own piece, so it ends with that piece (card 831).
      const about =
        from?.who === 'a-caller-with-an-id' ||
        facts.appNotice === 'a-work-wait-needs-attention' ||
        facts.appNotice === 'inputs-added-to-a-piece'
          ? (facts.aboutPiece?.piece ?? null)
          : null
      // ⚑ **The authorship rides the held message** (406, widened at 413) — see
      // {@link QueuedMessage.authorship}: the flush builds its `user_turn` from this record, so
      // anything left on the event alone would be dropped by exactly the branch a busy parent takes.
      return {
        id: newQueuedMessageId(),
        kind,
        text,
        since: this.host.now(),
        attachments: handed.paths,
        // ⚑ **413 — the whole authorship rides the held message**, computed here because `by` is a
        // fact about the moment somebody asked and not about the moment a turn happened to end.
        // ⚑ **687 · and what the caller said the words are** — see {@link UserTurnEvent.says}.
        authorship,
        // ⚑ **D-016 · the piece a held brief gives, or a held new brief names** — see
        // {@link QueuedMessage.piece}. The flush composes the provider's string, so a piece left
        // behind here is a brief that arrives with no label on it.
        ...(carried === null
          ? {}
          : { piece: carried.piece, label: carried.label, ...theRebriefMark }),
        ...(drives === null ? {} : { drives }),
        // ⚑ **414** — see {@link QueuedMessage.origin}: the flush has no `by` to derive from.
        ...(from === null ? {} : { origin: from }),
        // ⚑ **The question a held question's notice asks** — see {@link QueuedMessage.asks}.
        ...(facts.asks === undefined ? {} : { asks: facts.asks }),
        ...(facts.messageAct === undefined ? {} : { messageAct: facts.messageAct }),
        // 🔴 **F088 · and the piece an agent's note or follow-up names** — see {@link QueuedMessage.about}.
        ...(about === null ? {} : { about }),
        ...(pressed === undefined ? {} : { pressed }),
      }
    }
    if (idle) {
      // ⚠️ `send` re-checks the paths itself, so this costs one extra `stat` on the idle path — the
      // honest price of the atomicity above, and the send's own gate is not this method's to skip.
      // ⚠️ **Spread, so a fact added to `facts` reaches this branch by itself** (414): the held
      // branch below reads every key off the mailbox entry, and a field listed by hand here is a
      // field one of the two branches would eventually stop carrying.
      //
      // 🔴 **657 · a lost race is HELD, not refused** (`650` F6): the adapter refuses with
      // {@link TurnInProgress} before anything was handed over or recorded, and the words go back
      // through {@link queueAs} as a second attempt. ⚠️ **Only that type**: every other throw is a
      // real failure and still is one.
      //
      // ⚑ **A brief on its way is announced while it is**, so a message arriving meanwhile waits for
      // its piece to be written down before it is handed over. It settles when the handover does;
      // ⛔ the writes after it are synchronous, so nothing that was waiting can run before they are
      // down — which is why the settle wraps the send and not them.
      const onItsWay = giving === null ? null : this.host.workSetsOffTo(session)
      try {
        // ⚑ **670 · `sendAs` and `'pass-it-on'`**, because the hold is THIS method's: it needs this
        // call's `kind`, `says` and piece, and must answer `queued` rather than `sent`.
        await this.host.sendAs(sessionId, text, by, attachments, {
          facts,
          ifItLosesTheRace: 'pass-it-on',
          says,
          messageToHold,
          ...(onAStop === undefined ? {} : { onAStop: 'start-it-again' as const }),
        })
      } catch (error) {
        // ⚑ **D-017 · R1 — it stopped under the handover**: nothing was recorded, so it starts again.
        if (error instanceof ItStoppedUnderTheDelivery && onAStop !== undefined) {
          onItsWay?.arrived()
          return onAStop(sessionId)
        }
        // ⚑ …and a sign-in the send's own gate found moved on is held as a lost race is: the second
        // attempt meets the latched gate above and is held for the reopen.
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
      // ⛔ **No id on this branch, and it is a compile error to look for one** (354). Nothing is
      // being held, so there is nothing to cancel — see {@link QueueOutcome}.
      //
      // 🔴 **A PIECE, though, when these words were a brief** (379 as a task): the work was given
      // whether the owner happened to be busy or idle. It starts at `working` rather than `waiting`
      // precisely because there is no held message here, which {@link derivePieces} reads off the
      // ABSENCE of `messageId` rather than off a flag.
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
    // 🔴 **657 · asked again, synchronously, right before the push** — the gate above ran before the
    // sign-in check, the path re-check and the wait for work on its way, and a conversation can start
    // closing inside any of them. ⛔ Its finalize ends every held message in one synchronous step
    // (`handOnWhatItHeld`), and a push that lands after it has no ending at all.
    // ⚑ **D-017 · R1 — unless it went straight in**: then the stop is waited out and it is started
    // again for these words, behind whatever arrived meanwhile.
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
      // ⚑ **The row first, then memory** — as the give above and {@link holdForTheNextStart} do: a
      // row that failed to write throws here, and a message already in the mailbox would be
      // delivered at the turn's end after its sender was told it was not taken.
      this.host.publishOurs(session, queued)
      if (aPlainReply) this.host.closeMoveOffersForReply(session, by)
      // 🔴 **D-027 · a person's Stop and send words join what waits where they can**
      // ({@link itJoinsWhatWaits}), decided here, in the step that holds them. ⚑ Otherwise they are
      // the replacement: first, behind any replacement already waiting — so two go in the order
      // they were held, as a Queue's do — and alone.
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
    // 🔴 **657 · and if the conversation is already free, it goes now.** ⛔ A held message is
    // flushed by the conversation's `idle` event, and a second attempt after a lost race can be held
    // after that event has already passed — the winning turn ended during the wait — so nothing
    // would ever send it. ⚑ A no-op whenever the conversation is busy or a flush is running.
    // ⚑ **Held for a sign-in that moved on, it goes at the reopen** — now, if nothing is in its way.
    if (
      itsSignInMovedOn &&
      this.homeCopies.get(session.provider)?.get(session.profileId)?.state === 'pending' &&
      (this.homeCopies.get(session.provider)?.get(session.profileId)?.newerOnly !== true ||
        this.homeCopies.get(session.provider)?.get(session.profileId)?.stillWanted !== undefined)
    )
      void this.host.copyHomeWhenIdle(session.provider, session.profileId)
    else if (itsSignInMovedOn) this.host.reopenForWhatWaits(session)
    else this.host.flushQueued(session)
    return { outcome: 'queued', messageId: id }
  }

  /**
   * 🔴 **D-016 · write the piece down — its `work` row, its inputs' `work_resource` rows and its
   * `work_given` row, in ONE transaction** (`SessionStore.recordGive`), in the ledger of the
   * conversation the brief actually reached (R2) — or of the conversation that took the work on.
   *
   * The brief may already have been sent or held. A failed write throws, so the caller is
   * never given a successful piece or resource id for rows that did not commit.
   *
   * ⚑ **The ordinal is this session's own** (`recordOurs`' rule), and the row is SENT only once it
   * is down — never with an ordinal taken inside another event's window.
   */
  recordTheGive(
    target: HostedSession | string,
    piece: ThePieceWrittenDown,
    messageId: string | null,
    /** The model and effort a give to a service asked for, kept for its turn. */
    pairAsked: ModelAndEffort | null = null,
    opening?: {
      readonly conversation?: NewSessionRecord
      readonly queued: QueuedMessageEvent
      readonly mailboxEntry?: QueuedMessage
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
    const queuedAt = opening === undefined ? null : nextOrdinal()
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
      // ⚑ **Absent, never null** — a piece whose brief went straight out, or that was taken on,
      // carries no such key, and `derivePieces` reads the absence rather than a sentinel.
      ...(messageId === null ? {} : { messageId }),
      // ⚑ **W4.189** — what became of its folder, absent when it named none.
      ...(piece.givenFolder === null ? {} : { givenFolder: piece.givenFolder }),
      ...(pairAsked === null ? {} : { asked: pairAsked }),
    }
    const giver = piece.giver
    const giverSession = giver === null ? null : (this.slots.get(giver)?.session ?? null)
    const { receipt, publishArchiveRestoration } = this.host.writeRecord(
      owner,
      'work,work_resource,events,archived_conversation',
      () => {
        this.host.keepAgain(piece.inputBytes)
        if (opening?.conversation !== undefined) this.deps.store.create(opening.conversation)
        if (titled !== null && titledAt !== null) {
          this.deps.store.titleConversation(owner, titledAt, titled, at)
        }
        if (opening !== undefined && queuedAt !== null) {
          this.deps.store.append(owner, queuedAt, opening.queued, at)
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
    if (opening !== undefined && queuedAt !== null) publish(queuedAt, opening.queued)
    publish(ordinal, event)
    if (receipt !== null) {
      if (giverSession === null) this.host.showTheWindowsLookingAt(receipt.sessionId, receipt)
      else this.host.emitOurs(giverSession, receipt)
    }
    publishArchiveRestoration?.()
    // 🔴 **638 · work was GIVEN** — it opens the giver's *waiting on a worker* as well as the
    // owner's own list. ⛔ After the write, never before.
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
