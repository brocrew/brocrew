import type { QueuedMessage } from '../queued-message'
import { sessionSignInKey } from './sign-ins'
import type { AskHandoffInput } from '../../../shared/ask-delivery-contracts'
import type { HostedSession, ProviderHandover } from './hosted-session'
import type {
  UnqueuedMessageEvent,
  MailboxKind,
  TranscriptEvent,
  MessageSentEvent,
  UserDecisionEvent,
  QueuedMessageEvent,
  UserCommandEvent,
  MemoryNoteEvent,
  MemoryLoadedEvent,
  PendingCompactionEvent,
  McpServerRequestedEvent,
  StopUnansweredEvent,
  ToolRefusedEvent,
  ReplyUndeliveredEvent,
  ReopenedEvent,
  LaunchedEvent,
  ReplacesEvent,
  ReplacedByEvent,
  RestoredFromTheArchiveEvent,
} from '../../../shared/conversation-events'
import {
  type RuntimeEventMessage,
  type ResumedSession,
  type QueueOutcome,
  type WordsKeptForItsStart,
  theMessagesOf,
} from '../../../shared/runtime-ipc'
import {
  type RuntimeEventSink,
  type Caller,
  theSurfaceAsking,
  aPersonIsAsking,
} from '../conversation-caller'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { FactsAQueueCarries, TurnFacts, ThePieceATurnCarries } from '../message-records'
import type {
  AgentMessageKind,
  WorkRepliedEvent,
  WorkTakenBackEvent,
  WorkRetitledEvent,
  WorkStatusSetEvent,
  WorkRebriefedEvent,
  WorkClosedEvent,
  WorkSentEvent,
  WorkInterruptedEvent,
  WorkStallTold,
} from '../../../shared/task-contracts'
import type { SessionSlot } from './session-slot'
import {
  type WhatTheGateIsAsked,
  type WhatTheGateDecided,
  WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
  whoseWordsTheseAre,
  grantOf,
} from './whose-words'
import type { TurnOrigin, AStopAskedFor } from '../turn-origin'
import type { Provider } from '@brobot2/shared'
import type { UserTurnEvent } from '../../../shared/human-answer-contracts'
import type { SessionStore } from '../../db/session-store'
import {
  AStartAfterItsWordsWereKept,
  isRunnableHeldMessage,
  ItStoppedUnderTheDelivery,
} from './deliveries'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { recheckHandedPaths } from '../handed-path'
import { StoppedBeforeSend, TurnInProgress } from '@brobot2/runtime'
import type { ToolName } from '../tool-families/catalog'
import type { RefusalFacts } from '../../../shared/refusals'
import type {
  WorkReconciliationEvent,
  ProviderFailureReconciliationEvent,
  WorkRecoveryEvent,
} from '../../../shared/reconciliation-contracts'
import type {
  ConversationTitledEvent,
  CurrentRulesSetEvent,
} from '../../../shared/conversation-title'
import type {
  RequestRoutedEvent,
  QuestionAskedEvent,
  RequestInterruptedEvent,
  QuestionWithdrawnEvent,
  RequestEscalatedEvent,
  QuestionRecipientEndedEvent,
  QuestionEndedWithItsPieceEvent,
} from '../../../shared/question-contracts'
import { noteNamesIn } from '../memory-notes'
import { theDriveOfTheTurn } from '../../../shared/piece-fold'
import { aPersonsOwnWords } from '../../../shared/a-persons-own-words'
import { LEADS_OPEN_WITH } from '../codex-lead'
import { RecordWriteFailed } from '../record-write'
import type { AcceptedAskReceipt, RecordedAskAttempt } from './ask-handoffs'

/** Card 613 — one caught send's hold on the queue of the start it waits for, once that start came. */
export interface CaughtSendHold {
  session: HostedSession | null
}

/** Live state and operations borrowed from RuntimeHost for sends and their ledger rows. */
interface SendBlockHost {
  takesADeliveryNow(sessionId: string): boolean
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  sendAs: SendBlock['sendAs']
  keepThenStart(
    address: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    straightIn: (to: string) => Promise<QueueOutcome>,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome>
  requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession
  sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession
  assertCanTakeTurn(
    session: HostedSession,
    verb: 'send' | 'queue',
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided>
  originOf(by: Caller): TurnOrigin | null
  itStoppedUnder(session: HostedSession): boolean
  readonly homeCopies: ReadonlyMap<Provider, ReadonlyMap<string, { readonly state: string }>>
  aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean
  queueAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: TurnFacts,
    says: AgentMessageKind | null,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
    onAStop?: (to: string) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome>
  thePieceTheseWordsDrive(recipient: string, facts: TurnFacts): string | null
  readonly profileOf: (conversation: string) => string | null
  originalAskPart({ asks }: Pick<TurnFacts, 'asks'>): Pick<UserTurnEvent, 'originalOpening'>
  beginImmediateMoveHandoff(session: HostedSession, by: Caller, turn: UserTurnEvent): object
  forgetReplyHandoff(handoff: object): void
  closeOffersForRecordedHandoff(session: HostedSession, handoff?: object): void
  aCallersWordsNoLongerGoStraightIn(sessionId: string, by: Caller): boolean
  compactBeforeTheNextInput(session: HostedSession): void
  readonly pendingAskRecording: WeakMap<HostedSession, { retry: () => void; release: () => void }>
  beginAskHandoff(session: HostedSession, originals: readonly AskHandoffInput[]): RecordedAskAttempt
  handToProvider(
    session: HostedSession,
    text: string,
    handed: readonly HandedPath[],
    handing: ThePieceATurnCarries | null,
    drives: string | null,
    about: string | null,
    from: TurnOrigin | null,
    authorship: Pick<
      UserTurnEvent,
      'attribution' | 'work' | 'relayedFrom' | 'appNotice' | 'movedFrom' | 'says'
    >,
    decided?: WhatTheGateDecided,
    interrupting?: AStopAskedFor,
  ): ProviderHandover
  settleUnacceptedAsk(
    session: HostedSession,
    attempt: RecordedAskAttempt | undefined,
    error: unknown,
  ): void
  publishStateIfChanged(session: HostedSession): void
  publishOurs: SendBlock['publishOurs']
  theInputsOf(piece: string): readonly { readonly resource: string; readonly name: string }[]
  readonly deps: { readonly store: Pick<SessionStore, 'pieceOfItsChainHeldBy' | 'resourcesOf'> }
  readonly slots: ReadonlyMap<string, SessionSlot>
  readonly caughtSendsAwaitingAStart: Map<string, Set<CaughtSendHold>>
  deliverWhenItRuns<T>(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    _says: AgentMessageKind | null,
    deliver: (to: string) => Promise<T>,
    messageAct?: string,
  ): Promise<T>
  stateMayHaveMoved(conversation: string): void
  flushQueued(session: HostedSession): void
  readonly aTurnWentIn: WeakSet<HostedSession>
  now(): number
  theWordsHandedOverFor(session: HostedSession, words: readonly string[]): { sent?: string }
  publishRecordedOurs(
    session: HostedSession,
    written: RuntimeEventMessage,
    moveHandoff?: object,
    personalHandover?: number,
  ): void
  recordOurs(
    session: HostedSession,
    event: Parameters<SendBlock['publishOurs']>[1],
    at?: number,
  ): RuntimeEventMessage
  recordAcceptedAsk(
    session: HostedSession,
    event: TranscriptEvent,
    receipt: AcceptedAskReceipt,
  ): { turn: RuntimeEventMessage; endings: readonly RuntimeEventMessage[] } | null
}

export class SendBlock {
  constructor(private readonly host: SendBlockHost) {}

  /**
   * ⛔ **`attachments` are PATHS, and this is the only place they become words** (216).
   *
   * Pass attachment paths in the one text string for the agent to read with its own tools. At the provider pin, a Codex `mention` contributes no model content and Claude's SDK has no local-path block. `SessionHandle.send`'s second argument records authorship and carries no path.
   *
   * ⚠️ **Two different strings leave this method, deliberately.** The provider gets
   * `messageWithHandedPaths(text, paths)` — the person's words plus a labelled block. The LEDGER
   * gets `{ text, attachments }`, with the person's words alone in `text`. Storing the composed
   * string as their turn is `214`'s defect arriving from the other end: the transcript would render
   * BroBot's sentence as something they typed, permanently, with nothing to tell the two apart.
   *
   * ⛔ **Re-checked here, not trusted from the renderer.** `kind` and `outsideCwd` arriving on the
   * wire are a caption main wrote at choose-time; the filesystem is asked again. That also answers
   * §3's vanishing case — a path that has moved since it was attached refuses the send by name,
   * before the turn is spent, with the message still in the box.
   *
   * ## 🔴 670 · a send that loses the race is HELD, as an agent's is
   *
   * ⛔ **The person reads the conversation idle, and another sender's turn can open before these
   * words reach the provider**: a reply, a `message_agent`, a notice. The adapter then refuses with
   * {@link TurnInProgress}, before anything was handed over. ⚑ **So the words go through
   * {@link queueAs} as a second attempt**, exactly as `657` made every agent and app door do: held
   * and sent when that turn ends, or refused by whichever rail is true then. The person sees a
   * queued message, never the adapter's sentence. ⚠️ **They are still the person's when they
   * flush**: the held message carries this caller's origin, so the provider is told a person typed
   * them, and the attachment rule is asked again of what goes out then.
   */
  send(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
    /**
     * 🔴 **Everything about this turn that is not its words** (414) — see {@link TurnFacts}.
     *
     * ⛔ **One object rather than three trailing optionals, and that is the whole point.** `406`
     * added `report`, `412` added a task id and `413` added a carried-for conversation; the last
     * two are both `string | undefined` in the same position, so a call site that passed one where
     * it meant the other would COMPILE. ⚑ Named fields cannot be swapped by accident.
     *
     * ⛔ **670 · minus the task, as {@link queueMessage}'s are.** A lost race makes these the held
     * message's facts, and a hold mints its own task or none. Only {@link queueAs} ever named one
     * here, and it now calls {@link sendAs} directly.
     */
    facts: FactsAQueueCarries = {},
  ): Promise<WordsKeptForItsStart | void> {
    // ⚠️ **Not `async`**, for {@link queueMessage}'s timing reason: an `async` wrapper would resolve
    // a few microtasks after the body does, and callers look at the conversation the moment it does.
    // ⚑ **Card 103 — one that cannot take it this instant is started for them**: the words are kept
    // first, then it starts in the person's window (R5) ({@link keepThenStart}).
    let now: boolean
    try {
      now = this.host.takesADeliveryNow(sessionId)
      if (now) this.host.aPersonsWindowTakesIt(sessionId, theSurfaceAsking(by))
    } catch (error) {
      return Promise.reject(error)
    }
    // ⚑ **D-017 · R1** — straight in; a stop under it is waited out and it is started again.
    if (now) {
      return this.host.sendAs(sessionId, text, by, attachments, {
        facts,
        ifItLosesTheRace: 'hold-it',
        onAStop: 'start-it-again',
      })
    }
    const straightIn = (to: string): Promise<QueueOutcome> =>
      this.host
        .sendAs(to, text, by, attachments, { facts, ifItLosesTheRace: 'hold-it' })
        .then(() => ({
          outcome: 'sent',
        }))
    // ⚑ A start that fails leaves the words kept, the one copy, and the caller is told why.
    return this.host
      .keepThenStart(
        sessionId,
        text,
        by,
        attachments,
        'work',
        facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        straightIn,
      )
      .then(
        () => undefined,
        (thrown: unknown) => this.whatAFailedStartKept(thrown),
      )
  }

  /**
   * Card 103 · a person's words kept before a start that failed: the one copy, and the start's own
   * reason for the window's failure line. ⛔ Anything else is rethrown as it came.
   */
  private whatAFailedStartKept(thrown: unknown): WordsKeptForItsStart {
    if (!(thrown instanceof AStartAfterItsWordsWereKept)) throw thrown
    return { kept: { messageId: thrown.messageId, why: errorMessage(thrown.failed) } }
  }

  /**
   * ⚑ **{@link send}'s body, and the one fact only a private caller may state** (670): what to do
   * when another turn wins the handover.
   *
   * ⛔ **{@link queueAs} passes `'pass-it-on'`**, because it holds a lost race itself: it must hold
   * the words with its own `kind`, `says` and piece, and tell its caller `queued` and not `sent`.
   * ⚑ The type ties a piece to that arm: a caller that gives one cannot ask for a hold here.
   */
  async sendAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    how: (
      | { readonly facts: FactsAQueueCarries; readonly ifItLosesTheRace: 'hold-it' }
      | {
          readonly facts: TurnFacts
          readonly ifItLosesTheRace: 'pass-it-on'
          /**
           * 🔴 **687 · what the caller said these words are** — `queueAs`'s own `says`, for
           * {@link whoseWordsTheseAre}; ⚑ `null` for a brief `give_work` sends, which says what it
           * is by the piece it gives. ⛔ On this arm only: {@link queueAs} is the one caller that
           * holds a declaration, exactly as it is the one that holds a piece.
           */
          readonly says: AgentMessageKind | null
          readonly messageToHold?: (
            authorship: QueuedMessage['authorship'],
            drives: string | null,
          ) => QueuedMessage
        }
    ) & {
      /**
       * ⚑ **D-017 · R1 — the conversation stops under the delivery before its words are handed
       * over**: `'start-it-again'` — only a delivery that went straight in — waits out the stop and
       * starts it like any stopped recipient ({@link deliverWhenItRuns}); *still closing* is never
       * the answer. ⛔ Absent inside that chain, which a second entry would wait on for ever.
       */
      readonly onAStop?: 'start-it-again'
    },
  ): Promise<WordsKeptForItsStart | void> {
    const { facts } = how
    // A message uses the same reach check as queueAs. Give already resolved its recipient.
    // 🔴 **708 · the turn gate is handed the SAME `this.originOf(by)` as the handover further down**
    // — it refuses the command {@link handToProvider} would send bare, so both ask about one sender.
    // ⚠️ Spelled at both call sites rather than hoisted, because `the-origin-a-model-is-told.test.ts`
    // §6 reads the HANDOVER's origin off its call; the gate's is spelled the same for symmetry.
    const session =
      facts.giving === undefined
        ? this.host.requireToMessage(sessionId, by, facts.messageAct)
        : this.host.sessionFor(sessionId, () => {})
    // ⚑ **D-017 · R1** — a stop that lands in the gate's awaits is waited out and the words go after
    // the start ({@link aDeliveryAStopCaught}), never refused *still closing*.
    let handed: Awaited<ReturnType<typeof recheckHandedPaths>>
    try {
      await this.host.assertCanTakeTurn(session, 'send', {
        text,
        attached: attachments.length,
        from: this.host.originOf(by),
      })
      handed = await recheckHandedPaths(attachments, session.cwd)
    } catch (error) {
      if (
        how.onAStop === 'start-it-again' &&
        !(error instanceof StoppedBeforeSend) &&
        this.host.itStoppedUnder(session)
      ) {
        return this.aDeliveryAStopCaught(sessionId, text, by, attachments, how)
      }
      // ⚑ A person's own words on a sign-in that moved are the press its reopen asks for: held, and
      // they go first when it reopens on the current one ({@link reopenForWhatWaits}).
      if (
        how.ifItLosesTheRace === 'hold-it' &&
        (aPersonIsAsking(by) ||
          this.host.homeCopies.get(session.provider)?.get(sessionSignInKey(session))?.state ===
            'pending') &&
        this.host.aReopenCarriesIt(error, by, session)
      ) {
        await this.host.queueAs(
          sessionId,
          text,
          by,
          attachments,
          'work',
          how.facts,
          WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
          'after-a-lost-race',
        )
        return
      }
      throw error
    }
    if ('refusal' in handed) throw new Error(handed.refusal)
    // 🔴 **657 · the row is BUILT before the handover and published after it** (`650` F5).
    // ⛔ Its authorship reads the caller's identity row, and that read used to run after the words
    // had left — so a read that failed there reached `message_agent` as *"the message was not
    // queued"* about a turn the provider was already answering. ⚑ Built here, a failed read throws
    // while that sentence is still true; nothing between here and the publish can change the row it
    // reads, and the publish stays after the handover, where `234` §1 puts it.
    // ⚑ **687 · what the caller said these words are** (`678` H1) — only {@link queueAs} holds a
    // declaration, and it hands one over on the arm that is its own.
    const declared = how.ifItLosesTheRace === 'pass-it-on' ? (how.says ?? undefined) : undefined
    // ⚑ **D-016 · the piece these words deliver** — a brief gives it, a new brief names it again.
    const handing = this.thePieceItCarries(facts)
    // ⚑ **D-016 · commit 6 · R4 — and the piece of this conversation's they drive**, when they name one.
    const drives = this.host.thePieceTheseWordsDrive(sessionId, facts)
    const authorship = whoseWordsTheseAre(by, this.host.profileOf, facts, declared)
    const turn: UserTurnEvent = {
      type: 'user_turn',
      text,
      // Spread rather than assigned, so an ordinary turn carries no such key at all — the same rule
      // `attribution` follows two fields up, and what keeps the ledger's ordinary shape unchanged.
      ...(handed.paths.length > 0 ? { attachments: handed.paths } : {}),
      // 🔴 **The authorship and the subject in ONE spread, so nothing can write one without the
      // other** (406). ⛔ A turn carrying `work` and no `attribution` would render as the person's
      // own bubble with the facts attached — `214`'s defect wearing a payload — and a turn carrying
      // `attribution` and no `work` would render as the go-ahead's continuation.
      // ⚑ **413 moved the writer OUT of this expression and into {@link whoseWordsTheseAre}**, so
      // the other three doors write the same three keys the same way and a new one cannot ship
      // unmarked. `406`'s property is unchanged: it is still one spread.
      ...authorship,
      ...this.host.originalAskPart(facts),
      // 🔴 **671 · and the piece these words GIVE, when they are a brief** (`658` G2; a piece since
      // D-016), **or give a new brief** — see {@link UserTurnEvent.piece}, which is how the owner
      // reads either as its giver's. ⛔ Beside the authorship and never inside it:
      // {@link whoseWordsTheseAre} takes a `Pick` that leaves both out on purpose, because *what
      // work a turn hands over* says nothing about whose words they are.
      ...(handing === null ? {} : { piece: handing.piece, label: handing.label }),
      // ⚑ **D-016 · commit 6 · R4** — see {@link UserTurnEvent.drives}. ⛔ Absent beside a piece.
      ...(drives === null ? {} : { drives }),
    }
    // 🔴 **F088 · and the piece an agent's note or follow-up names**, for its sender line — see
    // {@link queueAs}, whose held branch keeps the same.
    const about =
      this.host.originOf(by)?.who === 'a-caller-with-an-id'
        ? (facts.aboutPiece?.piece ?? null)
        : null
    const moveHandoff = this.host.beginImmediateMoveHandoff(session, by, turn)
    const personalWorkTurnBefore = session.personalWorkTurn
    const personalHandover = session.personalHandover + 1
    let askAttempt: RecordedAskAttempt | undefined
    let handover: ProviderHandover
    let usageRefusableInput: readonly QueuedMessage[] | undefined
    try {
      // ⛔ A caller's words go straight in to a service only while it is still on that caller's
      // piece, asked again after the gate's waits, in the tick they are handed over: else they lose
      // the race, and the queue door asks them again ({@link aCallersWordsGoNow}).
      if (
        facts.messageAct === undefined &&
        this.host.aCallersWordsNoLongerGoStraightIn(sessionId, by)
      ) {
        throw new TurnInProgress()
      }
      // Held words that wait for the next input go with these: they are held, and the flush carries both.
      this.host.compactBeforeTheNextInput(session)
      if (
        session.explicitCompaction !== undefined ||
        session.compactionWhenIdle !== undefined ||
        !session.mailbox.every(
          (message) =>
            message.retryAfterUsageRefusal !== undefined || isRunnableHeldMessage(message),
        )
      )
        throw new TurnInProgress()
      this.host.pendingAskRecording.get(session)?.retry()
      if (turn.originalOpening !== undefined) {
        askAttempt = this.host.beginAskHandoff(session, [
          { opening: turn.originalOpening, inputIndex: 0 },
        ])
        turn.askHandoffAttempt = askAttempt.reference
      }
      if (
        how.ifItLosesTheRace === 'pass-it-on' &&
        how.messageToHold !== undefined &&
        this.host.originOf(by)?.who !== 'a-person'
      ) {
        usageRefusableInput = [how.messageToHold(authorship, drives)]
        session.usageRefusableInput = usageRefusableInput
      }
      handover = this.host.handToProvider(
        session,
        text,
        handed.paths,
        handing,
        drives,
        about,
        this.host.originOf(by),
        turn,
      )
      await handover.accepted
    } catch (error) {
      if (session.usageRefusableInput === usageRefusableInput) delete session.usageRefusableInput
      this.host.settleUnacceptedAsk(session, askAttempt, error)
      if (error instanceof TurnInProgress && session.personalHandover === personalHandover)
        session.personalWorkTurn = personalWorkTurnBefore
      if (session.moveRequestHandoff === moveHandoff) session.moveRequestRowPending = false
      this.host.forgetReplyHandoff(moveHandoff)
      // 🔴 **670 · a lost race, held** — see {@link send}. ⛔ **By CLASS, never by text**, and only
      // that class: every other throw is a real failure and still is one. ⚑ The ORIGINAL paths go
      // back in, because the hold checks them again against the disk as it is then.
      // ⚑ **D-017 · R1 — the conversation stopped under the handover**: waited out and started again.
      if (
        how.onAStop === 'start-it-again' &&
        !(error instanceof TurnInProgress) &&
        !(error instanceof StoppedBeforeSend) &&
        this.host.itStoppedUnder(session)
      ) {
        return this.aDeliveryAStopCaught(sessionId, text, by, attachments, how)
      }
      if (how.ifItLosesTheRace === 'pass-it-on' || !(error instanceof TurnInProgress)) throw error
      // ⚑ **Card 103** — and a stop under the hold keeps the same words, then starts it again.
      const again = (address: string): Promise<QueueOutcome> =>
        this.host.keepThenStart(
          address,
          text,
          by,
          attachments,
          'work',
          how.facts,
          WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
          (to) =>
            this.host.queueAs(
              to,
              text,
              by,
              attachments,
              'work',
              how.facts,
              WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
              'as-it-finds-it',
            ),
        )
      try {
        await this.host.queueAs(
          sessionId,
          text,
          by,
          attachments,
          'work',
          how.facts,
          WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
          'after-a-lost-race',
          how.onAStop === undefined ? undefined : again,
        )
      } catch (thrown) {
        return this.whatAFailedStartKept(thrown)
      }
      return
    }
    // A turn is where a queued mode change is adopted (034), so this is where the header can stop
    // saying "from your next message" and start saying what the session is now doing.
    const askReceipt =
      askAttempt === undefined
        ? undefined
        : {
            attempt: askAttempt,
            afterCommit: (endings: readonly RuntimeEventMessage[] | null) => {
              if (endings !== null) this.host.publishStateIfChanged(session)
            },
            noteInputRecorded: () => handover.noteInputRecorded?.(),
          }
    if (askReceipt === undefined) this.host.publishStateIfChanged(session)
    try {
      this.host.publishOurs(session, turn, undefined, moveHandoff, personalHandover, askReceipt)
    } catch (error) {
      this.host.forgetReplyHandoff(moveHandoff)
      // The provider has the words: a turn record that could not be saved is that record's
      // failure, already shown by the write, and never words that did not go.
      if (!(error instanceof RecordWriteFailed)) throw error
      return
    }
    if (askReceipt === undefined) handover.noteInputRecorded?.()
  }

  /**
   * ⚑ **D-016 · the piece a turn delivers, from its facts** — the give's own, with the inputs it
   * hands over (no row holds them yet on the idle branch), or the piece a new brief names, with its
   * inputs as they stand now. `null` for every other turn.
   */
  private thePieceItCarries(facts: TurnFacts): ThePieceATurnCarries | null {
    const { giving, rebriefing } = facts
    if (giving !== undefined) {
      const { piece, label, title, inputs, definitionOfDone } = giving
      return {
        piece,
        label,
        title,
        definitionOfDone,
        as: 'given',
        inputs,
        ...grantOf(giving.givenFolder),
      }
    }
    if (rebriefing === undefined) return null
    return { ...rebriefing, as: 'rebriefed', inputs: this.host.theInputsOf(rebriefing.piece) }
  }

  /**
   * 🔴 **D-016 · commit 6 · R4 — the piece of the RECIPIENT's these words drive**: the piece they name
   * when the recipient holds it, else the recipient's piece it hangs under — a child's reply, a stall
   * notice about it and its question reach their giver this way — else the piece named, which the
   * recipient's ledger holds no row for, so the turn drives nothing there. `null` when they name none
   * — they drive every open piece — and for a brief or a new brief, whose turn names its piece
   * already ({@link UserTurnEvent.piece}).
   */
  thePieceTheseWordsDrive(recipient: string, facts: TurnFacts): string | null {
    if (facts.giving !== undefined || facts.rebriefing !== undefined) return null
    const named = facts.report?.piece ?? facts.aboutPiece?.piece ?? null
    if (named === null) return null
    return this.host.deps.store.pieceOfItsChainHeldBy(named, recipient) ?? named
  }

  /** ⚑ **D-016 · a piece's inputs, by id and name** — what its giver handed over, oldest first. */
  theInputsOf(piece: string): readonly { readonly resource: string; readonly name: string }[] {
    return this.host.deps.store
      .resourcesOf(piece)
      .filter((one) => one.role === 'input')
      .map((one) => ({ resource: one.resource, name: one.name }))
  }

  /**
   * ⚑ **D-017 · R1 — did the conversation a delivery went straight into stop under it?** On its way
   * out, its provider ended, or its slot is no longer this session's.
   */
  itStoppedUnder(session: HostedSession): boolean {
    if (
      session.closing !== null ||
      session.finalizing !== null ||
      session.handle.isRetiring?.() === true
    )
      return true
    const status = session.handle.status()
    return (
      status === 'ended' ||
      status === 'errored' ||
      this.host.slots.get(session.id)?.session !== session
    )
  }

  /**
   * ⚑ **D-017 · R1 — {@link sendAs}' words, when the conversation stopped under them before they
   * were handed over**: a queue-door delivery is told so ({@link ItStoppedUnderTheDelivery}) and
   * starts it again itself; `send`'s own is delivered again through the conversation's start
   * ({@link deliverWhenItRuns}) — once. Card 613: they never reached the provider, so they go
   * ahead of anything held while they were on their way — the start holds what waited for it
   * until these words are handed over or refused, then lets it go.
   */
  private aDeliveryAStopCaught(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    how:
      | { readonly facts: FactsAQueueCarries; readonly ifItLosesTheRace: 'hold-it' }
      | { readonly ifItLosesTheRace: 'pass-it-on' },
  ): Promise<WordsKeptForItsStart | void> {
    if (how.ifItLosesTheRace === 'pass-it-on')
      return Promise.reject(new ItStoppedUnderTheDelivery())
    const hold: CaughtSendHold = { session: null }
    const waiting = this.host.caughtSendsAwaitingAStart.get(sessionId) ?? new Set<CaughtSendHold>()
    waiting.add(hold)
    this.host.caughtSendsAwaitingAStart.set(sessionId, waiting)
    return this.host
      .deliverWhenItRuns(
        sessionId,
        text,
        by,
        attachments,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        (to) =>
          this.host.sendAs(to, text, by, attachments, {
            facts: how.facts,
            ifItLosesTheRace: 'hold-it',
          }),
        how.facts.messageAct,
      )
      .finally(() => this.letGoOfACaughtSendsHold(sessionId, hold))
  }

  /** Card 613 — the caught send was handed over or refused: what waited for its start may go. */
  private letGoOfACaughtSendsHold(sessionId: string, hold: CaughtSendHold): void {
    const waiting = this.host.caughtSendsAwaitingAStart.get(sessionId)
    waiting?.delete(hold)
    if (waiting?.size === 0) this.host.caughtSendsAwaitingAStart.delete(sessionId)
    const session = hold.session
    if (session === null) return
    hold.session = null
    session.holdingQueue -= 1
    this.host.stateMayHaveMoved(session.id)
    this.host.compactBeforeTheNextInput(session)
    this.host.flushQueued(session)
  }

  /**
   * 🔴 **405 · an agent asked for something and a rule said no — write it down** (HO-019 §4).
   *
   * ## ⛔ The defect this closes
   *
   * `402` F2 measured a refused `spawn_agent` and an admitted one as **the same two rows**, because
   * a refusal is a SUCCESSFUL call whose payload denies the request (`307`) and nothing normalises
   * `structured`. ⚑ HO-019 §4: *"our entire rail discipline is demonstrated by an actual refusal —
   * and if the ledger cannot tell the two apart, that discipline is provable in TESTS and invisible
   * in PRODUCTION."*
   *
   * ## ⚠️ Whose ledger, and why it is the CALLER's
   *
   * ⛔ **The conversation that made the call**, and no other. A refusal is a fact about what this
   * agent tried; the parent that spawned it did not try anything, and the child that was never
   * created does not exist. ⚑ It is also the transcript the PO's sentence is about — *"a person
   * reading a transcript should be able to see that an agent tried something and was told no"* — and
   * the one this refusal's own `tool_call` row is already in.
   *
   * ## ⛔ Through `publishOurs`, and `398` §6 is why
   *
   * ⚠️ **A tool call arrives MID-TURN**, which is the busiest this ledger ever is. `398` §6 measured
   * a store-side append into a running ledger colliding with {@link HostedSession.ordinal}, after
   * which `record()` logs the first collision and returns — **every later durable event dropped
   * silently**. So this takes its ordinal from the same counter as everything else the host writes.
   *
   * ## ⚠️ A conversation that is not live gets nothing, and that is not a silent drop
   *
   * ⛔ **A tool call cannot arrive from a conversation this host is not running** — the toolset is
   * built per session by {@link agentToolsFor}, which closes over the id it was built for, and there
   * are exactly two builders: {@link startSessionInProfile} at a fresh launch and
   * {@link reopenSession} at a resume. ⚑ Both hand it a session that goes on to register, so no slot
   * here is a DEFECT rather than an ordinary case, and it says so out loud instead of returning
   * quietly. ⚠️ It still must not THROW: a defect that did would reach the model as a broken tool,
   * which is the one shape `307` says a refusal must never wear.
   */
  noteRefusal(sessionId: string, tool: ToolName, refused: RefusalFacts): void {
    const slot = this.host.slots.get(sessionId)
    const session = slot?.phase === 'live' ? slot.session : null
    if (session === null) {
      console.warn(
        `runtime host cannot record that ${tool} was refused (${refused.rail}) for ${sessionId}: ` +
          'that conversation is not live in this host',
      )
      return
    }
    this.host.publishOurs(session, {
      type: 'tool_refused',
      tool,
      rail: refused.rail,
      permanence: refused.permanence,
      retryable: refused.retryable,
      // ⛔ **425 · carried, never composed here** (HO-023 §2.2). The word was decided by the rail's
      // own table at the door that refused, re-derived by the carrier, and read back off the payload
      // the model was handed. ⚑ A host that chose one would be an eighth place the policy lives.
      remedy: refused.remedy,
      // ⚑ The sentence the caller was handed, so the row can say it in full after a restart.
      ...(refused.told === undefined ? {} : { told: refused.told }),
    })
  }

  /**
   * Put what we just did into the stream, so the transcript holds both halves of the
   * conversation — what was said to the agent, and which buttons were pressed.
   *
   * Only after the provider has accepted it, never before: an append-only ledger cannot take
   * back a turn that was refused. The renderer renders these from the echo rather than
   * optimistically, so the live fold and the replayed fold are the same code over the same
   * entries — which is what makes a rehydrated transcript trustworthy rather than plausible.
   *
   * Published only after its write commits. A failed write is reported to the caller.
   */
  publishOurs(
    session: HostedSession,
    event:
      | WorkReconciliationEvent
      | ProviderFailureReconciliationEvent
      | WorkRecoveryEvent
      // ⚑ **439's sender-side receipt** — see {@link MessageSentEvent}.
      | MessageSentEvent
      | UserTurnEvent
      | UserDecisionEvent
      | QueuedMessageEvent
      | UnqueuedMessageEvent
      | UserCommandEvent
      | MemoryNoteEvent
      | MemoryLoadedEvent
      | WorkRepliedEvent
      // ⚑ **429's take-back**, written into the OWNER's ledger like the reply above it — see
      // {@link WorkTakenBackEvent}.
      | WorkTakenBackEvent
      // ⚑ **D-016 · `update_work`'s rows**, into the owner's ledger when it is running.
      | WorkRetitledEvent
      | ConversationTitledEvent
      | CurrentRulesSetEvent
      | PendingCompactionEvent
      | WorkStatusSetEvent
      | WorkRebriefedEvent
      | WorkClosedEvent
      // ⚑ **D-047 · the giver's own record of a give or a new brief** — see {@link WorkSentEvent}.
      | WorkSentEvent
      | RequestRoutedEvent
      // ⚑ **437's question row, written beside the routing that carries it** — one conversation's
      // ledger holds both, so no reader has to join two sessions to render a question's words.
      | QuestionAskedEvent
      // An agent's request to register an MCP server, in its own ledger. Its ending is written in
      // the transaction that decides it (`RuntimeHost.appendTheSettledRow`).
      | McpServerRequestedEvent
      | WorkInterruptedEvent
      // ⚑ **723's** — a person's Stop the provider has not answered; see {@link StopUnansweredEvent}.
      | StopUnansweredEvent
      | RequestInterruptedEvent
      // ⚑ **D-009 · F012** — a question its asker withdrew, and one its recipient never answered.
      | QuestionWithdrawnEvent
      // 🔴 **398's deadline row, and it is the ONLY caller that passes a time** — see the parameter
      // for why a row about a deadline may not be stamped when somebody noticed it. ⚠️ **There were
      // two until `400`**; HO-018 §2.2 withdrew the criterion behind the other one.
      | RequestEscalatedEvent
      // ⚑ **404's receipt**, published like every other row this app authors — see
      // {@link WorkStallTold}.
      | WorkStallTold
      // ⚑ **405's refusal**, published mid-turn from {@link noteRefusal} — which is exactly why it
      // goes through here rather than through a store-side append (`398` §6).
      | ToolRefusedEvent
      // ⚑ **415's fourth property** — see {@link ReplyUndeliveredEvent}. ⛔ Published into the
      // REPLIER's ledger, because the conversation it is about may have no slot at all.
      | ReplyUndeliveredEvent
      // ⚑ **673 · the reopen, said by the host** — see {@link ReopenedEvent}.
      | ReopenedEvent
      | LaunchedEvent
      // ⚑ **D-017 · R10** — this conversation took the place of one that can never be reopened, and
      // the old one's last row, written while something still holds it.
      | ReplacesEvent
      | ReplacedByEvent
      // A question whose recipient was deleted ends here, in its asker's ledger.
      | QuestionRecipientEndedEvent
      // A question it passed up ended with the piece it was about.
      | QuestionEndedWithItsPieceEvent
      // An agent restored it from the archive, and it was running: its stop had not ended.
      | RestoredFromTheArchiveEvent,
    /**
     * ⛔ **When this happened, for the one kind of row where that is not *now*** (398).
     *
     * ⚠️ **Omitted by every other caller, and it has to stay that way.** An app-authored row
     * describes something the app has just done, and reading the clock at the moment of doing it is
     * what makes the ledger row and the wire message agree. ⚑ A DEADLINE is the exception: it fell
     * due at a moment that may be minutes ago and may be before this process existed, and stamping
     * it *now* would make *"the app was shut down across it"* unrecoverable.
     */
    at?: number,
    moveHandoff?: object,
    personalHandover?: number,
    askReceipt?: AcceptedAskReceipt,
  ): void {
    // ⛔ **The turn's opening snapshot, taken HERE and not at each caller** (318). `user_turn` is
    // what opens a turn — `opensTurn` says so in the renderer and `appendTx` says so in the
    // database, from this one event and no other — so this is the single place all four senders
    // (`send`, `sendInterrupting`, the queue flush and an app-authored continuation) pass through.
    // ⚠️ Before the ordinal is taken, so a note written by the very first tool of the turn is still
    // measured against a store listed before the turn began.
    if (event.type === 'user_turn') {
      // ⚑ A turn went in this life: a continuation of a cut turn is never sent after it.
      this.host.aTurnWentIn.add(session)
      // ⛔ **A store we could not list leaves the snapshot ALONE** (review). `noteNamesIn` answers
      // `null` for a refusal, and taking that as an empty store is how one transient `EMFILE` at a
      // turn boundary would publish a profile's whole memory as this turn's news.
      const opening = noteNamesIn(session.memoryNoteDir)
      session.memoryNotes = opening ?? session.memoryNotes
      session.memoryNotesListedAtOpening = opening !== null
      // ⚑ From here a turn of OURS is open, so an ending is a turn's ending and the row's sentence
      // — "between the start and the end of this turn" — is true of the window it names.
      session.turnOpened = true
      // ⚑ **D-022 · R4 — and what it drives**, for a give it makes that names no piece. ⚑ A turn
      // whose words asked for the stop drives what the cut turn drove too: one piece only when
      // both are that one.
      const drives = theDriveOfTheTurn(theMessagesOf(event))
      session.itsTurnDrives =
        event.askedForTheStop === true && session.itsTurnDrives !== drives ? null : drives
      // ⚑ And whether a person's own words opened it ({@link aPersonsOwnWords}).
      session.aPersonsWordsOpenedIt = theMessagesOf(event).some(aPersonsOwnWords)
      // ⚑ …which is when a person last wrote in it, as its ledger says after a restart.
      if (session.aPersonsWordsOpenedIt) session.aPersonLastWroteAt = this.host.now()
    }
    // 🔴 **F093 · R2 — this host's own rows carry what it handed over**, written here once for
    // every door: a turn its whole text as the provider got it ({@link theWordsHandedOverFor}),
    // taken once; a launch the record of what it gave ({@link HostedSession.launchGave}).
    if (event.type === 'user_turn') {
      const { sent } = this.host.theWordsHandedOverFor(
        session,
        theMessagesOf(event).map((one) => one.text),
      )
      if (sent !== undefined && session.pendingTurnBlock?.words === sent) {
        session.turnBlockSnapshot = session.pendingTurnBlock.next
        if (session.turnBlockSnapshot.promptUpdates !== undefined)
          event.promptUpdates = session.turnBlockSnapshot.promptUpdates
        session.pendingTurnBlock = null
      }
      if (sent !== undefined && event.sent === undefined) {
        event.sent = sent

        const lead = session.leadJustHandedOver
        if (
          lead !== null &&
          lead.chars <= sent.length &&
          sent.startsWith(LEADS_OPEN_WITH) &&
          event.lead === undefined
        ) {
          event.lead = lead
        }
      }
      session.wordsJustHandedOver = null
      session.wordsItWasHandedFor = []
      session.leadJustHandedOver = null
    }
    if (event.type === 'launched') {
      if (session.launchGave !== null) event.given = session.launchGave
      if (session.promptStart !== undefined) event.promptStart = session.promptStart
    }
    if (askReceipt === undefined) {
      this.host.publishRecordedOurs(
        session,
        this.host.recordOurs(session, event, at),
        moveHandoff,
        personalHandover,
      )
      return
    }
    // Capture the already prepared row and the same acceptance. A flush can retry the record
    // without building another prompt or calling the provider again.
    const finishRecording = (): void => {
      const result = this.host.recordAcceptedAsk(session, event, askReceipt)
      this.host.pendingAskRecording.delete(session)
      askReceipt.afterCommit?.(result?.endings ?? null)
      if (result !== null)
        this.host.publishRecordedOurs(session, result.turn, moveHandoff, personalHandover)
      else this.host.closeOffersForRecordedHandoff(session, moveHandoff)
      askReceipt.noteInputRecorded()
    }
    this.host.pendingAskRecording.set(session, {
      retry: finishRecording,
      release: () => askReceipt.releaseUnrecorded?.(),
    })
    try {
      finishRecording()
    } catch (error) {
      // A queued acceptance still owns its receipt. Let the flush settle while the next
      // provider row or close retries recording it.
      if (
        askReceipt.releaseUnrecorded === undefined ||
        !(error instanceof RecordWriteFailed) ||
        !this.host.pendingAskRecording.has(session)
      )
        throw error
    }
  }
}
