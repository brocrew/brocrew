import type { HostedSession } from './hosted-session'
import { RecordWriteFailed } from '../record-write'
import { onItsWayOut, type SessionSlot } from './session-slot'
import type {
  TranscriptEvent,
  MessageSentEvent,
  UserDecisionEvent,
  QueuedMessageEvent,
  UnqueuedMessageEvent,
  UserCommandEvent,
  MemoryNoteEvent,
  MemoryLoadedEvent,
  PendingCompactionEvent,
  InstructionProposedEvent,
  InstructionChangedEvent,
  InstructionSettledEvent,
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
import type { RuntimeEventMessage } from '../../../shared/runtime-ipc'
import type { AcceptedAskReceipt, RecordedAskAttempt } from './ask-handoffs'
import type { TurnFacts } from '../message-records'
import type { UserTurnEvent } from '../../../shared/human-answer-contracts'
import { type AskHandoffInput, askLedgerReference } from '../../../shared/ask-delivery-contracts'
import { StoppedBeforeSend, type RuntimeEvent } from '@brobot2/runtime'
import type {
  WorkReconciliationEvent,
  ProviderFailureReconciliationEvent,
  WorkRecoveryEvent,
} from '../../../shared/reconciliation-contracts'
import type {
  WorkRepliedEvent,
  WorkTakenBackEvent,
  WorkRetitledEvent,
  WorkStatusSetEvent,
  WorkRebriefedEvent,
  WorkClosedEvent,
  WorkSentEvent,
  WorkInterruptedEvent,
  WorkRestartedEvent,
  WorkStallTold,
} from '../../../shared/task-contracts'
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
import type { SessionStore } from '../../db/session-store'
import type { WakeUpArming } from './wake-up-arming'

type AskRecordingDeps = {
  readonly store: Pick<
    SessionStore,
    'acceptedAskHandoff' | 'append' | 'appendMany' | 'nextOrdinal' | 'theActiveGeneration'
  >
}

/** What AskRecording reaches in RuntimeHost, each read only when called. */
interface AskRecordingHost {
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  rememberLedgerOrdinal(session: HostedSession, ordinal: number): void
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
  tellWhoeverGaveTheWork(holder: string): void
  takeLedgerOrdinal(session: HostedSession): number
  record(session: HostedSession, write: () => void, table?: string): void
  aScheduleRowWasKept: WakeUpArming['aScheduleRowWasKept']
  noteItsLaunchedRow(session: HostedSession, ordinal: number): void
  slots(): ReadonlyMap<string, SessionSlot>
  now(): () => number
  pendingAskRecording(): WeakMap<HostedSession, { retry: () => void; release: () => void }>
}

/** Recording what an ask handed on, and writing a row this app authors into a conversation's ledger. */
export class AskRecording {
  constructor(
    private readonly readDeps: () => AskRecordingDeps,
    private readonly host: AskRecordingHost,
  ) {}

  private get deps(): AskRecordingDeps {
    return this.readDeps()
  }

  private get slots(): ReadonlyMap<string, SessionSlot> {
    return this.host.slots()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get pendingAskRecording(): WeakMap<
    HostedSession,
    { retry: () => void; release: () => void }
  > {
    return this.host.pendingAskRecording()
  }

  retryAskRecording(session: HostedSession, beforeAnotherRow: boolean): boolean {
    const pending = this.pendingAskRecording.get(session)
    if (pending === undefined) return true
    try {
      pending.retry()
      return true
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) throw error
      if (beforeAnotherRow) {
        // The stream can continue, but this opening can no longer be appended in order.
        // Reconcile the live mailbox without a receipt or provider ACK. The attempt is unresolved.
        this.pendingAskRecording.delete(session)
        pending.release()
      }
      return false
    }
  }

  askOnceTheQueueLeftItUndriven(session: HostedSession): void {
    const slot = this.slots.get(session.id)
    if (slot === undefined || slot.session !== session || onItsWayOut(slot)) return
    this.host.tellWhoeverGaveTheWork(session.id)
  }

  recordAskRows(
    session: HostedSession,
    events: (generation: number, ordinal: number) => readonly TranscriptEvent[],
  ): RuntimeEventMessage[] {
    const rows = this.host.writeRecord(session.id, 'events', () =>
      this.appendAskRows(session, events),
    )
    const last = rows.at(-1)
    if (last !== undefined) {
      session.ordinal = Math.max(session.ordinal, last.ordinal + 1)
      this.host.rememberLedgerOrdinal(session, last.ordinal)
    }
    return rows
  }

  // Invoked only within the writer's outer transaction.
  private appendAskRows(
    session: HostedSession,
    events: (generation: number, ordinal: number) => readonly TranscriptEvent[],
  ): RuntimeEventMessage[] {
    const ordinal = Math.max(session.ordinal, this.deps.store.nextOrdinal(session.id))
    const generation = this.deps.store.theActiveGeneration(session.id)
    const at = this.now()
    const entries = events(generation, ordinal).map((event, index) => ({
      ordinal: ordinal + index,
      event,
      at,
    }))
    this.deps.store.appendMany(session.id, entries)
    return entries.map((entry) => ({ sessionId: session.id, ...entry }))
  }

  recordAcceptedAsk(
    session: HostedSession,
    event: TranscriptEvent,
    receipt: AcceptedAskReceipt,
  ): { turn: RuntimeEventMessage; endings: readonly RuntimeEventMessage[] } | null {
    const { attempt, endings = [] } = receipt
    const rows = this.host.writeRecord(session.id, 'events', () => {
      const generation = this.deps.store.theActiveGeneration(session.id)
      const prior = this.deps.store.acceptedAskHandoff(
        session.id,
        generation,
        generation === attempt.generation ? attempt.ordinal : -1,
        attempt.reference,
      )
      if (prior !== null) return null
      return this.appendAskRows(session, () => [...endings, event])
    })
    if (rows === null) return null
    const written = rows.pop()
    if (written === undefined) throw new Error('Ask turn was not recorded')
    session.ordinal = Math.max(session.ordinal, written.ordinal + 1)
    this.host.rememberLedgerOrdinal(session, written.ordinal)
    return { turn: written, endings: rows }
  }

  originalAskPart({ asks }: Pick<TurnFacts, 'asks'>): Pick<UserTurnEvent, 'originalOpening'> {
    return asks?.originalOpening === undefined ? {} : { originalOpening: asks.originalOpening }
  }

  beginAskHandoff(
    session: HostedSession,
    originals: readonly AskHandoffInput[],
  ): RecordedAskAttempt {
    let attempt: RecordedAskAttempt | undefined
    const [row] = this.recordAskRows(session, (generation, ordinal) => {
      const reference = askLedgerReference(session.id, generation, ordinal)
      attempt = { reference, generation, ordinal }
      return [{ type: 'ask_handoff_attempted', attempt: reference, originals }]
    })
    if (row === undefined || attempt === undefined) throw new Error('Ask attempt was not recorded')
    this.host.emitOurs(session, row)
    return attempt
  }

  settleUnacceptedAsk(
    session: HostedSession,
    attempt: RecordedAskAttempt | undefined,
    error: unknown,
  ): void {
    if (attempt === undefined || !(error instanceof StoppedBeforeSend)) return
    try {
      const [row] = this.recordAskRows(session, () => [
        { type: 'ask_handoff_not_accepted', attempt: attempt.reference },
      ])
      if (row !== undefined) this.host.emitOurs(session, row)
    } catch (failure) {
      // A failed record leaves the attempt unresolved and the original send outcome in charge.
      if (!(failure instanceof RecordWriteFailed)) throw failure
    }
  }

  recordOurs(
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
      | InstructionProposedEvent
      | InstructionChangedEvent
      | InstructionSettledEvent
      // An agent's request to register an MCP server — see {@link RuntimeHost.publishOurs}.
      | McpServerRequestedEvent
      | WorkInterruptedEvent
      | StopUnansweredEvent
      | RequestInterruptedEvent
      | QuestionWithdrawnEvent
      | RequestEscalatedEvent
      | WorkRestartedEvent
      | WorkStallTold
      | ToolRefusedEvent
      | ReplyUndeliveredEvent
      | ReopenedEvent
      | LaunchedEvent
      | ReplacesEvent
      | ReplacedByEvent
      | QuestionRecipientEndedEvent
      | QuestionEndedWithItsPieceEvent
      | RestoredFromTheArchiveEvent
      | Extract<RuntimeEvent, { type: 'scheduled_work' }>,
    /** See {@link publishOurs} — a deadline's moment, when it is not this one. */
    stamped?: number,
  ): RuntimeEventMessage {
    const ordinal = this.host.takeLedgerOrdinal(session)
    // Use one clock reading for both the row and the wire.
    const at = stamped ?? this.now()
    this.host.record(session, () => this.deps.store.append(session.id, ordinal, event, at))
    this.host.rememberLedgerOrdinal(session, ordinal)
    this.host.aScheduleRowWasKept(session.id, ordinal, event, at)
    if (event.type === 'launched') {
      this.host.noteItsLaunchedRow(session, ordinal)
    }
    return { sessionId: session.id, ordinal, at, event }
  }
}
