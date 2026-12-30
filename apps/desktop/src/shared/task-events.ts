/**
 * The work events a conversation's ledger records: given, replied, taken back, retitled, status,
 * rebriefed, sent, closed, interrupted, restarted and stall notices.
 */
import type { TaskStallCause, TaskOutcome } from './work-report-contracts'
import type { ActedBy, WhoStoppedIt } from './who-did-it'
import type { ModelAndEffort } from './model-choice-contracts'
import type { GivenFolder } from './work-folders'

/**
 * What a piece marked as waiting on purpose waits on: another piece, or a question its holder
 * asked an agent; a question or to-do its holder raised that waits on a person; a time the app
 * wakes its holder at; or a scheduled job or background task in its holder's conversation.
 */
export type WaitOn =
  | { readonly kind: 'agent'; readonly piece: string; readonly label: string }
  | { readonly kind: 'agent'; readonly request: string }
  | { readonly kind: 'person'; readonly request: string }
  | { readonly kind: 'time'; readonly at: number }
  | { readonly kind: 'event'; readonly job: string }
  | { readonly kind: 'event'; readonly background: string }

/**
 * Opens a piece in its owner's ledger. A piece's state is never stored: derivePieces
 * (shared/tasks.ts) folds it from the owner's ledger, so this event and the work row are written
 * in one transaction (SessionStore.recordGive). Written only once the brief is delivered or
 * queued, so a failed send leaves no piece. A root has no work_given.
 */
export interface WorkGivenEvent {
  type: 'work_given'
  /** `work_<uuid>`, minted in the main process, never supplied by a caller. */
  piece: string
  /** The label (`W1.2`), carried so readers need not walk the parents to name the piece. */
  label: string
  /**
   * The id of the piece this one was given under — the giver's own piece, a root or not; for work
   * taken on for a person, the owner's own root.
   */
  parent: string
  /** `null` when a person asked for it (work taken on with take_on_work). */
  givenBy: string | null
  /** What the piece is called — bounded by `PIECE_TITLE_CHARS` at the door. */
  title: string
  /**
   * The work, verbatim, as it was sent to the owner as a turn — or as the owner wrote it down when
   * it took the work on.
   */
  brief: string
  definitionOfDone?: string
  /**
   * The held message carrying the brief. Absent (never null) when the brief went straight out or
   * the work was taken on, so the fold starts the piece working; present, it starts waiting and
   * pairs with message_unqueued of the same id.
   */
  messageId?: string
  /**
   * The folder the give named: the new conversation's working folder, or a grant on an existing
   * one while this piece is open. Absent on older gives, and an older row's folder is never read
   * as a grant.
   */
  givenFolder?: GivenFolder
  /**
   * The model and effort a give to a service asked for, judged at the give and applied when its
   * piece's turn comes; absent when it asked for none.
   */
  asked?: ModelAndEffort
}

/**
 * The owner's reply, in its own ledger. It carries no destination (the giver is on the piece's
 * row), and it is written whether or not the reply message reached the giver.
 */
export interface WorkRepliedEvent {
  type: 'work_replied'
  piece: string
  outcome: TaskOutcome
  /**
   * The reply as stored, also the piece's final status line. A long reply is kept whole as a
   * resource, and this holds its opening and a pointer to that resource.
   */
  summary: string
  /** The agent's own words about what it saved, or why it saved none. */
  savedMethod?: string
  /** work_resource ids the reply handed in; often empty. */
  resources: readonly string[]
  resultDocument?: string
  /** The owner's claim that a person must act next; recorded only, it changes nothing. */
  needsUserAction?: true
}

/**
 * A take-back (withdraw_task), in the owner's ledger; deriveRoutedRequests also reads it to close
 * the questions the owner asked about the piece.
 */
export interface WorkTakenBackEvent {
  type: 'work_taken_back'
  piece: string
  /** The conversation that took it back, or `null` for a person. */
  by: string | null
  /** When present, takes precedence over legacy by attribution. */
  actor?: ActedBy
}

/**
 * A new title (update_work or a person's rename), in the owner's ledger; the newest stands, and
 * it is also how a root, which has no work_given, gets its title.
 */
export interface WorkRetitledEvent {
  type: 'work_retitled'
  piece: string
  title: string
  /** The conversation that set it, or `null` for a person's rename. */
  by: string | null
  /** When present, takes precedence over legacy by attribution. */
  actor?: ActedBy
}

/** A piece's status line (update_work), in the owner's ledger; the newest line stands. */
export interface WorkStatusSetEvent {
  type: 'work_status_set'
  piece: string
  line: string
  by: string
  /**
   * The line says the piece waits on purpose, until a new brief, a follow-up naming it, or a line
   * without this mark. It then reads `waiting-on-purpose` over a drive's end, a wait on a person
   * and the stalls `A_WAIT_ON_PURPOSE_OUTLASTS` allows; other stalls still show.
   */
  waiting?: true
  /** What it waits on; absent on older marks. */
  on?: WaitOn
}

/**
 * A brief or done-condition revision in the owner's ledger. A giver revises agent-given work;
 * the holder may revise personal work. A condition-only revision preserves the brief and its drive.
 */
export interface WorkRebriefedEvent {
  type: 'work_rebriefed'
  piece: string
  brief?: string
  definitionOfDone?: string
  by: string
  /**
   * The piece's still-held give message this brief rides, whose send reads the newest brief;
   * absent when the brief went as its own turn.
   */
  messageId?: string
  /**
   * Its brief is held for the holder's next input, so the holder's wait on purpose ends when that
   * brief is sent, not at this row. A brief revision without it ends the wait here; a revision of
   * only the done condition does not.
   */
  held?: true
}

/**
 * The giver's own record of what it gave (a give or new brief), title and brief whole, so its
 * card can draw the full brief after a restart; the piece fold never reads it.
 */
export interface WorkSentEvent {
  type: 'work_sent'
  piece: string
  label: string
  as: 'given' | 'rebriefed'
  /** The conversation holding the piece, which the words went to. */
  to: string
  /** Its title, whole, as it stood when the words went. */
  title: string
  brief: string
  /** The folder grant as the giver made it (WorkGivenEvent.givenFolder). */
  givenFolder?: GivenFolder
}

/**
 * A close without a reply (update_work), in the owner's ledger; deriveRoutedRequests also reads
 * it to close the owner's questions about the piece.
 */
export interface WorkClosedEvent {
  type: 'work_closed'
  piece: string
  /** The conversation that closed it, or `null` for a person. */
  by: string | null
  /** When present, takes precedence over legacy by attribution. */
  actor?: ActedBy
}

/**
 * A request to stop this conversation's work, and who asked. Unlike user_command, which records a
 * person's control press, this is written for a person or an agent. It is written before the
 * provider is asked, so the row exists even if the interrupt never returns, and it lands on the
 * turn that is still open.
 */
export interface WorkInterruptedEvent {
  type: 'work_interrupted'
  /** The reason supplied with an explicit stop. */
  reason?: string
  /** About the caller, not the conversation; the app's own stops write no row at all. */
  by: WhoStoppedIt
  /**
   * Present iff by is an-agent; the agent's session id, not its caller id, so the row joins to
   * that conversation's ledger.
   */
  agent?: string
  /**
   * The asking agent's identity slug (never a display name), written only beside agent. Absent
   * when unknown, and readers then say 'an agent', never the session handle; dropped on replay if
   * malformed.
   */
  agentProfile?: string
  /** A person's Stop now or Emergency stop, for every agent: what waits here goes after Resume. */
  everyAgent?: true
  /** The person changed what waits after Resume while joining the same provider interrupt. */
  joinedPendingStop?: true
}

/**
 * Written at launch (SessionStore.settleRestartedWork) for a conversation whose open pieces were
 * waiting or working when the app went away. It stalls them, never closes them, and since they
 * are then stalled the next launch writes nothing.
 */
export interface WorkRestartedEvent {
  type: 'work_restarted'
  /**
   * Only these pieces stall, so a piece given later is untouched; a row without it stalls nothing.
   */
  pieces?: readonly string[]
  /** Its turn was cut off several times in a row, so the app does not go on with it by itself. */
  inARow?: true
}

/**
 * A receipt in the giver's ledger that it was told a piece it gave is not being driven;
 * derivePieces never reads it, and a receipt whose held message was abandoned or cancelled does
 * not count (SessionStore.workReportedTo).
 */
export type WorkStallTold = WorkStallToldEvent | WorkStallSetRightEvent

/** The only receipt this app still writes. */
export interface WorkStallToldEvent {
  type: 'work_stall_told'
  piece: string
  /** Older receipts may name conversation_ended, a cause no longer in TaskStallCause. */
  cause: TaskStallCause
  how: 'pushed'
  /** The held message carrying the notice; absent means it was sent directly. */
  messageId?: string
}

/**
 * Receipts older builds wrote; nothing writes them now, but ledgers hold them and they still
 * count as told.
 */
export interface WorkStallSetRightEvent {
  type: 'work_stall_told'
  piece: string
  /** Only set-right sent a message; the others sent nothing. */
  how: 'set-right' | 'its-own-wake' | 'its-own-question' | 'its-own-brief'
  /** Absent means sent; never present on the three that sent nothing. */
  messageId?: string
}
