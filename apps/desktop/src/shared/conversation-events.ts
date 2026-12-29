import type {
  AskHandoffAttempted,
  AskHandoffNotAccepted,
  AskProvenanceUnresolved,
} from './ask-delivery-contracts'
import type { AgentRulesReceipt } from './agent-rules'
import type { ConversationOwnRow } from './conversation-title'
import type { KeptPromptStart } from './instruction-contracts'
import type { UserTurnEvent } from './human-answer-contracts'
import type {
  McpServerRequestedEvent,
  McpServerRequestSettledEvent,
  McpServerRequestWaiting,
} from './mcp-server-requests'
import type { MoveReceipt } from './move-contracts'
import type { DocumentShownEvent } from './person-documents'
import type { InstructionProposedEvent, InstructionSettledEvent } from './own-instructions'
import type {
  QuestionAskedEvent,
  QuestionEndedWithItsPieceEvent,
  QuestionRecipientEndedEvent,
  QuestionWithdrawnEvent,
  RequestEscalatedEvent,
  RequestInterruptedEvent,
  RequestRoutedEvent,
  RequestStrandedEvent,
} from './question-contracts'
import type {
  ProviderFailureReconciliationEvent,
  WorkReconciliationEvent,
  WorkRecoveryEvent,
} from './reconciliation-contracts'
import type { RailPermanence, RefusalRemedy, RefusalTold } from './refusals'
import type {
  WorkClosedEvent,
  WorkGivenEvent,
  WorkInterruptedEvent,
  WorkRebriefedEvent,
  WorkRepliedEvent,
  WorkRestartedEvent,
  WorkRetitledEvent,
  WorkSentEvent,
  WorkStallSetRightEvent,
  WorkStallToldEvent,
  WorkStatusSetEvent,
  WorkTakenBackEvent,
} from './task-contracts'
import type { WhatALaunchGave } from './what-this-agent-was-given'
import type { ActedBy, WhoStoppedIt } from './who-did-it'
import type { PermissionDecision, RuntimeEvent } from '@brobot2/runtime'

export type { InstructionProposedEvent, InstructionSettledEvent } from './own-instructions'
export type { McpServerRequestedEvent, McpServerRequestSettledEvent } from './mcp-server-requests'
export type { TheQuestionItAsks } from './ask-delivery-contracts'
import {
  type MessageSentEvent,
  type QueuedMessageEvent,
  type ReplyUndeliveredEvent,
  type UnqueuedMessageEvent,
} from './message-events'
export {
  MAILBOX_KINDS,
  type MailboxKind,
  type MessageSentEvent,
  type QueuedMessageEvent,
  type ReplyUndeliveredEvent,
  type UnqueuedMessageEvent,
} from './message-events'

/** A decision this app sent for a request card; replay uses it to mark the card settled. */
export interface UserDecisionEvent {
  movedTo?: MoveReceipt
  type: 'user_decision'
  requestId: string
  /** A permission outcome, or how a user-input card was settled. */
  outcome: PermissionDecision['outcome'] | 'answered' | 'rejected'
  /**
   * Who answered; 'a-person' is an app window, not a named human.
   * On a 'cancel' without stopsNothing, howWorkStopped reads it as who asked the stop.
   */
  by?: ActedBy
  /**
   * Only with outcome 'cancel' on a card raised with cancelStopsNothing: no turn was
   * asked to stop, so stop-ask readers skip the row.
   */
  stopsNothing?: true
}

/** Which control a person pressed. Ledger-only: the transcript skips it. */
export interface UserCommandEvent {
  type: 'user_command'
  command:
    | 'closed'
    | 'interrupted'
    | 'interrupted_to_send'
    | 'entered_plan_mode'
    | 'left_plan_mode'
    | 'started_the_plan'
    | 'changed_model'
    | 'changed_effort'
    | 'changed_approval_mode'
  /**
   * The new value, for verbs that have one. Absent means the setting was cleared back to the
   * provider's default.
   */
  target?: string
  /** With 'closed' and 'interrupted': pressed as Stop now or Emergency stop, for every agent. */
  everyAgent?: true
}

/** A note found by listing the notes directory on disk, not reported by a tool call. */
export interface MemoryNoteSeen {
  path: string
  /** Size with links followed; absent when stat fails or it is not a regular file. */
  bytes?: number
  /**
   * Text up to {@link MEMORY_NOTE_TEXT_CAP}. Absent means it was not read (see {@link unread}),
   * not that it was empty.
   */
  text?: string
  /** True when {@link text} is the head of the file and not the whole of it. */
  truncated?: boolean
  /**
   * Why text is absent: readInstructionFile's refusal reason, except 'absent' on a
   * link becomes 'dangling-link'.
   */
  unread?: string
}

/**
 * Notes that appeared in the provider's notes directory during one of our turns,
 * found by listing the disk, not from a tool call. Does not say which session wrote them.
 */
export interface MemoryNoteEvent {
  type: 'memory_note'
  /**
   * 'unfinished' when the listing at the turn's start or end failed, so its notes
   * may predate the turn. Absent on older rows.
   */
  check?: 'finished' | 'unfinished'
  /** The notes that appeared, newest name first. Empty when none appeared or none could be listed. */
  notes: MemoryNoteSeen[]
  /** New notes left out past MEMORY_NOTES_PER_EVENT; absent when none were. */
  dropped?: number
}

/**
 * The conversation launched with the profile's memory index in its prompt.
 * Written at its first launch, not on resume. Claims no recall or tool call.
 */
export interface MemoryLoadedEvent {
  type: 'memory_loaded'
  index: string
  /** Topic files found on disk beside the index, not the panel's capped list. */
  beside: number
  /**
   * When readClaudeAgentMemory began reading the store, taken before its I/O; not
   * the row's ledger time. Absent on older rows.
   */
  lookedAt?: number
}

/**
 * A person's or agent's Stop ask the provider had not answered within waitedMs.
 * Not written for the app's own stop. Names the asker because other asks can land between.
 */
export interface StopUnansweredEvent {
  type: 'stop_unanswered'
  waitedMs: number
  by: WhoStoppedIt
  /** Present exactly when by is 'an-agent'. */
  agent?: string
  /**
   * The asking agent's identity slug, from theIdentityThatAsked as for
   * WorkInterruptedEvent.agentProfile.
   */
  agentProfile?: string
}

/**
 * Written first in each life the host reopens, and after 'launched' on a start that
 * brought the conversation back from the archive. Moves no piece.
 */
export interface ReopenedEvent {
  type: 'reopened'
  /**
   * Set when this app reopened it by itself: 'the-sign-in-was-renewed' after it died on
   * a stale sign-in, 'the-sign-in-moved-on' when restarted for work held for it.
   */
  because?: 'the-sign-in-was-renewed' | 'the-sign-in-moved-on'
  /**
   * Only beside 'the-sign-in-was-renewed': this app replaced the conversation's copy
   * of its sign-in. The window shows A_RENEWED_SIGN_IN_SAYS.
   */
  itsCopyWasReplaced?: true
  /** The sentence saying this start brought the conversation back from the archive, and why. */
  broughtBack?: string
}

/**
 * Read from older rows; nothing writes it now. Its saying names the agent that
 * brought the conversation back from the archive.
 */
export interface RestoredFromTheArchiveEvent {
  type: 'restored_from_archive'
  saying: string
}

/**
 * Written at the start of each life this app starts or reopens. Once a ledger has one,
 * deriveRoutedRequests keeps this app's own questions open past a terminal provider status.
 */
export interface LaunchedEvent {
  type: 'launched'
  /** Which running server session this life can reconnect to. */
  onServer?: { readonly connectionId: string; readonly serverSessionKey: string }
  promptStart?: KeptPromptStart
  /**
   * What this launch gave its agent, filled from the session's launchGave when the
   * row is sent; absent when there was none.
   */
  given?: WhatALaunchGave
  /** The sentence saying the person's provider sign-in was renewed for this launch. */
  loginRenewed?: string
}

/**
 * Last row of a conversation that cannot be reopened. sessionId names its replacement,
 * which receives later messages; its open pieces stall could_not_be_reopened.
 */
export interface ReplacedByEvent {
  type: 'replaced_by'
  /** The conversation that took its place. */
  sessionId: string
}

/** The other end of ReplacedByEvent, in the new conversation's ledger. */
export interface ReplacesEvent {
  type: 'replaces'
  /** The conversation whose place it took. */
  sessionId: string
}

/**
 * Written when this app refuses an agent's tool call: a refusal is a successful call
 * and its tool_result looks like an admitted one. Carries no call id or arguments.
 */
export interface ToolRefusedEvent {
  type: 'tool_refused'
  /**
   * Unqualified tool name. Typed as string so the renderer need not import TOOL_NAMES from
   * main/; the writer, noteRefusal, takes a ToolName.
   */
  tool: string
  /**
   * The refusing door's own rail word. A string for the same reason as {@link tool}: the rail
   * vocabularies live in main/.
   */
  rail: string
  permanence: RailPermanence
  /**
   * Stored even though it can be derived from permanence, so a later build replays what the
   * model was told instead of re-deriving it.
   */
  retryable: boolean
  /** Always written by noteRefusal (null when the rail has none); optional for older rows. */
  remedy?: RefusalRemedy | null
  /**
   * The app-only refusal words (appOnlyRefusalQuote), cut by refusalToldOf; absent
   * when there were none.
   */
  told?: RefusalTold
}

export interface McpServerRequestForAPerson extends McpServerRequestWaiting {
  readonly askerCalled: string
}

/** The durable binding of a normal worker, recorded with its first conversation row. */
export interface WorkerRegisteredEvent {
  type: 'worker_registered'
  identity: string
  identityCreatedAt: number
  giver: string
  number: number
}

/** The durable identity of a service, recorded with its standing root. */
export interface ServiceRegisteredEvent {
  type: 'service_registered'
  identity: string
  identityCreatedAt: number
}

/** A direct change names its author and durable history version without duplicating the text. */
export interface InstructionChangedEvent {
  type: 'instruction_changed'
  readonly conversation: AgentRulesReceipt['conversation']
  readonly profile: AgentRulesReceipt['profile']
  readonly version: AgentRulesReceipt['version']
  readonly previousVersion: AgentRulesReceipt['previousVersion']
  readonly author: AgentRulesReceipt['author']
  readonly replacedPersonVersion: AgentRulesReceipt['replacedPersonVersion']
}

/** A deferred native compaction; the newest record stands, and null consumes the request. */
export interface PendingCompactionEvent {
  readonly type: 'pending_compaction'
  readonly request: { readonly agent: string; readonly reason?: string } | null
}

export type TranscriptEvent =
  | AskHandoffAttempted
  | AskHandoffNotAccepted
  | AskProvenanceUnresolved
  | PendingCompactionEvent
  | WorkReconciliationEvent
  | ProviderFailureReconciliationEvent
  | WorkRecoveryEvent
  | WorkerRegisteredEvent
  | ServiceRegisteredEvent
  | RuntimeEvent
  | UserTurnEvent
  | UserDecisionEvent
  | QueuedMessageEvent
  | UnqueuedMessageEvent
  | UserCommandEvent
  | MemoryNoteEvent
  | MemoryLoadedEvent
  // The seven piece events; they must match PIECE_EVENT_TYPES and events_work_idx.
  | WorkGivenEvent
  | WorkRepliedEvent
  | WorkTakenBackEvent
  | WorkRetitledEvent
  | WorkStatusSetEvent
  | WorkRebriefedEvent
  | WorkClosedEvent
  | RequestRoutedEvent
  | QuestionAskedEvent
  | InstructionProposedEvent
  | InstructionChangedEvent
  | InstructionSettledEvent
  | McpServerRequestedEvent
  | McpServerRequestSettledEvent
  | WorkInterruptedEvent
  | StopUnansweredEvent
  | RequestStrandedEvent
  | RequestInterruptedEvent
  | QuestionWithdrawnEvent
  | QuestionRecipientEndedEvent
  | QuestionEndedWithItsPieceEvent
  | WorkRestartedEvent
  | ReopenedEvent
  | RestoredFromTheArchiveEvent
  | LaunchedEvent
  | ReplacedByEvent
  | ReplacesEvent
  | WorkStallToldEvent
  | WorkStallSetRightEvent
  | MessageSentEvent
  | WorkSentEvent
  | DocumentShownEvent
  | ReplyUndeliveredEvent
  | RequestEscalatedEvent
  | ToolRefusedEvent
  | ConversationOwnRow

export interface WorkAncestryFacts {
  /** Ledger ordinal of the conversation_reset that began the current ancestry, or -1 before any. */
  readonly after?: number
  /** Recorded display facts needed by this receiver before the referenced work arrives. */
  readonly baseline?: readonly PersistedEventInfo[]
  readonly agents: readonly {
    readonly agentId: string
    readonly dispatch?: string
    /** The agent whose tool call dispatched this one. */
    readonly parentAgentId?: string
    readonly complete: boolean
  }[]
  readonly tools: readonly {
    readonly callId: string
    /** Absent until a recorded dispatch identifies the agent that made this call. */
    readonly agentId?: string
  }[]
  readonly dispatches: readonly {
    readonly callId: string
    readonly agentIds: readonly string[]
  }[]
}

export interface WorkAncestryContext {
  readonly missing: readonly { readonly kind: 'agent' | 'tool' | 'dispatch'; readonly id: string }[]
  readonly truncated: boolean
}

export type WorkAncestry =
  | (WorkAncestryFacts & WorkAncestryContext & { readonly update?: false; readonly reset?: true })
  | (WorkAncestryFacts &
      Partial<WorkAncestryContext> & { readonly update: true; readonly reset?: true })

export interface PersistedEventInfo {
  /** Display projection only; the ledger keeps the event's original diagnostic. */
  errorFacts?: import('./error-facts').ErrorFacts
  workAncestry?: WorkAncestry
  ancestryContext?: readonly PersistedEventInfo[]
  requestContext?: readonly PersistedEventInfo[]
  /** Set on assistant_message rows: the prompt this row is the final answer to, or null. */
  humanFinal?: import('./human-answer-contracts').HumanFinalContext | null
  ordinal: number
  /** When it happened, epoch ms — the recorded time, not the moment it was replayed. */
  at: number
  event: TranscriptEvent
}
