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

/**
 * A decision this app sent for a request card. The provider never reports the answer back,
 * so without this row a reopened session shows answered cards as unanswered.
 */
export interface UserDecisionEvent {
  movedTo?: MoveReceipt
  type: 'user_decision'
  requestId: string
  /** A permission outcome, or how a user-input card was settled. */
  outcome: PermissionDecision['outcome'] | 'answered' | 'rejected'
  /**
   * Who answered, derived from the caller by whoDidIt and never stated by the caller. 'a-person'
   * means the window the card was shown on, not a named human. Absent only on rows written
   * before this was recorded. A 'cancel' asks the turn to stop (unless stopsNothing), so
   * readers of who asked work to stop also read this.
   */
  by?: ActedBy
  /**
   * Set only beside outcome 'cancel' for a card raised with cancelStopsNothing (MCP
   * elicitations): the request was cancelled but no turn was asked to stop, so stop-ask readers
   * (howWorkStopped, derivePieces, the store's selectLastAskToStop) skip the row.
   */
  stopsNothing?: true
}

/**
 * Which control a person pressed, only for gestures that have no event of their own. Written
 * at the IPC boundary, so a window close or app quit leaves none. Never carries text the user
 * wrote. Opens no turn, and the renderer ignores it on purpose (ledger-only).
 */
export interface UserCommandEvent {
  type: 'user_command'
  /** A closed set so commands can be counted and grouped in a query. */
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
}

/**
 * A file that appeared in the memory notes directory during this turn. It was seen on disk,
 * not reported as a tool call.
 */
export interface MemoryNoteSeen {
  /** The file, absolute — where it is, so the claim is checkable and the path is pasteable. */
  path: string
  /**
   * Size of the file with links followed. Absent when no size could be measured (not a regular
   * file, or a dangling link), and then no size is shown.
   */
  bytes?: number
  /**
   * Text up to {@link MEMORY_NOTE_TEXT_CAP}. Absent means it was not read (see {@link unread}),
   * not that it was empty.
   */
  text?: string
  /** True when {@link text} is the head of the file and not the whole of it. */
  truncated?: boolean
  /**
   * The reader's reason the text is absent (for example too-large, not-utf8, unreadable, absent,
   * dangling-link; 'symlink' now means a link loop, or comes from an older row). Present only
   * when text is absent.
   */
  unread?: string
}

/**
 * Memory notes that appeared on disk during a turn. Published only for a provider whose memory
 * writes produce no tool call (the gate is in memory-notes.ts). It claims a file was seen in
 * this profile's ad-hoc notes directory, not a tool call and not which session wrote it.
 * Background summary files are not watched.
 */
export interface MemoryNoteEvent {
  type: 'memory_note'
  /**
   * Written at every end of a turn of ours, so a check that found nothing can be told from one
   * that never ran. 'unfinished' when either listing failed. Absent only on older rows, and
   * absent does not mean the check failed.
   */
  check?: 'finished' | 'unfinished'
  /** The notes that appeared, newest name first. Empty when none appeared or none could be listed. */
  notes: MemoryNoteSeen[]
  /**
   * Notes past the per-event cap (MEMORY_NOTES_PER_EVENT), so a capped list never reads as
   * complete.
   */
  dropped?: number
}

/**
 * The conversation launched with the profile's memory index in the prompt. Published once at
 * session creation, before the first turn, and never on resume. It rests on the launch-time
 * disk read, not on system/init, which arrives only with the first turn. It does not claim a
 * recall or a tool call.
 */
export interface MemoryLoadedEvent {
  type: 'memory_loaded'
  /** Absolute path of the index file, naming which store. */
  index: string
  /**
   * Memory files beside the index on disk, not the panel's capped list. 0 is a measured value,
   * not a missing one.
   */
  beside: number
  /**
   * When this app listed and read the store, stamped before any I/O in readClaudeAgentMemory so
   * every fact on the row is from at or after it. It is not the row's ledger time (the provider
   * launch can take seconds) and not when the provider loaded the prompt. Set once at launch;
   * absent on older rows.
   */
  lookedAt?: number
}

/**
 * The host's record that a Stop ask from a person or an agent went unanswered for waitedMs
 * while its turn kept running. Written once per ask, never for the app's own stop or a turn
 * that already ended, and in practice never on Claude. It names the ask by its asker because
 * other asks can land between the two rows.
 */
export interface StopUnansweredEvent {
  type: 'stop_unanswered'
  /** How long this app waited for the provider's answer before saying so — the ask's own bound. */
  waitedMs: number
  /** Who asked, in the same words as {@link WorkInterruptedEvent.by}. */
  by: WhoStoppedIt
  /** The asking conversation — present if and only if {@link by} is `an-agent`, as on the ask. */
  agent?: string
  /**
   * The asking agent's identity slug, from the same builder as
   * {@link WorkInterruptedEvent.agentProfile} and under the same rules. Absent for a person's
   * ask, an unknown identity, or older rows.
   */
  agentProfile?: string
}

/**
 * The host's first row of every life it reopens (a person's Reopen or an agent's wake),
 * needed because Claude writes nothing until its first turn. It is not a provider status or
 * session row, moves no piece, and names nobody.
 */
export interface ReopenedEvent {
  type: 'reopened'
  /**
   * Set only when this app reopened by itself. 'the-sign-in-was-renewed': a Claude child died on
   * a revoked sign-in and a newer valid token was found; nothing was re-sent.
   * 'the-sign-in-moved-on': an idle child held an outdated sign-in and was restarted on the
   * current one, and its session-scoped approvals were lost.
   */
  because?: 'the-sign-in-was-renewed' | 'the-sign-in-moved-on'
  /**
   * Only beside 'the-sign-in-was-renewed': this conversation's copy of its Codex sign-in was
   * replaced with a fresher copy of the same account. The window's wording is
   * A_RENEWED_SIGN_IN_SAYS.
   */
  itsCopyWasReplaced?: true
  /**
   * The sentence that says this start brought the conversation back from the archive, and what
   * brought it: who gave it work or wrote to it, an answer to its question, or a person opening it.
   * Absent on every other reopen.
   */
  broughtBack?: string
}

/**
 * An agent brought this conversation back from the archive, to the lists, and sent it nothing: the
 * sentence that says so and names the agent, written before the conversation carries on. A start
 * that brings one back says it on its own row ({@link ReopenedEvent.broughtBack}).
 */
export interface RestoredFromTheArchiveEvent {
  type: 'restored_from_archive'
  saying: string
}

/**
 * First app row of every life this app starts or reopens. From this row on, a terminal
 * provider status abandons only the requests the provider held, while questions this app
 * asked stay open (deriveRoutedRequests).
 */
export interface LaunchedEvent {
  type: 'launched'
  /** Which running server session this life can reconnect to. */
  onServer?: { readonly connectionId: string; readonly serverSessionKey: string }
  promptStart?: KeptPromptStart
  /**
   * What this launch gave its agent, every text in full ({@link WhatALaunchGave}). Absent on older
   * rows, and on a launch with no instruction reader.
   */
  given?: WhatALaunchGave
  /**
   * The person's own login had expired and their provider's program renewed it for this launch: the
   * sentence that tells them so. Absent otherwise.
   */
  loginRenewed?: string
}

/**
 * Last row of a conversation that can never be reopened (its provider no longer has it, or
 * never named it), so a new conversation for the same agent took its place. Its open work
 * stalls could_not_be_reopened, and later messages go to {@link sessionId}.
 */
export interface ReplacedByEvent {
  type: 'replaced_by'
  /** The conversation that took its place. */
  sessionId: string
}

/**
 * The other end of {@link ReplacedByEvent}: written right after 'launched' in the new
 * conversation.
 */
export interface ReplacesEvent {
  type: 'replaces'
  /** The conversation whose place it took. */
  sessionId: string
}

/**
 * Written by this app where it refuses an agent's tool call, because a refusal is a
 * successful call and the provider's tool_result looks the same as an admitted one. It
 * carries no call id, since none reaches the tool layer on either provider, and never carries
 * the request's arguments.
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
  /** How long the refusal is expected to be true for — a member of `RAIL_PERMANENCES`. */
  permanence: RailPermanence
  /**
   * Stored even though it can be derived from permanence, so a later build replays what the
   * model was told instead of re-deriving it.
   */
  retryable: boolean
  /**
   * What the app told the caller it could do instead: a word from a closed list that carries no
   * request data. Always written, null included; optional only for older rows. Absent, null or
   * an unknown word draws nothing.
   */
  remedy?: RefusalRemedy | null
  /**
   * The full refusal sentence the caller was given, without the 'refused (<rail>): ' prefix,
   * because the receipt keeps only its start. Bounded by refusalToldOf. Absent on older rows or
   * when the payload had no sentence.
   */
  told?: RefusalTold
}

/** One MCP server request waiting on a person, as the window reads it: with what its asker is called. */
export interface McpServerRequestForAPerson extends McpServerRequestWaiting {
  /** What the asking conversation is called, for the card's "reopens …". */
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
  | ReplyUndeliveredEvent
  | RequestEscalatedEvent
  | ToolRefusedEvent
  // A conversation's title and its current rules, in its own ledger; the newest of each stands.
  | ConversationOwnRow

/** Recorded provider work relationships, in first-observed order. */
export interface WorkAncestryFacts {
  /** Native ordinal of the reset beginning this provider life; -1 precedes its first life. */
  readonly after?: number
  /** Recorded display facts needed by this receiver before the referenced work arrives. */
  readonly baseline?: readonly PersistedEventInfo[]
  readonly agents: readonly {
    readonly agentId: string
    readonly dispatch?: string
    /** Immediate parent supplied by core; the complete chain consists of these canonical links. */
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

/** One recorded entry with the ordinal it was published under — the transcript, replayable. */
export interface PersistedEventInfo {
  /** Display projection only; the ledger keeps the event's original diagnostic. */
  errorFacts?: import('./error-facts').ErrorFacts
  workAncestry?: WorkAncestry
  ancestryContext?: readonly PersistedEventInfo[]
  /** Canonical human-final association for this history row; null means it is not selected. */
  humanFinal?: import('./human-answer-contracts').HumanFinalContext | null
  ordinal: number
  /** When it happened, epoch ms — the recorded time, not the moment it was replayed. */
  at: number
  event: TranscriptEvent
}
