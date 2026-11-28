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
  aScheduleRowWasKept(
    conversation: string,
    ordinal: number,
    event: { readonly type: string },
    at: number,
  ): void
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

  /**
   * 🔴 **D-005a · F019 — a held message ended unsent: is the work it would have driven owed a
   * notice?**
   *
   * ⛔ The fold holds a turn's stall while a message waits in the holder's own queue, and writes it
   * the moment the last one leaves unsent (`shared/tasks.ts`, `waitingToDriveIt`). No provider
   * `turn` or `status` follows that moment, so the pump never asks — and a giver would never be told.
   *
   * ⚠️ **One microtask later, for two reasons.** A teardown ends its held messages in
   * `runFinalize`'s synchronous prefix, before `session.finalizing` is assigned — asked then, it is
   * the ending's own settle that tells the giver ({@link settleTheNoticesFor}). And the notice
   * machinery itself retracts stale notices from a giver's queue; asking inside it would re-enter it
   * mid-walk.
   */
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

  /**
   * 🔴 **Take the ordinal and write the row; hand the message BACK rather than sending it** (320).
   *
   * ⚠️ **This split is the whole of 320's fix, and the thing it separates is not obvious**: taking an
   * ordinal and delivering it look like one act, and they were one line apart for the life of this
   * class. They are two. The ordinal and the ledger row belong to *recording*, which happens whether
   * or not a window is listening; the `sink.send` belongs to *publishing*, which is ordered.
   *
   * Do not send a nested event inside another event's publish window. {@link deliver} once sent a higher-ordinal `memory_note` before the status that caused it, making `session-record.ts` correctly report an event stream gap.
   *
   * ⚠️ **623 reworded that sentence and the reorder it reports is unchanged** (`HO-095` §2): the
   * renderer now says *"1 event of this conversation has not reached this window"*, and says so
   * again when the late arrival closes the hole. ⛔ **What this class owes is still the ordering**,
   * and the instrument getting better at describing a disorder is not a reason to publish one.
   *
   * ⚑ **The obvious fix is the wrong one.** Moving the observation below `deliver`'s `sink.alive`
   * gate would order the wire and reintroduce 318's own finding: the note's row would then only be
   * written while a window was open, and this row's hole is PERMANENT — the next turn retakes the
   * snapshot, so a note missed while a window was closed can never be reported again. So the
   * observation and the append stay exactly where 318 put them, and only the delivery moves.
   */
  recordOurs(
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
      // ⚑ **332's launch row goes through this door like every other row this app authors.** It is
      // the one caller that publishes BEFORE the pump — see `createSession` — so it takes ordinal 0
      // and no other event's window can contain it.
      | MemoryLoadedEvent
      // ⚑ **A piece's reply is the same shape one verb over**: recorded and published like anything
      // else this app authors, and never with an ordinal taken inside another event's window.
      | WorkRepliedEvent
      // ⚑ **429's take-back, written like the row above it** — see {@link WorkTakenBackEvent}.
      | WorkTakenBackEvent
      // ⚑ **D-016 · `update_work`'s rows** — see {@link RuntimeHost.publishOurs}.
      | WorkRetitledEvent
      | ConversationTitledEvent
      | CurrentRulesSetEvent
      | PendingCompactionEvent
      | WorkStatusSetEvent
      | WorkRebriefedEvent
      | WorkClosedEvent
      // ⚑ **D-047 · the giver's own record of a give or a new brief** — see {@link WorkSentEvent}.
      | WorkSentEvent
      // ⚑ **394's routing row, the same shape one subject over** — recorded where the request it
      // describes was raised, so the two are adjacent in one ledger and no reader has to join.
      | RequestRoutedEvent
      // ⚑ **437's question row, recorded beside the routing above for that row's reason exactly.**
      | QuestionAskedEvent
      // ⚑ **582's rows**, recorded inside the write they belong to and shown once it is kept
      // (`InstructionDecisions`' publisher); an ask settled offline is the store's own row.
      | InstructionProposedEvent
      | InstructionChangedEvent
      | InstructionSettledEvent
      // An agent's request to register an MCP server — see {@link RuntimeHost.publishOurs}.
      | McpServerRequestedEvent
      // 🔴 **395's ask, and it is written BEFORE the provider is touched** — see
      // {@link WorkInterruptedEvent}. The ordinal it takes is inside the turn it stops, which is
      // what lets `events.turn_id` carry it and `lastTurnStop` narrow to it.
      | WorkInterruptedEvent
      // ⚑ **723's** — that ask unanswered, inside the turn it was about; see {@link StopUnansweredEvent}.
      | StopUnansweredEvent
      // ⚑ **397's ending for a card that ask threw away**, written in the same synchronous stretch
      // and immediately after it, so *what was stopped* and *who stopped it* are neighbouring rows.
      | RequestInterruptedEvent
      // ⚑ **D-009 · F012** — a question its asker withdrew, and one its recipient never answered.
      | QuestionWithdrawnEvent
      // ⚑ **398's deadline row**, the only one that arrives carrying a time of its own.
      | RequestEscalatedEvent
      // ⚑ **400's launch row**, stamped at the launch like everything around it — see
      // {@link WorkRestartedEvent}. It is written by `SessionStore.settleRestartedWork` and never
      // through here; the arm exists so a live host CAN say it if a later dispatch needs to.
      | WorkRestartedEvent
      // 🔴 **404's receipt, and it is the one row this app writes into a conversation ABOUT ANOTHER
      // ONE** — see {@link WorkStallTold}. It is recorded immediately after the notice it is a
      // receipt for, so the two are adjacent in the parent's ledger and no reader has to join.
      | WorkStallTold
      // ⚑ **405's refusal** — see {@link noteRefusal}.
      | ToolRefusedEvent
      // 🔴 **415's record that a reply landed nowhere** — see {@link ReplyUndeliveredEvent}. ⚠️ It
      // is written into the ledger of the conversation that REPLIED, immediately after its
      // `work_replied` when the delivery refused it — or, since `729` (R89), LATER, when an answer
      // held for its giver ended unsent ({@link recordAnAnswerItsGiverNeverGot}); either way it is in
      // the replier's own ledger, so no reader has to join.
      | ReplyUndeliveredEvent
      // ⚑ **673 · the reopen, said by the host** — see {@link ReopenedEvent}.
      | ReopenedEvent
      | LaunchedEvent
      // ⚑ **D-017 · R10** — this conversation took the place of one that can never be reopened, and
      // the old one's last row, written while something still holds it.
      | ReplacesEvent
      | ReplacedByEvent
      | QuestionRecipientEndedEvent
      | QuestionEndedWithItsPieceEvent
      | RestoredFromTheArchiveEvent
      // ⚑ **A level this app states**: what its plan lists, as a receipt or a provider's level
      // changes it ({@link sayWhatIsScheduled}).
      | Extract<RuntimeEvent, { type: 'scheduled_work' }>,
    /** See {@link publishOurs} — a deadline's moment, when it is not this one. */
    stamped?: number,
  ): RuntimeEventMessage {
    const ordinal = this.host.takeLedgerOrdinal(session)
    // One reading of the clock for both the row and the wire, so they cannot disagree. ⚑ **398 may
    // hand one in**, and only for a row whose moment is a deadline rather than this instant.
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
