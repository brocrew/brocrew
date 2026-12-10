import { errorMessage } from '@brobot2/runtime/wire-values'
import { SendBlock, type CaughtSendHold } from './send-block'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries } from '../message-records'
import { type Caller } from '../conversation-caller'
import { PROVIDER_COMMAND_PREFIX, withDeadline } from '@brobot2/runtime'
import { type Provider } from '@brobot2/shared'
import { recheckHandedPaths } from '../handed-path'
import type { RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { MAX_TURN_PARTS } from '../../../shared/runtime-ipc'
import type { PressStamp } from '../../../shared/mailbox'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { QueuedMessageEvent, MailboxKind } from '../../../shared/conversation-events'
import type { WaitingMessage } from '../../db/session-store'
import { type TurnOrigin } from '../turn-origin'
import { aPersonsCompaction, mightBeAPersonsCommand } from '../a-command-goes-as-typed'
import { aNoticeALaterFactRetracted, aQuestionNoticeALaterFactRetracted } from '../reply-rails'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import type { RequestState } from '../../../shared/question-contracts'
import { thePieceHeldWordsEndWith } from '../queued-message'
import type { QueuedMessage } from '../queued-message'
import { scheduleHeld, somethingRunning } from '../../../shared/agent-state'
import { type NotContinuedBecause } from '../../turns-the-app-cut-file'
import { TOLD_ABOUT_A_SERVER_REQUEST } from './server-requests'
import { aPersonsOwn } from './whose-words'
import {
  ITS_PIECE_HAD_ENDED,
  isANoticeForItsNextInput,
  isRunnableHeldMessage,
  somethingRunnableIsHeld,
} from './deliveries'
import { type WordsForTheNextStart, type HostedSession } from './hosted-session'
import { type SessionSlot, onItsWayOut } from './session-slot'
import type { AcceptedAskReceipt } from './ask-handoffs'
import type { LaunchRegistry } from '../launch-registry'
import type { ServiceStarts } from './service-starts'

type HeldQueueDeps = Pick<RuntimeHostDeps, 'store'>

/** What HeldQueue reaches in RuntimeHost, each read only when called. */
interface HeldQueueHost {
  /** Whether the person paused every conversation: no new turn starts. */
  paused(): boolean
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
  publishOurs(
    session: HostedSession,
    event: Parameters<SendBlock['publishOurs']>[1],
    at?: number,
    moveHandoff?: object,
    personalHandover?: number,
    askReceipt?: AcceptedAskReceipt,
  ): void
  publishStateIfChanged(session: HostedSession): void
  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage
  retryAskRecording(session: HostedSession, beforeAnotherRow: boolean): boolean
  somethingIsOnItsWayTo(session: HostedSession): boolean
  stateMayHaveMoved(conversation: string): void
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
  usageRefusedMail(): Map<string, Pick<HostedSession, 'provider' | 'profileId' | 'lifeSince'>>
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

  private get acceptedWithoutReceipt(): Map<string, Set<string>> {
    return this.host.acceptedWithoutReceipt()
  }

  private get arrivals(): Map<string, Promise<void>> {
    return this.host.arrivals()
  }

  private get caughtSendsAwaitingAStart(): Map<string, Set<CaughtSendHold>> {
    return this.host.caughtSendsAwaitingAStart()
  }

  private get deliveriesInFlight(): WeakMap<HostedSession, Set<Promise<void>>> {
    return this.host.deliveriesInFlight()
  }

  private get deliveryWaitMs(): number {
    return this.host.deliveryWaitMs()
  }

  private get heldAtAStop(): Map<string, QueuedMessage[]> {
    return this.host.heldAtAStop()
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startsInFlight(): Map<string, Promise<string>> {
    return this.host.startsInFlight()
  }

  private get usageRefusedMail(): Map<
    string,
    Pick<HostedSession, 'provider' | 'profileId' | 'lifeSince'>
  > {
    return this.host.usageRefusedMail()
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
    // ⛔ **Identity, not the id** (394). The mailbox holds several now, and `includes` on the object
    // asks the same question the `===` asked: *is THIS record still the one the mailbox is holding*.
    // ⚠️ Comparing ids instead would answer yes for a message that had been taken out and — on the
    // one path where that matters — a re-queued one with the same id could never exist, which is
    // exactly the kind of *cannot happen today* this guard was written not to rest on.
    return session.mailbox.includes(queued)
  }

  /**
   * ⚑ **Take one message out of the mailbox, whoever got here first** (394).
   *
   * ⛔ **The ownership claim {@link holdsQueued} reads**, extracted because three callers make it and
   * a fourth spelling of `splice` is a fourth place the index can be wrong. It answers whether THIS
   * call was the one that took it, which is what makes an ending decidable without waiting.
   */
  takeQueued(session: HostedSession, queued: QueuedMessage): boolean {
    const index = session.mailbox.indexOf(queued)
    if (index === -1) return false
    session.mailbox.splice(index, 1)
    if (
      queued.retryAfterUsageRefusal !== undefined &&
      !session.mailbox.some((message) => message.retryAfterUsageRefusal !== undefined)
    )
      this.usageRefusedMail.delete(session.id)
    return true
  }

  /**
   * 🔴 **657 · a work message is on its way to this conversation** — registered by
   * `queueMessage`'s idle branch for the length of its handover. See {@link deliveriesInFlight}.
   * ⚑ `arrived` is idempotent, so the branch can settle it early (a lost race) and again in its
   * `finally` without a second waiter ever being released twice.
   */
  workSetsOffTo(session: HostedSession): { arrived: () => void } {
    let release = (): void => {}
    const onItsWay = new Promise<void>((resolve) => {
      release = resolve
    })
    const inFlight = this.deliveriesInFlight.get(session) ?? new Set<Promise<void>>()
    inFlight.add(onItsWay)
    this.deliveriesInFlight.set(session, inFlight)
    let arrived = false
    return {
      arrived: () => {
        if (arrived) return
        arrived = true
        inFlight.delete(onItsWay)
        release()
        // ⚑ **D-018 · a handover that started no turn leaves it idle** — counted again.
        this.host.stateMayHaveMoved(session.id)
      },
    }
  }

  /**
   * Arming and expiry both use the live session. Ledger-held questions and work can outlive a stop.
   * Provider-held cards, in-flight deliveries and plans still need the running session.
   */
  idleEnoughToStop(conversation: string): boolean {
    if (this.startsInFlight.has(conversation) || this.arrivals.has(conversation)) return false
    const slot = this.slots.get(conversation)
    if (slot === undefined || slot.session === null || onItsWayOut(slot)) return false
    const session = slot.session
    const planning = session.handle.settings.planMode
    return (
      !somethingRunning(session.background) &&
      !scheduleHeld(session.scheduled) &&
      session.handle.status() === 'idle' &&
      !somethingRunnableIsHeld(session) &&
      !this.host.somethingIsOnItsWayTo(session) &&
      session.holdingQueue === 0 &&
      !planning.effective &&
      !planning.requested
    )
  }

  /**
   * ⚑ **657 · wait for what is on its way here, until `giveUpAt` at the latest** (standing rule 13).
   * ⛔ The caller loops and re-asks {@link somethingIsOnItsWayTo} synchronously, so a handover that
   * sets off while this one is awaited is waited for too; this only waits.
   */
  async theWorkOnItsWayTo(session: HostedSession, giveUpAt: number): Promise<void> {
    const onItsWay: Promise<unknown>[] = [...(this.deliveriesInFlight.get(session) ?? [])]
    if (session.flushing !== null) onItsWay.push(session.flushing)
    const left = giveUpAt - Date.now()
    if (onItsWay.length === 0 || left <= 0) return
    await withDeadline(Promise.allSettled(onItsWay), left, 'work on its way').catch(() => {
      console.warn(
        `runtime session ${session.id} waited ${this.deliveryWaitMs}ms for work on its way and decided anyway`,
      )
    })
  }

  /**
   * ⚑ **Would a message sent now go straight in, rather than be held?** — `queueAs`'s `idle`, read
   * ONCE there (415), and asked by the wake since `698`.
   *
   * ⛔ **Never on a second attempt** (`657`), which is what stops a lost race recurring, nor for
   * words that join what waits (D-027, {@link itJoinsWhatWaits}); and ⚠️ **never while a person's
   * interrupt-and-send holds the queue** (`670`): an arriving message waits behind the replacement
   * like the queue does.
   */
  itTakesAMessageStraightIn(
    session: HostedSession,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
  ): boolean {
    this.host.compactBeforeTheNextInput(session)
    return (
      mode === 'as-it-finds-it' &&
      !this.host.paused() &&
      session.handle.status() === 'idle' &&
      !session.holdingQueue &&
      session.explicitCompaction === undefined &&
      session.compactionWhenIdle === undefined &&
      session.mailbox.every(
        (message) => message.retryAfterUsageRefusal !== undefined || isRunnableHeldMessage(message),
      )
    )
  }

  /**
   * 🔴 **708 · a held person's command that met its flush with files on it — ENDED, with the
   * sentence** — see {@link ACommandTakesNoAttachments}. ⚑ The vanished-path ending's shape: one
   * `abandoned`, the words and paths on the row so it can offer them back, and the authorship whole.
   * ⚠️ **A person's message carries no task**, so there is no task band to move. ⛔ The caller has
   * already asked {@link holdsQueued}.
   */
  endAHeldCommandThatCarriesFiles(
    session: HostedSession,
    queued: QueuedMessage,
    said: string,
  ): void {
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
   * 🔴 **D-027 · a person's command goes ALONE, as typed** (`R42`; `R59`: a person's `/compact` on
   * an adapter that compacts on request is that request) — so no turn of several carries one.
   *
   * ⚑ **Asked of the words' SHAPE, synchronously**: whatever MIGHT be a person's command on this
   * provider ({@link mightBeAPersonsCommand}) goes alone, and {@link handToProvider} decides there,
   * from the list this life holds, whether it is one. ⚠️ So a person's words that only look like a
   * command go in a turn of their own, as every held message went before D-027, and a list that
   * arrives between the cut and the handover cannot make a message already inside a turn of several
   * into a command.
   */
  goesAlone(session: HostedSession, text: string, from: TurnOrigin | null): boolean {
    return (
      mightBeAPersonsCommand(text, from, PROVIDER_COMMAND_PREFIX[session.provider]) ||
      aPersonsCompaction(text, from) !== null
    )
  }

  /** ⚑ **F074** — each running conversation of this provider is flushed again; ⛔ never while the app quits. */
  letWhatWaitsGo(provider: Provider): void {
    if (this.launches.closed) return
    for (const slot of this.slots.values()) {
      const session = slot.session
      if (session !== null && session.provider === provider) this.host.flushQueued(session)
    }
  }

  /**
   * ⚑ **F074 — why words held for this conversation wait for its provider's usage limit**, in an
   * agent's words — or `null`: they do not. ⚑ For a receipt that says a delivery is held, beside
   * {@link whyItWaitsForItsSignIn}. ⚑ `behindAPerson`: the turn is stopped on a person's answer,
   * which the receipt already says ({@link whyItWaitsForAPerson}), so the turn is not said again.
   */
  whyItWaitsForItsLimit(sessionId: string, behindAPerson = false): string | null {
    const session = this.slots.get(this.host.theOneInItsPlace(sessionId))?.session ?? null
    // ⚑ Only where something the app or an agent sent is held there: a person's own words go.
    if (session === null || session.mailbox.every(aPersonsOwn)) return null
    const limit = this.host.whatItsLimitHolds(
      session.provider,
      false,
      this.host.limitAccountOf(session.id, this.now()),
    )
    // ⚑ **W4.172** — and behind a turn, a card in one, or a person's turn about to replace it, it
    // waits for that too: the receipt says so in place of *"until it is free"*
    // ({@link whyWhatIsHeldWaits}), so it says both.
    const status = session.handle.status()
    const aTurn =
      status === 'working' || status === 'waiting_permission' || session.holdingQueue > 0
    return limit === null || !aTurn || behindAPerson
      ? limit
      : `${limit} It also waits for the turn this conversation is running to end.`
  }

  /**
   * 🔴 **What the next turn delivers**: everything waiting goes together, as one turn,
   * oldest first — every held message up to the first that {@link goesAlone}, and at
   * most {@link MAX_TURN_PARTS}; ⛔ or that one alone, when it is the oldest. ⚑ What is left waits for
   * the end of that turn, in order.
   */
  theTurnItTakes(
    session: HostedSession,
    /**
     * ⚑ **F074 — at its provider's usage limit, a person's own words alone**, in their order: what
     * the app and agents sent waits for the reset ({@link itWaitsForItsLimit}), and a person's
     * words never wait behind it.
     */
    onlyAPersons = false,
  ): readonly QueuedMessage[] {
    const taking: QueuedMessage[] = []
    session.passedOverAPress = false
    for (const queued of session.mailbox) {
      if (queued.retryAfterUsageRefusal !== undefined || (onlyAPersons && !aPersonsOwn(queued)))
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

  /**
   * 🔴 **Do a person's Stop-and-send words go in with what waits?** (Stop-and-send
   * stays for a change that can't wait.) ⚑ Yes when something waits and no flush is
   * already sending it, none of it goes alone, the words do not either ({@link goesAlone}), and the
   * turn has room: they are then its last message, and the one turn delivers everything, oldest
   * first. ⛔ Otherwise they are the replacement, held ahead of what waits (behind a replacement
   * already waiting) and marked to go alone ({@link QueuedMessage.alone}), and what waits follows at
   * that turn's end. ⚑ Asked as the words are held ({@link queueAs}).
   */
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
    why: { readonly reason: 'retracted' | 'abandoned'; readonly detail: string },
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

  /**
   * Whether `queued`, held for `session`, still goes, asked of a caller's words held for a service
   * in the tick their handover begins: words whose piece has ended end unsent, on that reading and
   * no other; words whose reach can't be read stay held, and ask nothing. ⚑ `true` for any other
   * words.
   */
  aCallersWordsGoNow(session: HostedSession, queued: QueuedMessage): boolean {
    const reach = this.host.theReachOfHeldWords(session.id, queued)
    if (reach === null || reach === 'reaches') return true
    if (reach === 'outlived') this.endItUnsent(session, queued, ITS_PIECE_HAD_ENDED)
    return false
  }

  /**
   * ⚑ **One held message, checked for the turn it is about to go in** — its paths as they are now,
   * or `null`: it ended here, or somebody else ended it meanwhile. ⚑ **D-027 · asked of each message
   * a turn takes, and each ends on its own**: the rest go without it.
   */
  async readyToGo(
    session: HostedSession,
    queued: QueuedMessage,
  ): Promise<{ readonly paths: HandedPath[] } | null> {
    // ⛔ **D-016 · a brief or a new brief whose piece has ended is not sent** — the question a start
    // asks ({@link whyItNoLongerGoes}), asked here of a message that carries a piece: its owner can
    // answer the piece in the very turn a new brief of it waits behind, and the words would tell it
    // to finish work its reply already ended. ⚑ An ENDING, not a retry, like the vanished path
    // below, and asked before the first await — for every message of the turn, in the tick
    // {@link runFlush} takes them: from there a take-back or a close refuses while it flushes, and
    // an owner between turns answers nothing. ⚑ **And a question's notice whose question has stopped
    // waiting is not sent** either — the same question, asked of a message that carries one. ⚑ And
    // an agent's words held for a service, once the piece its sender gave that service has ended.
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
    // ⛔ **Re-checked at the flush too** (216 §3). Queuing and sending can be minutes apart, which
    // is the widest version of §3's vanishing case.
    //
    // ⚠️ **A vanished path is an ENDING, not a retry** (review). Inside the `try` below it threw
    // into a `catch` that leaves the message queued for another attempt at the next turn boundary —
    // right for *"not signed in yet"*, wrong for *"the file is gone"*, and the message sat there
    // forever with no event, no error and nobody told. `abandoned` is the reason `077` built for
    // *"the conversation ended underneath it"*, and this is the same fact from a different cause:
    // it never could be sent. The words and the paths ride the event so the surface can offer them
    // back whole, and `detail` carries the true reason, because `abandoned` on its own renders as
    // a sentence about the conversation ending that did not happen here.
    //
    // ⚑ Ahead of the sign-in gate deliberately: this one cannot be retried, so there is nothing to
    // be gained by discovering it second, and it does not throw — a refusal is a value here.
    let handed = await recheckHandedPaths(queued.attachments, session.cwd)
    // A program on a server reads copies there; a file that cannot be copied ends the message
    // unsent with the reason, as a file that is gone does.
    if (!('refusal' in handed) && session.handedOnTheServer !== undefined) {
      try {
        await session.handedOnTheServer.copy(handed.paths)
      } catch (error) {
        handed = { refusal: errorMessage(error) }
      }
    }
    // ⛔ **The queue may have moved while we were asking the filesystem** (found reviewing this
    // diff — the re-check became an AWAIT in 232 §3). ⚠️ **`handOnWhatItHeld` can land inside that
    // window** — a Close, a quit, or a stream that ends — and it publishes `abandoned` and nulls the
    // queue itself. Without this line the refusal below published a SECOND `abandoned` for the same
    // message, after `store.terminate`, and the transcript's fold rendered the one never-sent
    // message twice: once with the wrong cause and once with the right one. ⚑ Returning is the
    // whole fix: whoever moved it has already said so.
    //
    // ⚑ **One of three, and {@link holdsQueued} is the rule all three ask** (234 §1). This was the
    // only suspension point that had it.
    if (!this.holdsQueued(session, queued)) return null
    if ('refusal' in handed) {
      this.takeQueued(session, queued)
      this.host.publishOurs(session, {
        type: 'message_unqueued',
        messageId: queued.id,
        reason: 'abandoned',
        text: queued.text,
        detail: handed.refusal,
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        // ⚑ **406** — see {@link UnqueuedMessageEvent.work}. A window that paged past the queueing
        // rebuilds the row from THIS event, and a rebuild with no subject is drawn as the person's.
        // 🔴 **687 · and the AUTHORSHIP, whole** (R22) — see {@link UnqueuedMessageEvent.attribution}.
        // ⛔ `413` took `attribution` off here (*"nothing was sent, so there is no turn to author"*),
        // and a cancelled go-ahead — whose authorship IS `attribution` — rebuilt as the person's.
        ...queued.authorship,
      })
      this.host.publishStateIfChanged(session)
      return null
    }
    return handed
  }

  /**
   * ⚑ **D-017 · R3 — what a stopped conversation held is handed on, never ended** (077's acceptance 5
   * kept: every held message gets exactly one ending, and here it is the one it is sent with).
   *
   * ⚑ **The held messages wait for its next start, in order, with their authorship**: a stop other
   * than a quit starts it again at once ({@link heldAtAStop}, then {@link runFinalize}); at a quit
   * their `message_queued` rows stay open and its next start takes them back
   * ({@link putBackWhatWaitedForThisStart}). Nothing is written for them now.
   *
   * ⛔ **Only a message caught mid-handover ends here** — `abandoned`, with the one sentence that is
   * true of it: it may have reached the agent, and nothing can come back either way. ⚠️ **Compared
   * per entry** (394): the messages mid-handover are one turn's (D-027).
   *
   * ⚠️ **The array is emptied FIRST and then walked**, so `publishOurs` — which appends, and can
   * reach a great deal of this file — cannot see a half-emptied mailbox, and a re-entrant teardown
   * finds nothing left to hand on.
   */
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
      const cut = session.handingOver.includes(queued)
      // ⚑ A continuation of a cut turn belongs to this life alone ({@link continueOnItsLife}): it is
      // ended here, and never starts the conversation again.
      const aContinuation = queued.authorship.appNotice === 'a-turn-the-app-cut'
      if (!cut && !aContinuation) {
        // ⚑ A stop asked for it was this life's; the next start owes it no such sentence, and it goes
        // with what waited for that start.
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
              detail:
                'the conversation stopped while this message was already being sent, so it may ' +
                'have reached the agent — nothing can come back either way',
            }
          : {}),
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        // ⚑ **687 · the AUTHORSHIP, whole** (R22) — see {@link UnqueuedMessageEvent.attribution}.
        ...queued.authorship,
      })
    }
    if (waiting.length > 0 && !this.launches.closed) {
      this.heldAtAStop.set(session.id, [...(this.heldAtAStop.get(session.id) ?? []), ...waiting])
    }
    if (held.length > 0) this.host.theWorldMoved('work')
  }

  /**
   * ⚑ **D-017 · R3 — the messages that waited for this start go first**, in the order they were
   * held: every `message_queued` in its ledger that still has no ending
   * ({@link SessionStore.messagesWaitingIn}) — ⚑ **at every start, however it stopped**: a quit, a
   * stop in this run, a person's End of one a quit left open, or words held for it while nothing ran
   * ({@link holdUntilItStarts}). ⚑ Each is the entry a stop in this run handed on
   * ({@link heldAtAStop}) where there is one, else rebuilt from its row — the same id, words,
   * attachments, authorship and task, and the sender their authorship names.
   *
   * ⛔ **What is no longer true is not sent** ({@link whyItNoLongerGoes}): a message taken back while
   * it waited already has its ending, so it is not among them; and one whose work has ended since —
   * a brief of work that ended, or a notice that the work is not being driven when it has since been
   * answered, withdrawn or closed — is ended here, in words, instead of being sent.
   */
  putBackWhatWaitedForThisStart(session: HostedSession): void {
    const handedOn = this.heldAtAStop.get(session.id) ?? []
    this.heldAtAStop.delete(session.id)
    try {
      // Card 613 — a send caught on its way to the provider goes first: its start holds the rest.
      for (const hold of this.caughtSendsAwaitingAStart.get(session.id) ?? []) {
        if (hold.session !== null) continue
        hold.session = session
        session.holdingQueue += 1
      }
      const waiting = this.whatWaitedForThisStart(session, handedOn)
      if (waiting.length === 0) return
      session.mailbox.unshift(...waiting)
      if (waiting.some((message) => message.retryAfterUsageRefusal !== undefined))
        this.usageRefusedMail.set(session.id, {
          provider: session.provider,
          profileId: session.profileId,
          lifeSince: session.lifeSince,
        })
      this.host.publishStateIfChanged(session)
      this.host.flushQueued(session)
    } catch (error) {
      console.warn(
        `runtime host could not put back what waited for ${session.id}: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * ⚑ **D-017 · R3** — {@link putBackWhatWaitedForThisStart}'s list, with the ending written for
   * each one that is no longer true. ⚠️ A ledger that cannot be read hands on what this run holds.
   */
  whatWaitedForThisStart(
    session: HostedSession,
    handedOn: readonly QueuedMessage[],
  ): QueuedMessage[] {
    const accepted = this.acceptedWithoutReceipt.get(session.id)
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
      if (accepted?.has(row.messageId)) continue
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

  /**
   * ⚑ **D-017 · R3 — why a message that waited for this start is no longer to be sent**, or `null`.
   *
   * ⚑ **A brief or a new brief whose piece has ended some other way than a take-back or a close**
   * — each ends every held message carrying the piece in the same step, so their briefs never wait
   * here; ⚑ its owner's reply does not, so this is asked at a flush too, of a message that carries a
   * piece ({@link runFlush}). ⚑ **A question's notice, when that question has stopped waiting** —
   * answered, declined, withdrawn or ended some other way since it was held: its words would tell
   * the reader to answer a question that is over (`retracted`, with why), asked at a flush too.
   * ⚑ **A notice that a piece of work is still open and not driven, when
   * that work has since been answered, withdrawn or closed** — the 703 take-back, reached at the
   * start when it could not reach the message while it waited (`retracted`, with its words).
   * ⚠️ A reply, and every notice whose report already says the work is closed, is true whatever
   * came after, and goes.
   */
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
      // ⛔ At a service, a caller's words go only while the piece it gave is the one the service is
      // on: held past that piece's end, they would reach the next caller's. ⚑ Words whose reach
      // can't be read are not ended here, and no flush takes them while it can't
      // ({@link aCallersWordsWaitForItsQueue}), asked in the same stretch as this, with nothing
      // awaited between.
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
      // ⚠️ A read that fails sends it: saying a true thing late beats losing it.
      console.warn(
        `runtime host could not ask whether ${queued.id} is still true: ${errorMessage(error)}`,
      )
      return null
    }
  }
}
