import { errorMessage } from '@brobot2/runtime/wire-values'
import { SendBlock, type CaughtSendHold } from './send-block'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries } from '../message-records'
import { type Caller } from '../conversation-caller'
import { PROVIDER_COMMAND_PREFIX, withDeadline } from '@brobot2/runtime'
import { type Provider } from '@brobot2/shared'
import { prepareHandedFiles } from './handed-files'
import type { RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { MAX_TURN_PARTS } from '../../../shared/runtime-ipc'
import type { PickOnItsWay } from '../../../shared/agent-state-contracts'
import { heldOrder, type PressStamp } from '../../../shared/mailbox'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { QueuedMessageEvent, MailboxKind } from '../../../shared/conversation-events'
import type { WaitingMessage } from '../../db/session-store'
import { type TurnOrigin } from '../turn-origin'
import { aPersonsCompaction, mightBeAPersonsCommand } from '../a-command-goes-as-typed'
import { aNoticeALaterFactRetracted, aQuestionNoticeALaterFactRetracted } from '../reply-rails'
import { aPersonStoppedIt } from '../../../shared/how-work-stopped'
import { A_STOP_CUT_THE_MESSAGE_GOING_OUT } from '../../restart-disposition'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import type { RequestState } from '../../../shared/question-contracts'
import { thePieceHeldWordsEndWith } from '../queued-message'
import type { QueuedMessage } from '../queued-message'
import { scheduleHeld, somethingRunning } from '../../../shared/agent-state'
import { type NotContinuedBecause } from '../../turns-the-app-cut-file'
import { TOLD_ABOUT_A_SERVER_REQUEST } from './server-requests'
import { aPersonsOwn } from './whose-words'
import { noWordsSinceAPersonsStop } from './reconciliation-notices'
import { ITS_PIECE_HAD_ENDED, isANoticeForItsNextInput, isRunnableHeldMessage } from './deliveries'
import { type WordsForTheNextStart, type HostedSession } from './hosted-session'
import { type SessionSlot, onItsWayOut } from './session-slot'
import type { LaunchRegistry } from '../launch-registry'
import type { ServiceStarts } from './service-starts'

type HeldQueueDeps = Pick<RuntimeHostDeps, 'store'>

/** What HeldQueue reaches in RuntimeHost, each read only when called. */
interface HeldQueueHost {
  /** Whether the person paused every conversation: no new turn starts. */
  paused(): boolean
  /** Whether a cut turn of it goes on at Resume, on the program that runs now. */
  keepsATurnForResume(sessionId: string): boolean
  /** Emergency stop is still to close it on its server: words go to its next program. */
  isToBeClosedThere(sessionId: string): boolean
  /** Whether a close is the last thing asked of it, with no words since. */
  wasClosedSinceItsWords(sessionId: string, itAlone?: boolean): boolean
  anEarlierPressIsUnsettled(conversation: string, pressed: PressStamp): boolean
  aContinuationLetGo(conversation: string, noticeId: string, why: NotContinuedBecause): void
  aServiceBrief(session: HostedSession, queued: QueuedMessage): boolean
  compactBeforeTheNextInput(session: HostedSession): void
  flushQueued(session: HostedSession): void
  givenBriefNoticeStillGoes(pieceId: string, noticeId: string): boolean
  howItsQuestionEnded(asker: string, requestId: string): Exclude<RequestState, 'open'> | null
  limitAccountOf(conversation: string, at: number): string | null
  originOf(by: Caller): TurnOrigin | null
  providerFailureNoticeStillGoes(target: string, messageId: string, holder: string): boolean
  publishOurs: SendBlock['publishOurs']
  publishStateIfChanged(session: HostedSession): void
  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage
  retryAskRecording(session: HostedSession, beforeAnotherRow: boolean): boolean
  somethingIsOnItsWayTo(session: HostedSession): boolean
  stateMayHaveMoved(conversation: string): void
  takeQueuedBack(session: HostedSession, queued: QueuedMessage): void
  theOneInItsPlace(sessionId: string): string
  theReachOfACallersWords: ServiceStarts['theReachOfACallersWords']
  theReachOfHeldWords(
    sessionId: string,
    queued: QueuedMessage,
  ): 'reaches' | 'outlived' | 'unknown' | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatItsLimitHolds(
    provider: Provider,
    afterAReopen?: boolean,
    account?: string | null,
  ): string | null
  whatToCallTheConversation(conversation: string): string
  whyItNoLongerGoes(
    sessionId: string,
    queued: QueuedMessage,
  ): { readonly reason: 'retracted' | 'abandoned'; readonly detail: string } | null
  wordsThisAppHolds(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    id?: string,
    left?: WordsForTheNextStart,
  ): { readonly held: QueuedMessage; readonly row: QueuedMessageEvent }
  acceptedWithoutReceipt(): Map<string, Set<string>>
  arrivals(): Map<string, Promise<void>>
  caughtSendsAwaitingAStart(): Map<string, Set<CaughtSendHold>>
  deliveriesInFlight(): WeakMap<HostedSession, Set<Promise<void>>>
  deliveryWaitMs(): number
  heldAtAStop(): Map<string, QueuedMessage[]>
  launches(): LaunchRegistry
  now(): () => number
  slots(): Map<string, SessionSlot>
  startsInFlight(): Map<string, Promise<string>>
  holdsUsageRefusedMail(session: HostedSession): void
  noUsageRefusedMailLeftIn(sessionId: string): void
}

/**
 * The words held for a conversation: queued, taken, joined and ended, when they may go in and why
 * they cannot yet.
 */
export class HeldQueue {
  constructor(
    private readonly readDeps: () => HeldQueueDeps,
    private readonly host: HeldQueueHost,
  ) {}

  private get deps(): HeldQueueDeps {
    return this.readDeps()
  }

  /**
   * # ⛔ The invariant: **a queued message has exactly one ending, and only whoever still HOLDS it
   * may publish one** (234 §1, from `231`).
   *
   * `UnqueuedMessageEvent` states the property in its own first line — *"always emitted, exactly
   * once, for every `message_queued`"* — and three writers can end a queued message: the user
   * ({@link cancelQueuedMessage}), the flush ({@link runFlush}), and teardown
   * ({@link handOnWhatItHeld}). ⚠️ **More take one back through {@link takeQueuedBack}** —
   * `withdraw_task` (429), which refuses while a flush is in flight (`that-work-is-being-sent`),
   * and, since `690`, this app retracting its own notices (R32): ⚠️ **`703`'s later facts** — the
   * giver's question or new brief, a closing, an answer — **take everything but what a flush is
   * handing over** ({@link theNoticesItWillStillRead}), and {@link holdsQueued} asks by identity, so
   * a message being handed over keeps its one ending — ⚑ and one taken back before its flush's
   * handover is left out of that turn (D-027).
   * ⚠️ **Two of them can be inside the same message at once**, because {@link runFlush} suspends
   * three times — the path re-check, the turn gate, and the handover — and the mailbox is a list
   * anybody may move entries out of while it is suspended.
   *
   * ⛔ **Unguarded, the outcome was a transcript holding BOTH `abandoned` and `sent` for one
   * message**, plus a `user_turn` — so `045` opened a turn row for a message the ledger had already
   * accounted for, in the conversation that was at that moment being torn down.
   *
   * ## ⚑ Why this is not `cancelQueuedMessage`'s guard a second time
   *
   * That method REFUSES while a flush is in flight, and it can: a person is standing there to be
   * told *"too late to cancel"*. ⛔ **Finalization cannot refuse** — the session is ending whether or
   * not the flush is mid-handover — so the ending has to be DECIDED rather than deferred.
   *
   * ⚑ **The decision is ownership, and it needs no waiting.** Whoever takes the message out first
   * has taken the ending; everyone else discovers it and publishes nothing. That is safe because the
   * flush's post-handover block is synchronous from `await handle.send` through the last publish, so
   * the two cannot interleave inside it: either teardown got there first and the flush finds the
   * message gone, or the flush got there first and teardown finds nothing to abandon.
   *
   * ⚠️ **What it costs, stated plainly.** An ending that lands inside the handover records
   * `abandoned` for a message that may have reached the provider. That is the honest word —
   * `abandoned` means *"the conversation ended underneath it"*, and it did: on the Close door the
   * provider has ALREADY been stopped by the time this runs (`tearDown` awaits `stopProvider` and
   * the drain before it finalizes), and on the stream-ended door it is stopped moments later. Either
   * way no answer can come back. ⚑ {@link handOnWhatItHeld} says so in `detail`, and it says it only
   * for the window {@link HostedSession.handingOver} names, rather than letting the bare reason
   * imply we know it never left.
   *
   * ⛔ **The alternative was to WAIT for the handover**, which buys a truer word in the common case
   * at the price of a third `closeDrainTimeoutMs` on every teardown and a wedged `send` able to hold
   * the whole quit open.
   */
  holdsQueued(session: HostedSession, queued: QueuedMessage): boolean {
    return session.mailbox.includes(queued)
  }

  takeQueued(session: HostedSession, queued: QueuedMessage): boolean {
    const index = session.mailbox.indexOf(queued)
    if (index === -1) return false
    session.mailbox.splice(index, 1)
    if (
      queued.retryAfterUsageRefusal !== undefined &&
      !session.mailbox.some((message) => message.retryAfterUsageRefusal !== undefined)
    )
      this.host.noUsageRefusedMailLeftIn(session.id)
    return true
  }

  workSetsOffTo(session: HostedSession): { arrived: () => void } {
    let release = (): void => {}
    const onItsWay = new Promise<void>((resolve) => {
      release = resolve
    })
    const inFlight = this.host.deliveriesInFlight().get(session) ?? new Set<Promise<void>>()
    inFlight.add(onItsWay)
    this.host.deliveriesInFlight().set(session, inFlight)
    let arrived = false
    return {
      arrived: () => {
        if (arrived) return
        arrived = true
        inFlight.delete(onItsWay)
        release()
        this.host.stateMayHaveMoved(session.id)
      },
    }
  }

  /**
   * Arming and expiry both use the live session. Ledger-held questions and work can outlive a stop.
   * Provider-held cards, in-flight deliveries and plans still need the running session.
   */
  idleEnoughToStop(conversation: string): boolean {
    if (this.host.startsInFlight().has(conversation) || this.host.arrivals().has(conversation))
      return false
    const slot = this.host.slots().get(conversation)
    if (slot === undefined || slot.session === null || onItsWayOut(slot)) return false
    const session = slot.session
    const planning = session.handle.settings.planMode
    return (
      !somethingRunning(session.background) &&
      !scheduleHeld(session.scheduled) &&
      session.handle.status() === 'idle' &&
      !this.startsATurn(session.id, session.mailbox) &&
      !this.host.somethingIsOnItsWayTo(session) &&
      session.inputsNotYetTaken === 0 &&
      session.holdingQueue === 0 &&
      !this.host.keepsATurnForResume(conversation) &&
      !planning.effective &&
      !planning.requested
    )
  }

  async theWorkOnItsWayTo(session: HostedSession, giveUpAt: number): Promise<void> {
    const onItsWay: Promise<unknown>[] = [...(this.host.deliveriesInFlight().get(session) ?? [])]
    if (session.flushing !== null) onItsWay.push(session.flushing)
    const left = giveUpAt - Date.now()
    if (onItsWay.length === 0 || left <= 0) return
    await withDeadline(Promise.allSettled(onItsWay), left, 'work on its way').catch(() => {
      console.warn(
        `runtime session ${session.id} waited ${this.host.deliveryWaitMs()}ms for work on its way and decided anyway`,
      )
    })
  }

  itTakesAMessageStraightIn(
    session: HostedSession,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
  ): boolean {
    this.host.compactBeforeTheNextInput(session)
    return (
      mode === 'as-it-finds-it' &&
      this.immediateSendCanGo(session) &&
      session.handle.status() === 'idle' &&
      !session.holdingQueue
    )
  }

  /** Read again after preparation: pause, compaction and held words can change during the wait. */
  immediateSendCanGo(session: HostedSession): boolean {
    return (
      !this.host.paused() &&
      !this.host.isToBeClosedThere(session.id) &&
      session.explicitCompaction === undefined &&
      session.compactionWhenIdle === undefined &&
      session.mailbox.every(
        (message) =>
          message.retryAfterUsageRefusal !== undefined || this.startsATurn(session.id, [message]),
      )
    )
  }

  abandonHeldMessage(session: HostedSession, queued: QueuedMessage, said: string): void {
    this.takeQueued(session, queued)
    this.host.publishOurs(session, {
      type: 'message_unqueued',
      messageId: queued.id,
      reason: 'abandoned',
      text: queued.text,
      detail: said,
      ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
      ...queued.authorship,
    })
    this.host.publishStateIfChanged(session)
  }

  /**
   * A person's Stop also ends what the stopped conversation sent to itself: going next, those words
   * would start its work again. What others sent still goes. Under a pause everything held waits for
   * Resume, these words too.
   */
  endItsOwnWordsAfterAStop(session: HostedSession): void {
    if (this.host.paused()) return
    const itsOwn = session.mailbox.filter(
      ({ origin, piece }) =>
        origin?.who === 'a-caller-with-an-id' &&
        origin.caller === session.id &&
        piece === undefined,
    )
    if (itsOwn.length === 0) return
    const { store } = this.deps
    const itsLastStop = () => store.lastAskToStop(session.id, undefined, 'work_interrupted')
    if (!aPersonStoppedIt(store.lastEndedTurn(session.id), itsLastStop)) return
    for (const queued of itsOwn) this.host.takeQueuedBack(session, queued)
  }

  /**
   * A pick was refused: the conversation says so, and a person's words sent after it end here,
   * unsent, since they were meant for what it set. The rest go on what it still runs on.
   */
  aPickWasRefused(
    session: HostedSession,
    { of, pressed }: { readonly of: PickOnItsWay; readonly pressed: PressStamp },
    why: string,
  ): void {
    const press = { pressed, since: pressed.at }
    for (const queued of session.mailbox.filter(aPersonsOwn)) {
      if (heldOrder(press, queued) < 0) this.abandonHeldMessage(session, queued, why)
    }
    this.host.publishOurs(session, {
      type: 'error',
      message: why,
      presentation: { message: `Couldn’t switch the ${of}.` },
      fatal: false,
      wordOf: 'this-app',
    })
  }

  /**
   * Whether held words start a turn. The notice of a background task that ended in a pause starts
   * none for a conversation a person stopped or closed and no words have reached since: it waits
   * for the next input.
   */
  startsATurn(
    sessionId: string,
    held: readonly Parameters<typeof isRunnableHeldMessage>[0][],
  ): boolean {
    const runnable = held.filter(isRunnableHeldMessage)
    const others = runnable.some(
      ({ authorship }) => authorship.appNotice !== 'background-work-that-ended-in-a-pause',
    )
    if (others || runnable.length === 0) return others
    return !this.aPersonEndedItSinceItsWords(sessionId)
  }

  /** Whether a person stopped or closed it, and no words of anybody have reached it since. */
  private aPersonEndedItSinceItsWords(sessionId: string): boolean {
    return (
      noWordsSinceAPersonsStop(this.deps.store, sessionId) ||
      this.host.wasClosedSinceItsWords(sessionId)
    )
  }

  /**
   * Whether a person stopped or closed it alone, not by Stop now or Emergency stop, and nobody has
   * written to it since. `written` is the place in its record of the newest words that wait for it.
   */
  aPersonEndedItAlone(sessionId: string, written: number): boolean {
    return (
      noWordsSinceAPersonsStop(this.deps.store, sessionId, 'of-it-alone', written) ||
      this.host.wasClosedSinceItsWords(sessionId, true)
    )
  }

  goesAlone(session: HostedSession, text: string, from: TurnOrigin | null): boolean {
    return (
      mightBeAPersonsCommand(text, from, PROVIDER_COMMAND_PREFIX[session.provider]) ||
      aPersonsCompaction(text, from) !== null
    )
  }

  letWhatWaitsGo(provider: Provider): void {
    if (this.host.launches().closed) return
    for (const slot of this.host.slots().values()) {
      const session = slot.session
      if (session !== null && session.provider === provider) this.host.flushQueued(session)
    }
  }

  whyItWaitsForItsLimit(sessionId: string, behindAPerson = false): string | null {
    const session = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session ?? null
    if (session === null || session.mailbox.every(aPersonsOwn)) return null
    const limit = this.host.whatItsLimitHolds(
      session.provider,
      false,
      this.host.limitAccountOf(session.id, this.host.now()()),
    )
    const status = session.handle.status()
    const aTurn =
      status === 'working' || status === 'waiting_permission' || session.holdingQueue > 0
    return limit === null || !aTurn || behindAPerson
      ? limit
      : `${limit} It also waits for the turn this conversation is running to end.`
  }

  theTurnItTakes(session: HostedSession, onlyAPersons = false): readonly QueuedMessage[] {
    const taking: QueuedMessage[] = []
    session.passedOverAPress = false
    for (const queued of session.mailbox) {
      if (
        queued.cancelBeforeSend !== undefined ||
        queued.retryAfterUsageRefusal !== undefined ||
        session.refusedUnsent?.has(queued.id) === true ||
        (onlyAPersons && !aPersonsOwn(queued))
      )
        continue
      // Card 743 · a press waits for an earlier press still in its checks; other words go.
      if (
        queued.pressed !== undefined &&
        this.host.anEarlierPressIsUnsettled(session.id, queued.pressed)
      ) {
        session.passedOverAPress = true
        continue
      }
      if (
        this.goesAlone(session, queued.text, queued.origin ?? null) ||
        this.host.aServiceBrief(session, queued) ||
        queued.authorship.movedFrom !== undefined ||
        queued.alone === true
      ) {
        return taking.length === 0 ? [queued] : taking
      }
      taking.push(queued)
      if (taking.length === MAX_TURN_PARTS) break
    }
    return taking
  }

  itJoinsWhatWaits(session: HostedSession, text: string, from: TurnOrigin | null): boolean {
    return (
      session.flushing === null &&
      session.mailbox.length > 0 &&
      session.mailbox.length < MAX_TURN_PARTS &&
      !this.goesAlone(session, text, from) &&
      !session.mailbox.some(
        (queued) =>
          this.goesAlone(session, queued.text, queued.origin ?? null) ||
          this.host.aServiceBrief(session, queued) ||
          queued.authorship.movedFrom !== undefined ||
          queued.alone === true,
      )
    )
  }

  /**
   * Held words that no longer go end here, unsent, saying why — the words and their paths on the
   * row, so a surface can offer them back whole.
   */
  endItUnsent(
    session: HostedSession,
    queued: QueuedMessage,
    why: { readonly reason: 'retracted' | 'abandoned' | 'handover'; readonly detail?: string },
  ): void {
    this.takeQueued(session, queued)
    this.host.publishOurs(session, {
      type: 'message_unqueued',
      messageId: queued.id,
      ...why,
      text: queued.text,
      ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
      ...queued.authorship,
    })
    this.host.theWorldMoved('work')
    this.host.publishStateIfChanged(session)
  }

  /**
   * Whether a caller's words, about to go straight in to `sessionId`, a service, no longer reach it:
   * the piece they carry has ended, or whether they reach it can't be read.
   */
  aCallersWordsNoLongerGoStraightIn(sessionId: string, by: Caller): boolean {
    const from = this.host.originOf(by)
    if (from === null) return false
    const reach = this.host.theReachOfACallersWords(sessionId, { origin: from })
    return reach === 'outlived' || reach === 'unknown'
  }

  aCallersWordsGoNow(session: HostedSession, queued: QueuedMessage): boolean {
    const reach = this.host.theReachOfHeldWords(session.id, queued)
    if (reach === null || reach === 'reaches') return true
    if (reach === 'outlived') this.endItUnsent(session, queued, ITS_PIECE_HAD_ENDED)
    return false
  }

  async readyToGo(
    session: HostedSession,
    queued: QueuedMessage,
  ): Promise<{ readonly paths: HandedPath[] } | null> {
    const itNoLongerGoes =
      thePieceHeldWordsEndWith(queued) === undefined &&
      queued.asks === undefined &&
      queued.unansweredQuestion === undefined &&
      queued.origin?.who !== 'a-caller-with-an-id'
        ? null
        : this.host.whyItNoLongerGoes(session.id, queued)
    if (itNoLongerGoes !== null) {
      this.endItUnsent(session, queued, itNoLongerGoes)
      return null
    }
    let handed: Awaited<ReturnType<typeof prepareHandedFiles>>
    try {
      handed = await prepareHandedFiles(session, queued.attachments)
    } catch (error) {
      handed = { refusal: errorMessage(error) }
    }
    if (!this.holdsQueued(session, queued)) return null
    if ('refusal' in handed) {
      this.abandonHeldMessage(session, queued, handed.refusal)
      return null
    }
    return handed
  }

  handOnWhatItHeld(session: HostedSession): void {
    this.host.retryAskRecording(session, true)
    // A reopen for the tools a person approved that had not happened yet: its words go with what
    // it held, and its next start reads the servers.
    for (const toolsMoved of session.itsToolsMoved ?? []) {
      const { held, row } = this.host.wordsThisAppHolds(
        session.id,
        toolsMoved.reopened,
        TOLD_ABOUT_A_SERVER_REQUEST,
        'notice',
      )
      this.host.publishOurs(session, row)
      session.mailbox.push(held)
    }
    delete session.itsToolsMoved
    const held = session.mailbox.splice(0, session.mailbox.length)
    const waiting: QueuedMessage[] = []
    for (const queued of held) {
      if (queued.moveHandoverStarted) continue
      const cut =
        queued.sendInProgress === true ||
        queued.cancelBeforeSend !== undefined ||
        session.handingOver.includes(queued)
      const aContinuation = queued.authorship.appNotice === 'a-turn-the-app-cut'
      if (!cut && !aContinuation) {
        delete queued.interrupting
        delete queued.alone
        waiting.push(queued)
        continue
      }
      if (aContinuation) {
        this.host.aContinuationLetGo(session.id, queued.id, cut ? 'handover-uncertain' : 'stopped')
      }
      this.host.publishOurs(session, {
        type: 'message_unqueued',
        messageId: queued.id,
        reason: 'abandoned',
        text: queued.text,
        ...(cut
          ? {
              detail: A_STOP_CUT_THE_MESSAGE_GOING_OUT,
            }
          : {}),
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        ...queued.authorship,
      })
    }
    if (waiting.length > 0 && !this.host.launches().closed) {
      this.host
        .heldAtAStop()
        .set(session.id, [...(this.host.heldAtAStop().get(session.id) ?? []), ...waiting])
    }
    if (held.length > 0) this.host.theWorldMoved('work')
  }

  putBackWhatWaitedForThisStart(session: HostedSession): void {
    const handedOn = this.host.heldAtAStop().get(session.id) ?? []
    this.host.heldAtAStop().delete(session.id)
    try {
      // Card 613 — a send caught on its way to the provider goes first: its start holds the rest.
      for (const hold of this.host.caughtSendsAwaitingAStart().get(session.id) ?? []) {
        if (hold.session !== null) continue
        hold.session = session
        session.holdingQueue += 1
      }
      const waiting = this.whatWaitedForThisStart(session, handedOn)
      if (waiting.length === 0) return
      session.mailbox.unshift(...waiting)
      if (waiting.some((message) => message.retryAfterUsageRefusal !== undefined))
        this.host.holdsUsageRefusedMail(session)
      this.host.publishStateIfChanged(session)
      this.host.flushQueued(session)
    } catch (error) {
      console.warn(
        `runtime host could not put back what waited for ${session.id}: ${errorMessage(error)}`,
      )
    }
  }

  admitRecordedMessages(session: HostedSession, ids: ReadonlySet<string>): void {
    const held = new Set([...session.mailbox, ...session.handingOver].map((one) => one.id))
    const waiting = this.whatWaitedForThisStart(session, [], (id) => ids.has(id) && !held.has(id))
    if (waiting.length === 0) return
    session.mailbox.push(...waiting)
    this.host.publishStateIfChanged(session)
    this.host.flushQueued(session)
  }

  whatWaitedForThisStart(
    session: HostedSession,
    handedOn: readonly QueuedMessage[],
    include: (id: string) => boolean = () => true,
  ): QueuedMessage[] {
    const accepted = this.host.acceptedWithoutReceipt().get(session.id)
    let open: readonly WaitingMessage[]
    try {
      open = this.deps.store.messagesWaitingIn(session.id)
    } catch (error) {
      console.warn(
        `runtime host could not read what waits for ${session.id}'s start: ${errorMessage(error)}`,
      )
      return handedOn.filter((one) => !accepted?.has(one.id))
    }
    const inThisRun = new Map(handedOn.map((one) => [one.id, one]))
    const waiting: QueuedMessage[] = []
    for (const row of open) {
      if (!include(row.messageId) || accepted?.has(row.messageId)) continue
      const queued = inThisRun.get(row.messageId) ?? this.host.rebuiltFromItsRow(row)
      if (isANoticeForItsNextInput(queued)) {
        session.noticesForItsNextInput.push(queued)
        continue
      }
      const gone = this.host.whyItNoLongerGoes(session.id, queued)
      if (gone === null) {
        waiting.push(queued)
        continue
      }
      this.host.publishOurs(session, {
        type: 'message_unqueued',
        messageId: queued.id,
        ...gone,
        text: queued.text,
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        ...queued.authorship,
      })
      this.host.theWorldMoved('work')
    }
    return waiting
  }

  whyItNoLongerGoes(
    sessionId: string,
    queued: QueuedMessage,
  ): { readonly reason: 'retracted' | 'abandoned'; readonly detail: string } | null {
    try {
      if (queued.authorship.appNotice === 'a-given-brief-could-not-start') {
        return queued.about !== undefined &&
          this.host.givenBriefNoticeStillGoes(queued.about, queued.id)
          ? null
          : { reason: 'retracted', detail: 'The task no longer needs this start failure notice.' }
      }
      if (queued.authorship.appNotice === 'a-provider-turn-failed') {
        const holder = queued.providerFailureHolder
        return holder !== undefined &&
          this.host.providerFailureNoticeStillGoes(sessionId, queued.id, holder)
          ? null
          : {
              reason: 'retracted',
              detail:
                'The app did not deliver this notice because it could not confirm it was still needed.',
            }
      }
      const itsPiece = thePieceHeldWordsEndWith(queued)
      if (itsPiece !== undefined) {
        const piece = this.deps.store.piecesOwnedBy(sessionId).find((one) => one.piece === itsPiece)
        if (piece === undefined || TASK_IS_OPEN[piece.state]) return null
        return ITS_PIECE_HAD_ENDED
      }
      if (this.host.theReachOfHeldWords(sessionId, queued) === 'outlived')
        return ITS_PIECE_HAD_ENDED
      const question = queued.kind === 'question' ? queued.asks : queued.unansweredQuestion
      if (question !== undefined) {
        const { asker, requestId } = question
        const ended = this.host.howItsQuestionEnded(asker, requestId)
        if (ended === null) return null
        return {
          reason: 'retracted',
          detail: aQuestionNoticeALaterFactRetracted(
            ended,
            this.host.whatToCallTheConversation(asker),
          ),
        }
      }
      const report = queued.kind === 'notice' ? queued.authorship.work : undefined
      if (report !== undefined && !TASK_IS_OPEN[report.state]) return null
      const about =
        queued.authorship.appNotice === 'a-work-wait-needs-attention' ? queued.about : undefined
      const holder =
        report?.owner ?? (about === undefined ? undefined : this.deps.store.workById(about)?.owner)
      if (holder === undefined) return null
      const piece = this.deps.store
        .piecesOwnedBy(holder)
        .find((one) => one.piece === (report?.piece ?? about))
      if (
        piece === undefined ||
        (piece.state !== 'answered' && piece.state !== 'withdrawn' && piece.state !== 'closed')
      ) {
        return null
      }
      return {
        reason: 'retracted',
        detail: aNoticeALaterFactRetracted(
          piece.endedByActor?.who === 'a-person' ? 'taken-back-by-person' : piece.state,
          this.host.whatToCallTheConversation(holder),
        ),
      }
    } catch (error) {
      console.warn(
        `runtime host could not ask whether ${queued.id} is still true: ${errorMessage(error)}`,
      )
      return null
    }
  }
}
