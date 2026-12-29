export type TaskState = (typeof TASK_STATES)[number]

/**
 * Every `waiting-on-…` state, taken from the prefix so a new one cannot be missed here. The bare
 * `waiting` (a brief still in a mailbox) is not one.
 */
export type TaskWait = Extract<TaskState, `waiting-on-${string}`>

/** The waits a conversation can be in. The three left out are said on the piece only. */
export type ConversationWait = Exclude<
  TaskWait,
  'waiting-on-the-person-who-asked' | 'waiting-on-the-person-who-wrote' | 'waiting-on-purpose'
>

export type TaskStallCause = (typeof TASK_STALL_CAUSES)[number]

export type TaskOutcome = (typeof TASK_OUTCOMES)[number]

export type AgentMessageKind = (typeof AGENT_MESSAGE_KINDS)[number]

/**
 * What a giver is told about a piece it gave out, as facts, riding the turn that carries the words.
 * The giver cannot read the owner's ledger, so this is a snapshot taken when the report was made.
 * Built by `workAnswered` and `workUndriven` in `reply-rails.ts`.
 */
export interface WorkReport {
  readonly piece: string
  readonly label: string
  /** The conversation the work is with: the report's subject, not the author of its words. */
  readonly owner?: string
  /** Where the piece stood when this was reported. */
  readonly state: TaskState
  /** Absent until a reply has landed. */
  readonly outcome?: TaskOutcome
  /** Ids of what the reply handed in, never paths. */
  readonly resources?: readonly string[]
  /**
   * The owner's claim that a person has to move next. Absent on an `answered` report means no; on
   * any other, nobody has said.
   */
  readonly needsUserAction?: true
  /**
   * Set when and only when `state` is `stalled`. A stored report may name the retired
   * `conversation_ended`, so a reader words it through a lookup, not {@link undrivenSentence}.
   */
  readonly stalledBecause?: TaskStallCause
}

/**
 * The owner's claim, as the mark on the work row. It is a claim and must not be drawn as a summons.
 */
export const A_PERSON_MUST_ACT = 'a person has to act'

/** The same claim in the words a parent agent is sent. */
export const A_PERSON_MUST_ACT_SENTENCE = `${A_PERSON_MUST_ACT} before this can go further`

/**
 * Every state a task can be in. Tests loop over this, not a literal list, so they stay exhaustive.
 */
export const TASK_STATES = [
  'waiting',
  'working',
  /**
   * The holder asked its giver a question about this piece. Composed above the fold
   * ({@link composeWhatEachPieceIsWaitingOn}), where it wins over the other waits.
   */
  'waiting-on-an-answer',
  /**
   * The holder raised something only a person can settle. A permission names no piece, so every open
   * piece the conversation holds reads this.
   */
  'waiting-on-a-person',
  /**
   * This piece handed work out and that work is still open, read from the hand-over rows and never
   * from a child looking idle. It is not stalled: a stall is reported on the child's own piece.
   */
  'waiting-on-a-worker',
  /**
   * A person gave the piece, and a turn their words opened ended on its own with it open. Written by
   * the fold, with no stall cause and no notice; a delivery that drives it makes it `working` again.
   */
  'waiting-on-the-person-who-asked',
  /**
   * The holder answered a person and left the given piece open, so it waits on that person's
   * next words. Informational notes preserve this wait. A substantive delivery or the holder
   * explicitly working the piece drives it again; a reply, close or take-back ends it.
   * The giver keeps waiting on the holder and receives no stall notice for this state.
   */
  'waiting-on-the-person-who-wrote',
  /**
   * Its holder or giver marked it as waiting on purpose, with a status line saying what for. It
   * reads so instead of `working`, a wait on a person, or a stall the mark outlasts
   * ({@link A_WAIT_ON_PURPOSE_OUTLASTS}), until a new brief, a follow-up naming it, or a status
   * line without the mark. Said on the piece only.
   */
  'waiting-on-purpose',
  /**
   * Nothing is driving the work, and the engine saw what stopped it ({@link PieceRow.stalledBecause});
   * never a timer. Still open: a late reply lands as `answered`.
   */
  'stalled',
  'answered',
  /**
   * The giver took the work back. An owner mid-turn on it keeps running and is told, but may no longer
   * reply.
   */
  'withdrawn',
  /** Closed without a reply: the work itself is over. An owner mid-turn on it is told to stop. */
  'closed',
] as const

/**
 * The closed states are the ones somebody decided. Everything else, a stall included, leaves the
 * work open so a late reply can still land.
 */
export const TASK_IS_OPEN: Readonly<Record<TaskState, boolean>> = {
  waiting: true,
  working: true,
  'waiting-on-an-answer': true,
  'waiting-on-a-person': true,
  'waiting-on-a-worker': true,
  'waiting-on-the-person-who-asked': true,
  'waiting-on-the-person-who-wrote': true,
  'waiting-on-purpose': true,
  stalled: true,
  answered: false,
  withdrawn: false,
  closed: false,
}

/** What the engine saw stop the work being driven. None of them claims why the agent stopped. */
export const TASK_STALL_CAUSES = [
  /**
   * The turn ended (`completed` or `failed`) with no reply. Someone may have asked it to stop first
   * ({@link PieceRow.stalledBy}).
   */
  'turn_ended',
  /** Somebody stopped the turn, a Close or a quit mid-turn included. */
  'turn_interrupted',
  /**
   * The app went away with the work under way; the next launch records it
   * ({@link WorkRestartedEvent}).
   */
  'app_restarted',
  /**
   * The message carrying the work ended unsent (`message_unqueued: 'abandoned'`). Several things do
   * that, not only the app stopping, so the sentence for it must not say the app stopped.
   */
  'message_never_sent',
  /**
   * The conversation can never be reopened and a new one took its place, holding none of its work.
   */
  'could_not_be_reopened',
  /**
   * The conversation ended while the piece waited on background commands, which stopped with it
   * ({@link PieceRow.stoppedInTheBackground}).
   */
  'background_stopped',
  /** The provider refused the turn for its usage limit ({@link PieceRow.stoppedOnALimit}). */
  'provider_limited',
  /**
   * The provider refused the login or saved key the conversation started with
   * ({@link PieceRow.stoppedOnALogin}).
   */
  'login_refused',
  /**
   * The provider would not bill the account. Unlike a usage limit no reset ends it: a person has to pay.
   */
  'billing_refused',
  /**
   * The app went away with its turn running, several times in a row, so the app does not go on with
   * it by itself ({@link WorkRestartedEvent.inARow}).
   */
  'cut_off_in_a_row',
  /**
   * Its server was removed. Not in the ledger: read for as long as it is so
   * ({@link composeWhatEachPieceIsWaitingOn}).
   */
  'server_removed',
] as const

/**
 * `blocked`: not done, and somebody else may unblock it. `failed`: nothing further to try. Neither
 * says whether a person must act; done work can still need one.
 */
export const TASK_OUTCOMES = ['done', 'blocked', 'failed'] as const

/**
 * What one agent's message to another is: `follow-up` when it is about a piece the sender gave that
 * conversation, else `note`. No message gives work, and a reply is not one of these.
 */
export const AGENT_MESSAGE_KINDS = [
  /** For information. */
  'note',
  /** About work already given. */
  'follow-up',
] as const

/** Whether a stored value is a current kind. Old rows may hold the retired `work`. */
export function isAgentMessageKind(value: unknown): value is AgentMessageKind {
  return typeof value === 'string' && (AGENT_MESSAGE_KINDS as readonly string[]).includes(value)
}

/**
 * A shape check on a stored value, enough to print it. Reports from before pieces had `piece` and
 * `label` fail it and draw as plain words.
 */
export function isAWorkReport(value: unknown): value is WorkReport {
  if (typeof value !== 'object' || value === null) return false
  const one = value as Partial<WorkReport>
  return (
    typeof one.piece === 'string' && typeof one.label === 'string' && typeof one.state === 'string'
  )
}
