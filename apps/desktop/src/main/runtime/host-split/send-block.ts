import type { PressStamp } from '../../../shared/mailbox'
import { type PreparedTurnBlock } from '../work-reads'
import { newQueuedMessageId, rowOfHeldMessage, type QueuedMessage } from '../queued-message'
import { sessionSignInKey, ItsSignInMovedOn } from './sign-ins'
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
import { WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS, whoseWordsTheseAre, grantOf } from './whose-words'
import type { TurnOrigin } from '../turn-origin'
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
import type { DeliveryAndWindow } from './delivery-and-window'
import type { TurnGate } from './turn-gate'
import type { TurnHandover } from './turn-handover'

/** Card 613 — one caught send's hold on the queue of the start it waits for, once that start came. */
export interface CaughtSendHold {
  session: HostedSession | null
}

/** Live state and operations borrowed from RuntimeHost for sends and their ledger rows. */
interface SendBlockHost {
  /** Whether the person paused every conversation: no new turn starts. */
  paused(): boolean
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
  assertAcceptsMessages: TurnGate['assertAcceptsMessages']
  assertCanTakeTurn: TurnGate['assertCanTakeTurn']
  assertPreparedTurnEligible: TurnGate['assertPreparedTurnEligible']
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
    pressed?: PressStamp,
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
  prepareTurnBlock(session: HostedSession, piece: string | null): Promise<PreparedTurnBlock>
  needsTurnBlock: TurnHandover['needsTurnBlock']
  handToProvider: TurnHandover['handToProvider']
  readonly heldQueue: {
    holdsQueued(session: HostedSession, queued: QueuedMessage): boolean
    takeQueued(session: HostedSession, queued: QueuedMessage): boolean
    endItUnsent(
      session: HostedSession,
      queued: QueuedMessage,
      why: { readonly reason: 'abandoned' | 'handover'; readonly detail?: string },
    ): void
  }
  takeQueuedBack(session: HostedSession, queued: QueuedMessage): void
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
  deliverWhenItRuns: DeliveryAndWindow['deliverWhenItRuns']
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
  recordRows(
    session: HostedSession,
    events: () => readonly TranscriptEvent[],
  ): RuntimeEventMessage[]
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
    facts: FactsAQueueCarries = {},
    pressed?: PressStamp,
  ): Promise<WordsKeptForItsStart | void> {
    let now: boolean
    try {
      now = this.host.takesADeliveryNow(sessionId)
      if (now) this.host.aPersonsWindowTakesIt(sessionId, theSurfaceAsking(by))
    } catch (error) {
      return Promise.reject(error)
    }
    if (now) {
      let onHeld = (): void => {}
      const held = aPersonIsAsking(by)
        ? new Promise<void>((resolve) => {
            onHeld = resolve
          })
        : undefined
      const sent = this.host.sendAs(sessionId, text, by, attachments, {
        facts,
        pressed,
        ifItLosesTheRace: 'hold-it',
        onAStop: 'start-it-again',
        ...(held === undefined ? {} : { onHeld }),
      })
      return held === undefined ? sent : Promise.race([sent, held])
    }
    const straightIn = (to: string): Promise<QueueOutcome> =>
      this.host
        .sendAs(to, text, by, attachments, { facts, pressed, ifItLosesTheRace: 'hold-it' })
        .then(() => ({
          outcome: 'sent',
        }))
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

  private whatAFailedStartKept(thrown: unknown): WordsKeptForItsStart {
    if (!(thrown instanceof AStartAfterItsWordsWereKept)) throw thrown
    return { kept: { messageId: thrown.messageId, why: errorMessage(thrown.failed) } }
  }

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
          readonly says: AgentMessageKind | null
          readonly messageToHold?: (
            authorship: QueuedMessage['authorship'],
            drives: string | null,
          ) => QueuedMessage
        }
    ) & {
      readonly onAStop?: 'start-it-again'
      readonly pressed?: PressStamp
      readonly onHeld?: () => void
    },
  ): Promise<WordsKeptForItsStart | void> {
    const { facts } = how
    const session =
      facts.giving === undefined
        ? this.host.requireToMessage(sessionId, by, facts.messageAct)
        : this.host.sessionFor(sessionId, () => {})
    let handed: Awaited<ReturnType<typeof recheckHandedPaths>>
    try {
      await this.host.assertCanTakeTurn(session, 'send', {
        text,
        attached: attachments.length,
        from: this.host.originOf(by),
      })
      handed = await recheckHandedPaths(attachments, session.cwd)
      // A program on a server reads copies there: a file that cannot be copied stops the send.
      if (!('refusal' in handed)) await session.handedOnTheServer?.copy(handed.paths)
    } catch (error) {
      if (
        how.onAStop === 'start-it-again' &&
        !(error instanceof StoppedBeforeSend) &&
        this.host.itStoppedUnder(session)
      ) {
        return this.aDeliveryAStopCaught(sessionId, text, by, attachments, how)
      }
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
          undefined,
          how.pressed,
        )
        return
      }
      throw error
    }
    if ('refusal' in handed) throw new Error(handed.refusal)
    const declared = how.ifItLosesTheRace === 'pass-it-on' ? (how.says ?? undefined) : undefined
    const handing = this.thePieceItCarries(facts)
    const drives = this.host.thePieceTheseWordsDrive(sessionId, facts)
    const authorship = whoseWordsTheseAre(by, this.host.profileOf, facts, declared)
    const turn: UserTurnEvent = {
      type: 'user_turn',
      text,
      // Spread rather than assigned, so an ordinary turn carries no such key at all — the same rule
      // `attribution` follows two fields up, and what keeps the ledger's ordinary shape unchanged.
      ...(handed.paths.length > 0 ? { attachments: handed.paths } : {}),
      ...authorship,
      ...this.host.originalAskPart(facts),
      ...(handing === null ? {} : { piece: handing.piece, label: handing.label }),
      ...(drives === null ? {} : { drives }),
    }
    const from = this.host.originOf(by)
    const about = from?.who === 'a-caller-with-an-id' ? (facts.aboutPiece?.piece ?? null) : null
    let moveHandoff: object | undefined
    const personalWorkTurnBefore = session.personalWorkTurn
    let personalHandover: number | undefined
    const startedAt = session.personalHandover
    const endedAt = session.turnsEnded
    let askAttempt: RecordedAskAttempt | undefined
    let handover: ProviderHandover
    let usageRefusableInput: readonly QueuedMessage[] | undefined
    const waiting: { message?: QueuedMessage } = {}
    const onHeld = how.onHeld
    const onWaitingToSend =
      onHeld === undefined || session.handle.refreshManagedPlugins === undefined
        ? undefined
        : (cancelBeforeSend: () => boolean) => {
            const message: QueuedMessage = {
              id: newQueuedMessageId(),
              kind: 'work',
              text,
              since: this.host.now(),
              attachments: turn.attachments ?? [],
              authorship,
              ...(from === null ? {} : { origin: from }),
              ...(drives === null ? {} : { drives }),
              ...(how.pressed === undefined ? {} : { pressed: how.pressed }),
              sendInProgress: true,
              cancelBeforeSend,
            }
            this.host.publishOurs(session, rowOfHeldMessage(message))
            session.mailbox.push(message)
            waiting.message = message
            this.host.publishStateIfChanged(session)
            onHeld()
          }
    try {
      const prepared = this.host.needsTurnBlock(session, text, from)
        ? await this.host.prepareTurnBlock(session, drives ?? handing?.piece ?? null)
        : undefined
      if (this.host.itStoppedUnder(session)) throw new ItStoppedUnderTheDelivery()
      if (session.personalHandover !== startedAt || session.turnsEnded !== endedAt)
        throw new TurnInProgress()
      this.host.assertPreparedTurnEligible(session)
      const turnBlock = prepared?.atUse()
      if (
        facts.messageAct === undefined &&
        this.host.aCallersWordsNoLongerGoStraightIn(sessionId, by)
      ) {
        throw new TurnInProgress()
      }
      // Held words that wait for the next input go with these: they are held, and the flush carries both.
      this.host.compactBeforeTheNextInput(session)
      if (
        this.host.paused() ||
        session.explicitCompaction !== undefined ||
        session.compactionWhenIdle !== undefined ||
        !session.mailbox.every(
          (message) =>
            message.retryAfterUsageRefusal !== undefined || isRunnableHeldMessage(message),
        )
      )
        throw new TurnInProgress()
      moveHandoff = this.host.beginImmediateMoveHandoff(session, by, turn)
      personalHandover = session.personalHandover + 1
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
        from?.who !== 'a-person'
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
        from,
        turn,
        undefined,
        onWaitingToSend,
        turnBlock,
      )
      await handover.accepted
    } catch (error) {
      if (session.usageRefusableInput === usageRefusableInput) delete session.usageRefusableInput
      this.host.settleUnacceptedAsk(session, askAttempt, error)
      if (error instanceof TurnInProgress && session.personalHandover === personalHandover)
        session.personalWorkTurn = personalWorkTurnBefore
      if (moveHandoff !== undefined && session.moveRequestHandoff === moveHandoff)
        session.moveRequestRowPending = false
      if (moveHandoff !== undefined) this.host.forgetReplyHandoff(moveHandoff)
      if (waiting.message !== undefined) {
        const held = waiting.message
        if (this.host.heldQueue.holdsQueued(session, held)) {
          if (error instanceof TurnInProgress) {
            this.setQueuedSendProgress(session, [held], false)
            delete held.cancelBeforeSend
          } else if (error instanceof StoppedBeforeSend) this.host.takeQueuedBack(session, held)
          else
            this.host.heldQueue.endItUnsent(session, held, {
              reason: 'abandoned',
              detail: errorMessage(error),
            })
        }
        this.host.publishStateIfChanged(session)
        this.host.flushQueued(session)
        return
      }
      if (
        how.onAStop === 'start-it-again' &&
        !(error instanceof TurnInProgress) &&
        !(error instanceof StoppedBeforeSend) &&
        this.host.itStoppedUnder(session)
      ) {
        return this.aDeliveryAStopCaught(sessionId, text, by, attachments, how)
      }
      if (
        how.ifItLosesTheRace === 'pass-it-on' ||
        !(error instanceof TurnInProgress || error instanceof ItsSignInMovedOn)
      )
        throw error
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
              undefined,
              how.pressed,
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
          how.pressed,
        )
      } catch (thrown) {
        return this.whatAFailedStartKept(thrown)
      }
      return
    }
    const held = waiting.message
    let ending: UnqueuedMessageEvent | undefined
    if (held !== undefined) {
      if (!this.host.heldQueue.takeQueued(session, held)) return
      ending = {
        type: 'message_unqueued',
        messageId: held.id,
        reason: 'sent',
        text: held.text,
      }
    }
    // A turn is where a queued mode change is adopted (034), so this is where the header can stop
    // saying "from your next message" and start saying what the session is now doing.
    const askReceipt =
      askAttempt === undefined
        ? undefined
        : {
            attempt: askAttempt,
            ...(ending === undefined ? {} : { endings: [ending] }),
            afterCommit: (endings: readonly RuntimeEventMessage[] | null) => {
              if (endings === null) return
              for (const row of endings) this.host.publishRecordedOurs(session, row)
              this.host.publishStateIfChanged(session)
            },
            noteInputRecorded: () => handover.noteInputRecorded?.(),
          }
    if (askReceipt === undefined) this.host.publishStateIfChanged(session)
    try {
      this.host.publishOurs(
        session,
        turn,
        undefined,
        moveHandoff,
        personalHandover,
        askReceipt,
        ending === undefined ? undefined : [ending],
      )
    } catch (error) {
      this.host.forgetReplyHandoff(moveHandoff)
      // The provider has the words: a turn record that could not be saved is that record's
      // failure, already shown by the write, and never words that did not go.
      if (!(error instanceof RecordWriteFailed)) throw error
      return
    }
    if (askReceipt === undefined) handover.noteInputRecorded?.()
  }

  setQueuedSendProgress(
    session: HostedSession,
    messages: readonly QueuedMessage[],
    inProgress: boolean,
  ): void {
    if (inProgress && !messages.some((message) => message.sendInProgress === false)) return
    // A provider accepts the whole queued turn together.
    const changed = messages.filter((message) =>
      inProgress
        ? !message.moveHandoverStarted && message.sendInProgress !== true
        : message.sendInProgress === true,
    )
    if (changed.length === 0) return
    const rows = this.host.recordRows(session, () =>
      changed.map((message) => ({ ...rowOfHeldMessage(message), sendInProgress: inProgress })),
    )
    for (const message of changed) message.sendInProgress = inProgress
    for (const row of rows) this.host.publishRecordedOurs(session, row)
  }

  settleQueuedSendFailure(
    session: HostedSession,
    messages: readonly QueuedMessage[],
    error: unknown,
  ): void {
    if (error instanceof TurnInProgress) {
      this.setQueuedSendProgress(session, messages, false)
      return
    }
    for (const message of messages) {
      if (message.sendInProgress !== true) continue
      if (error instanceof StoppedBeforeSend) this.host.takeQueuedBack(session, message)
      else this.host.heldQueue.endItUnsent(session, message, { reason: 'handover' })
    }
  }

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

  thePieceTheseWordsDrive(recipient: string, facts: TurnFacts): string | null {
    if (facts.giving !== undefined || facts.rebriefing !== undefined) return null
    const named = facts.report?.piece ?? facts.aboutPiece?.piece ?? null
    if (named === null) return null
    return this.host.deps.store.pieceOfItsChainHeldBy(named, recipient) ?? named
  }

  theInputsOf(piece: string): readonly { readonly resource: string; readonly name: string }[] {
    return this.host.deps.store
      .resourcesOf(piece)
      .filter((one) => one.role === 'input')
      .map((one) => ({ resource: one.resource, name: one.name }))
  }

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

  private aDeliveryAStopCaught(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    how: (
      | { readonly facts: FactsAQueueCarries; readonly ifItLosesTheRace: 'hold-it' }
      | { readonly ifItLosesTheRace: 'pass-it-on' }
    ) & { readonly pressed?: PressStamp },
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
            pressed: how.pressed,
            ifItLosesTheRace: 'hold-it',
          }),
        how.facts.messageAct,
      )
      .finally(() => this.letGoOfACaughtSendsHold(sessionId, hold))
  }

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
      remedy: refused.remedy,
      ...(refused.told === undefined ? {} : { told: refused.told }),
    })
  }

  publishOurs(
    session: HostedSession,
    event:
      | WorkReconciliationEvent
      | ProviderFailureReconciliationEvent
      | WorkRecoveryEvent
      | MessageSentEvent
      | UserTurnEvent
      | UserDecisionEvent
      | QueuedMessageEvent
      | UnqueuedMessageEvent
      | UserCommandEvent
      | MemoryNoteEvent
      | MemoryLoadedEvent
      | WorkRepliedEvent
      | WorkTakenBackEvent
      | WorkRetitledEvent
      | ConversationTitledEvent
      | CurrentRulesSetEvent
      | PendingCompactionEvent
      | WorkStatusSetEvent
      | WorkRebriefedEvent
      | WorkClosedEvent
      | WorkSentEvent
      | RequestRoutedEvent
      | QuestionAskedEvent
      // An agent's request to register an MCP server, in its own ledger. Its ending is written in
      // the transaction that decides it (`RuntimeHost.appendTheSettledRow`).
      | McpServerRequestedEvent
      | WorkInterruptedEvent
      | StopUnansweredEvent
      | RequestInterruptedEvent
      | QuestionWithdrawnEvent
      | RequestEscalatedEvent
      | WorkStallTold
      | ToolRefusedEvent
      | ReplyUndeliveredEvent
      | ReopenedEvent
      | LaunchedEvent
      | ReplacesEvent
      | ReplacedByEvent
      | QuestionRecipientEndedEvent
      | QuestionEndedWithItsPieceEvent
      | RestoredFromTheArchiveEvent,
    at?: number,
    moveHandoff?: object,
    personalHandover?: number,
    askReceipt?: AcceptedAskReceipt,
    endings?: readonly UnqueuedMessageEvent[],
  ): void {
    if (event.type === 'user_turn') {
      this.host.aTurnWentIn.add(session)
      const opening = noteNamesIn(session.memoryNoteDir)
      session.memoryNotes = opening ?? session.memoryNotes
      session.memoryNotesListedAtOpening = opening !== null
      session.turnOpened = true
      const drives = theDriveOfTheTurn(theMessagesOf(event))
      session.itsTurnDrives =
        event.askedForTheStop === true && session.itsTurnDrives !== drives ? null : drives
      session.aPersonsWordsOpenedIt = theMessagesOf(event).some(aPersonsOwnWords)
      if (session.aPersonsWordsOpenedIt) session.aPersonLastWroteAt = this.host.now()
    }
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
      if (endings !== undefined) {
        // Keep the held row until the turn that replaces it is durable.
        const rows = this.host.recordRows(session, () => [...endings, event])
        for (const row of rows) {
          if (row.event.type === 'user_turn')
            this.host.publishRecordedOurs(session, row, moveHandoff, personalHandover)
          else this.host.publishRecordedOurs(session, row)
        }
        return
      }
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
