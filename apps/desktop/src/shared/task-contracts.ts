import type {
  TaskState,
  ConversationWait,
  TaskStallCause,
  TaskOutcome,
} from './work-report-contracts'
import type { RuntimeEvent, ProviderTurnBlock, TurnLimit } from '@brobot2/runtime'
import type { ActedBy, StopAsker } from './who-did-it'
import type { ModelAndEffort } from './model-choice-contracts'
import type { GivenFolder } from './work-folders'
import type { WaitOn } from './task-events'
export {
  type WaitOn,
  type WorkClosedEvent,
  type WorkGivenEvent,
  type WorkInterruptedEvent,
  type WorkRebriefedEvent,
  type WorkRepliedEvent,
  type WorkRestartedEvent,
  type WorkRetitledEvent,
  type WorkSentEvent,
  type WorkStallSetRightEvent,
  type WorkStallTold,
  type WorkStallToldEvent,
  type WorkStatusSetEvent,
  type WorkTakenBackEvent,
} from './task-events'

/** Work a conversation gave has a giver; work a person gave has nobody to tell. */
export type PieceAConversationGave = PieceRow & { readonly giver: string }

/** Work given out, as read by the conversation that gave it. */
export interface WorkGivenOut {
  /** Null is known absence; omitted when the ledger read was incomplete. */
  readonly definitionOfDone?: string | null
  readonly piece: string
  readonly label: string
  /** The newest title, whoever set it. */
  readonly title: string
  /**
   * Composed before it gets here ({@link composeWhatEachPieceIsWaitingOn}), so the Work tab and
   * `list_tasks` say the same thing; it can be a {@link TaskWait}.
   */
  readonly state: TaskState
  /** Absent, never null. */
  readonly outcome?: TaskOutcome
  readonly needsUserAction?: true
  readonly stalledBecause?: TaskStallCause
  /**
   * The identity slug behind {@link PieceRow.owner}, resolved in main: the window's roster may not
   * yet hold a conversation created since it mounted. `null`: the conversation has no identity.
   */
  readonly givenToProfile: string | null
  /** The conversation that holds the work ({@link PieceRow.owner}). */
  readonly holder: string
  /** Epoch ms the piece was given. */
  readonly givenAt: number
  /** The folder the give named, and how. */
  readonly givenFolder?: GivenFolder
}

/** One status line about a piece, and who set it when. */
export interface StatusLine {
  /** Source event ordinal in the conversation ledger. */
  readonly revision?: number
  readonly text: string
  /** The conversation that set it — its owner for a reply's summary. */
  readonly by: string
  /** Epoch ms of the row that set it. */
  readonly at: number
  /** The line marks the piece as waiting on purpose, until a new brief or a follow-up names it. */
  readonly waiting?: true
  /**
   * What the wait is on. ⚑ Absent on a line marked waiting: a wait from before a wait named its
   * target, which needs classifying.
   */
  readonly on?: WaitOn
}

/** The usage limit a stall's turn ended on. */
export interface StoppedOnALimit {
  readonly provider: TurnLimitOnTheRow['provider']
  readonly resetsAt?: number
  /** The provider's name for the limit, when it named one. */
  readonly window?: string
}

/** Whether the conversation has been reopened on the current login since its turn failed. */
export interface StoppedOnALogin {
  readonly reopened: boolean
  /** The refused login was a saved API key, so the words name the key and where to check it. */
  readonly onAKey?: true
  /** Claude's and Codex's refusals have different remedies. Absent reads as Claude's. */
  readonly provider?: TurnLimitOnTheRow['provider']
  /** The server its connection runs on, whose sign-in it lacked; absent on this computer. */
  readonly server?: string
}

/** Whose login a stall was on, and the server it ran on, as the fold records them. */
export const whereALoginWas = (from: {
  readonly provider?: TurnLimitOnTheRow['provider']
  readonly server?: string
}): Pick<StoppedOnALogin, 'provider' | 'server'> => ({
  ...(from.provider === undefined ? {} : { provider: from.provider }),
  ...(from.server === undefined ? {} : { server: from.server }),
})

/** The `limit` a `turn` row carries. */
export type TurnLimitOnTheRow = NonNullable<Extract<RuntimeEvent, { type: 'turn' }>['limit']>

/**
 * One piece of work, as derived: every field is copied off {@link WorkGivenEvent} or folded from
 * later events, so a rebuild from the ledger gives the same rows. The one thing handed in is the
 * conversation's provider. A conversation's root is never a row.
 */
export interface PieceRow {
  /** `work_<uuid>`, off the give. What every door that names a piece takes, beside its label. */
  readonly piece: string
  /** The label a person and a model say out loud, `W1.2` — off the give, never recomputed. */
  readonly label: string
  /** The id of the piece this one was given under. */
  readonly parent: string
  /**
   * What the piece is called — the give's title, then the newest `work_retitled` about it, whoever
   * wrote it.
   */
  readonly title: string
  /**
   * The work, verbatim — the give's brief, then the newest `work_rebriefed` about it: the brief its
   * giver last set.
   */
  readonly brief: string
  /** Null is known absence; omitted when the ledger read was incomplete. */
  readonly definitionOfDone?: string | null
  /** The conversation that gave the work, or `null` for a person (`take_on_work`). */
  readonly giver: string | null
  /**
   * The conversation the work was given to: the ledger this row was folded from, so no event names it.
   */
  readonly owner: string
  /** The current recorded provider failure on this work, scoped to the owner's terminal ordinal. */
  readonly providerTurnFailure?: {
    readonly turnOrdinal: number
    readonly message: string
    readonly code?: string
    readonly because?: ProviderTurnBlock['because']
    readonly limit?: TurnLimit
    /** What to do next, where the reason alone doesn't say. */
    readonly nextStep?: string
  }
  /** Epoch ms of the give — the `at` of the event, not of anything derived from it. */
  readonly givenAt: number
  /** Included only by the closing-block read, from an observed state or status revision. */
  readonly lastRecordedChangeAt?: number | null
  /** `354`'s held-message id, or null when the brief went straight out. */
  readonly messageId: string | null
  /**
   * {@link derivePieces} writes only the waits said on the piece alone (see
   * {@link ConversationWait}); a row handed to a surface can also carry a composed one.
   */
  readonly state: TaskState
  /** Epoch ms it closed, or null while open (`stalled` is open). */
  readonly endedAt: number | null
  /**
   * The conversation whose act closed it: the owner for a reply, the row's `by` for a take-back or
   * close. `null` while open, and when the row that ended it names nobody (a cancelled held brief).
   */
  readonly endedBy: string | null
  readonly endedByActor?: ActedBy
  /** Null means no reply has landed. */
  readonly outcome: TaskOutcome | null
  /**
   * Non-null if and only if `state` is `stalled`. Anything that leaves `stalled` clears it together
   * with `stalledAt` and `stalledBy`.
   */
  readonly stalledBecause: TaskStallCause | null
  /**
   * Non-null exactly when `stalledBecause` is. It dates the stall, which may not be the
   * conversation's last turn.
   */
  readonly stalledAt: number | null
  /**
   * Who asked the turn it stalled in to stop; not necessarily who ended it, since a provider may
   * finish the turn anyway. `null` when nobody did or no row says.
   */
  readonly stalledBy: StopAsker | null
  /**
   * A question this piece's holder had put to its giver was still unanswered when the app went away.
   * Permission cards do not count. It stays set after the work is answered.
   */
  readonly questionLostAtRestart: boolean
  /**
   * What is still running in the background while a drive has ended with this work open; the row reads
   * `working` meanwhile. Never an empty list.
   */
  readonly inTheBackground?: readonly string[]
  /**
   * How many open pieces are ahead of it at the service it is queued on — present only on a piece
   * a service holds whose brief was never handed over, as the host draws a giver's board.
   */
  readonly queuedBehind?: number
  /**
   * When the piece being worked on at that service stalled — present beside {@link queuedBehind}
   * only while that piece is stalled, so a caller waiting behind it sees why it waits.
   */
  readonly queueStalledAt?: number
  /**
   * What was running in the background when its conversation ended. Read only while `stalled`: a row
   * driven again keeps it, unread, until its next stall.
   */
  readonly stoppedInTheBackground?: readonly string[]
  /** Set at a `provider_limited` stall. Read only while `stalled`. */
  readonly stoppedOnALimit?: StoppedOnALimit
  /** Set at a `login_refused` stall. Read only while `stalled`. */
  readonly stoppedOnALogin?: StoppedOnALogin
  /**
   * Set on a `stalled` row an interrupt cut while the next turn may still go back to it; the giver's
   * notice waits for that turn. Never stored.
   */
  readonly aTurnMayGoBackToIt?: true
  /** Ids of what the reply handed in, never paths. Empty until a reply lands. */
  readonly resources: readonly string[]
  readonly resultDocument?: string
  /** The owner's report from its reply, without an app attestation of a saved file. */
  readonly savedMethod?: string
  /**
   * The reply's summary, or null until one lands. A long one is kept whole as a resource and this
   * holds its start and a pointer. `list_tasks` shows it only when {@link answerReachedNobody}.
   */
  readonly summary: string | null
  /**
   * A `reply_undelivered` row in the holder's ledger says the answer reached no conversation, whether
   * it was refused or held and then lost. `false` means no row says so, not that it arrived.
   */
  readonly answerReachedNobody: boolean
  /** The agent said a person has to move first. `false` without a reply means nobody has said. */
  readonly needsUserAction: boolean
  /** The newest `work_status_set` about it or its reply's summary, whichever came last. */
  readonly statusLine: StatusLine | null
  /**
   * On a piece read as `waiting-on-purpose`, the state the fold sees under the mark: what a
   * launch's sweep judges, and what the piece reads again once the mark ends.
   */
  readonly parkedOver?: TaskState
  /**
   * The folder the give named. A `grant` lets the holder also work there while the piece is open.
   */
  readonly givenFolder?: GivenFolder
  /** The model and effort its give asked for ({@link WorkGivenEvent.asked}); absent: none. */
  readonly asked?: ModelAndEffort
  /**
   * `true` once the give went straight out or its held message was `sent`. A folder grant rides only
   * the turn that carries the brief. Not the same as `state`.
   */
  readonly briefHandedOver?: true
}

/** The few fields of a piece the work reads give back. */
export type StateWork = Pick<
  PieceRow,
  'piece' | 'parent' | 'owner' | 'state' | 'givenAt' | 'label' | 'stalledAt'
>

/**
 * What one conversation is waiting on, read once and used for both a piece row
 * ({@link composeWhatEachPieceIsWaitingOn}) and the conversation ({@link theWaitAConversationIsIn}),
 * which share one precedence.
 */
export interface WhatAConversationIsWaitingOn {
  /** Pieces it has an unanswered question about, asked of {@link PieceRow.owner}. */
  readonly answers: ReadonlySet<string>
  /** It raised something only a person can settle. A permission names no piece. */
  readonly aPerson: boolean
  /** Pieces with an open piece given under them, read from what this conversation gave. */
  readonly childrenOpen: ReadonlySet<string>
  /** The server it runs on was removed, and not added again. */
  readonly itsServerWasRemoved?: boolean
}

/**
 * Where the work a conversation holds stands, for a surface that draws it idle: idle alone does not
 * say whether that work is answered or stalled.
 */
export type HeldWork =
  | { readonly state: 'stalled' }
  | { readonly state: 'answered'; readonly outcome: TaskOutcome | null }

/** One conversation and the wait it is in. Ids only: `agentName` does the naming. */
export interface ConversationWaiting {
  /** The conversation's own id — what every other door on this wire calls `sessionId`. */
  readonly conversation: string
  /** The identity this conversation runs as. */
  readonly identity: string
  /**
   * `null` means nothing recorded and readable is outstanding (see
   * {@link WhatEachConversationIsWaitingOn.rowsUnread}). The window reads `needsYou`,
   * `waitingOnTheAnswerOf` and `waitingOnTheWorkOf`, and this only when a reading has none of them.
   */
  readonly waiting: ConversationWait | null
  /** {@link whereTheWorkItHoldsStands} over its composed rows. */
  readonly work: HeldWork | null
  /** A person's answer or approval is waiting in it (`RuntimeHost.whoOwesIt`). Absent: not read. */
  readonly needsYou?: boolean
  /** What to call the conversation its question went to, or `null`. */
  readonly waitingOnTheAnswerOf?: string | null
  /** When it asked that question, epoch ms, or `null`; absent is *not read*, as above. */
  readonly waitingOnTheAnswerSince?: number | null
  /**
   * What to call each conversation holding open work it gave, oldest give first. Absent: not read.
   */
  readonly waitingOnTheWorkOf?: readonly string[]
  /** When it gave out the oldest of that open work, epoch ms, or `null`; absent is *not read*. */
  readonly waitingOnTheWorkSince?: number | null
  /**
   * The open work it gave whose holder has stopped with it ({@link StoppedWork}), oldest give
   * first. These pieces are not in {@link waitingOnTheWorkOf}: nothing is driving them, so this
   * conversation is not waiting on their holders. Absent is *not read*, as above.
   */
  readonly stoppedWork?: readonly StoppedWork[]
}

/**
 * A piece a conversation gave whose holder has stopped with it open: its turn ended with the
 * piece open, it asked no question about it and handed none of it out, it isn't parked on purpose,
 * and nothing is on its way to it (no start, no running turn, no words held for it).
 */
interface StoppedWork {
  /** The piece's id. */
  readonly piece: string
  /** Its label, such as `W6.4.1`. */
  readonly label: string
  /** What to call the conversation holding it: its agent's name. */
  readonly holder: string
  /** The conversation holding it, by id: where a person looks. */
  readonly holderConversation: string
  /** When it stopped, epoch ms. */
  readonly at: number
}

/**
 * What every running conversation is waiting on, as of one moment. Separate from
 * {@link WhatIsBeingDone}, which reads no store: these are ledger facts. Every running conversation
 * appears, `waiting: null` included, so "waiting on nothing" differs from "not covered".
 */
export interface WhatEachConversationIsWaitingOn {
  /** The moment every row below had been read by. */
  readonly readAt: number
  readonly conversations: readonly ConversationWaiting[]
  /**
   * Ledger rows these reads could not read. Above `0`, a `waiting` below may be narrower than the
   * truth.
   */
  readonly rowsUnread: number
  /** Conversations whose records were skipped whole; present only when there were some. */
  readonly ledgersSkipped?: number
}

/**
 * Piece rows are derived and never stored. The `work` table holds what a piece is (parent, number,
 * owner, giver, title and brief as given); everything that happens to it is a row in its owner's
 * ledger, folded by {@link derivePieces}, so there is no state column. A piece closes only when somebody decides it:
 * `answered`, `withdrawn` or `closed`. The fold reads no clock.
 */

export {
  TASK_STATES,
  TASK_STALL_CAUSES,
  TASK_OUTCOMES,
  AGENT_MESSAGE_KINDS,
} from './work-report-contracts'

export type {
  TaskState,
  TaskWait,
  ConversationWait,
  TaskStallCause,
  TaskOutcome,
  AgentMessageKind,
  WorkReport,
} from './work-report-contracts'
