import type { DocumentShownEvent } from '../../../shared/person-documents'
import type {
  MessageSentEvent,
  UserDecisionEvent,
  QueuedMessageEvent,
  UnqueuedMessageEvent,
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
  TranscriptEvent,
} from '../../../shared/conversation-events'
import type { UserTurnEvent } from '../../../shared/human-answer-contracts'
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

/**
 * The recorded kinds `SendBlock.publishOurs` publishes. Recording takes five more that are written
 * straight into the ledger.
 */
export type RecordedOurs =
  // A model or effort pick that was refused.
  | Extract<TranscriptEvent, { type: 'error' }>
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
  | DocumentShownEvent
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
  | RestoredFromTheArchiveEvent
