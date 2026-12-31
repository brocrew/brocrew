import type { NativeRun } from '@brobot2/runtime'
import type { MessageSentEvent } from '../../../shared/conversation-events'
import type { MoveOffer, MoveReceipt } from '../../../shared/move-contracts'
import type {
  ActionAsked,
  QuestionFiles,
  RequestRoutedEvent,
} from '../../../shared/question-contracts'
import type { RefusalTold } from '../../../shared/refusals'
import type {
  PermissionDecision,
  RuntimeEvent,
  WorkflowAgent,
  WorkflowPhase,
} from '../../../shared/runtime-ipc'
import type { WorkRepliedEvent } from '../../../shared/task-contracts'
import type { ActedBy } from '../../../shared/who-did-it'
import type { BackgroundOutcome } from './background-work'

export type PermissionRequestEvent = Extract<RuntimeEvent, { type: 'permission_request' }>

export type UserInputRequestEvent = Extract<RuntimeEvent, { type: 'user_input_request' }>

export type PermissionOutcome = PermissionDecision['outcome']

/**
 * Derived from the event, so a new reason fails to compile until the NO_POSITIVE_SAYS Record
 * in permission-offer.ts gives it a sentence.
 */
export type NoPositiveBecause = NonNullable<PermissionRequestEvent['scope']['noPositiveBecause']>

/** Of a call that did nothing: refused or never arrived, or lost on the way, so nobody knows. */
export type Undone = 'not-done' | 'not-known'

export interface ToolItem {
  run?: Partial<NativeRun>
  kind: 'tool'
  id: string
  /** The provider's tool-use id — the correlation between a call and its result. */
  callId: string
  name: string
  /** Of a call to one of this app's own tools: the tool's name without its server. */
  own?: string
  /** Of a call to another server's tool: the tool as a person reads it, with whose it is. */
  toolSaid?: string
  displayName?: string
  summary: string
  /**
   * `at` is when the result landed, taken from the envelope so a replay shows real durations.
   * `durationMs` is the provider's own timing. toolTook (tool-outcome.ts) prefers it to the
   * subtraction from the call's `at`, which also counts transport. A detached call is timed
   * to background.endedAt instead.
   */
  result: { summary: string; ok: boolean; at?: number; durationMs?: number } | null
  /**
   * The sentence one of the app's own tools refused this call with, from the uniquely matched
   * tool_refused row (tellItsRefusal). Cut at MAX_REFUSAL_TOLD code points, with a count of
   * what was dropped.
   */
  told?: RefusalTold
  /** The rail from the uniquely matched refusal row for this call. */
  refusalRail?: 'that-agent-is-you' | 'that-server-may-have-it' | 'not-known'
  /** Of a call to one of this app's tools that did nothing and has no card: "notes not saved". */
  undone?: { readonly how: Undone; readonly says: string }
  /**
   * This call's target relative to the profile's memory store, which the row leads with. Set
   * only when the provider knows the store and a path field in the call's input resolves
   * inside it. Absent means only that nothing marked the call as touching the store.
   */
  memoryPath?: string
  /**
   * Set by stopOpenToolCalls on a row with no result when we stop watching. Not an outcome:
   * `result` stays null, and a late tool_result still lands. It turns "running..." into
   * "did not finish".
   */
  unfinished?: boolean
  /**
   * Set from a plan_update's `supersedes`. Claude builds its checklist from
   * TaskCreate/TaskUpdate calls, so those rows are hidden (not deleted) while the checklist
   * shows the same steps.
   */
  superseded?: boolean
  /** The sub-agents this call dispatched, nested inside its row rather than listed beside it. */
  subAgents?: SubAgentCard[]
  /**
   * Set when a sub-agent's call arrives before its card exists.
   */
  parentToolCallId?: string
  /**
   * The workflow this `Workflow` call launched: one tree updated by each frame, not a row per
   * frame.
   */
  workflow?: WorkflowRunCard
  /**
   * Present when this call's work detached. Set from a receipt's `backgrounded`, never from
   * having a backgroundId, which Codex gives every PTY-backed command. Also set from a
   * background level that lists the call (markLevelRunning) or from a background_work.ended
   * that names it. While `outcome` is absent, the work is still going.
   */
  background?: DetachedWork
  /**
   * The provider's key for stopping this command on its own, whether or not it detached. Kept
   * apart from background.id because detachment is read from `backgrounded`, not from having
   * a key. ToolEntry offers the stop only while the command is live, which keeps a recycled
   * Codex processId unreachable.
   */
  stopKey?: string
  /**
   * Set on calls to this app's own messaging, question and work tools, recognised by the names
   * this session was handed (outgoingToolOf). drawsAsACard decides which of them draw as
   * dedicated cards.
   */
  outgoing?: OutgoingWords
}

/**
 * What one of this app's own tools did, read off the host's ledger row rather than the
 * call's arguments, whose summary is cut at 200 characters. Null until that row lands.
 */
export type OutgoingWords =
  | { tool: 'reply_to_parent'; reply: OutgoingReply | null }
  | { tool: 'message_agent'; sent: OutgoingMessage | null }
  | { tool: 'ask_question'; asked: OutgoingQuestion | null }
  | { tool: 'request_action'; asked: OutgoingQuestion | null }
  | { tool: 'pass_question_up'; asked: OutgoingQuestion | null }
  /**
   * Filled from the give's work_sent row (as: 'given') in this ledger, which carries the whole
   * title and brief the arguments cut. work_given goes to the recipient's ledger.
   */
  | { tool: 'give_work'; given: OutgoingGive | null }
  /**
   * Filled from the work_given row with givenBy null that take_on_work writes into this
   * ledger, so the card shows the whole brief.
   */
  | { tool: 'take_on_work'; taken: OutgoingTakeOn | null }
  /**
   * Filled from work_sent (as: 'rebriefed'). Only an update_work whose arguments carry a
   * `brief` is recognised (outgoingToolOf). Other update_work calls stay tool rows.
   */
  | { tool: 'update_work'; rebriefed: OutgoingRebrief | null }

/** A new brief this conversation gave a piece, from its work_sent row (as: 'rebriefed'). */
export interface OutgoingRebrief {
  readonly piece: string
  /** `W1.2` — the label the piece is known by everywhere. */
  readonly label: string
  /** The piece's title as it stood when the new brief went. */
  readonly title: string
  readonly brief: string
  /** The conversation holding the piece, which the new brief went to. */
  readonly to: string
}

/** The piece a conversation took on for the person, from its own work_given row. */
export interface OutgoingTakeOn {
  definitionOfDone?: string
  readonly piece: string
  /** `W1.7` — the label the piece is known by everywhere. */
  readonly label: string
  readonly title: string
  readonly brief: string
  /**
   * ⚑ **The newest status line its holder set on it** (`update_work`) — until the reply that
   * finishes it, whose summary is its last word (`WorkStatusSetEvent`).
   */
  status?: string
}

/** A piece this conversation gave, from its work_sent row (as: 'given'). */
export interface OutgoingGive {
  /** `W1.2`: the piece's label. */
  readonly label: string
  readonly title: string
  readonly brief: string
  /** The conversation holding the piece, which the brief went to. */
  readonly to: string
}

export type QuestionTool = 'ask_question' | 'pass_question_up'

/**
 * One part of a question this conversation sent: question_asked.questions[n], read field by
 * field.
 */
export interface OutgoingQuestionPart {
  /** The key an answer is filed under; '' when the row named none. */
  readonly id: string
  /** Short label for the part, when the row gave one. */
  readonly header?: string
  readonly prompt: string
  readonly options: readonly { readonly label: string; readonly description?: string }[]
  readonly multiSelect?: true
  /** An answer off the list is accepted. */
  readonly allowOther?: true
}

/**
 * question_asked as the card draws it, plus where request_routed sent it, and how it closed
 * or was answered. The host writes user_decision into the asker's ledger.
 */
export interface OutgoingQuestion {
  files?: QuestionFiles
  action?: ActionAsked
  move?: MoveOffer
  movedTo?: MoveReceipt
  /** The app's own req_ id, which request_routed and closing rows name. */
  requestId: string
  /**
   * The piece it is about — absent on a question passed up, which names none of this conversation's,
   * and on a question about no piece.
   */
  piece?: string
  /** That piece's label — `question_asked.label`, present beside {@link piece}. */
  label?: string
  /** ⚑ The question it carries, when it was passed up — `question_asked.passedUpFrom`. */
  passedUpFrom?: string
  prompt: string
  parts: readonly OutgoingQuestionPart[]
  /** ⚑ What the conversation that passed it up added, beside the words and never instead of them. */
  context?: string
  /** Where it went — `request_routed.to`; absent until that row lands. */
  to?: RequestRoutedEvent['to']
  /**
   * The piece's giver as a profile, set only when the question was routed to the parent and
   * the giver is known.
   */
  toProfile?: string
  /** request_routed.parent: the conversation the card's press opens. */
  toConversation?: string
  /** How it closed without an answer. */
  closed?: 'withdrawn' | 'recipient-ended' | 'piece-ended'
  /** How it was settled: user_decision in this conversation's own ledger. */
  answered?: 'answered' | 'rejected'
  /** ⚑ Who settled it — `user_decision.by`, beside {@link answered}. */
  by?: ActedBy
  /**
   * The host's words for an answer it refused while the question is still open
   * (markAnswerRefused).
   */
  refused?: string
  /**
   * The host's words when it refused an answer because the request is gone
   * (markRequestFailed). The card stops offering an answer.
   */
  note?: string
}

/**
 * work_replied as the card draws it, plus its recipient from this ledger's work_given and
 * from the relayed brief that gave the piece.
 */
export interface OutgoingReply {
  piece: string
  outcome: WorkRepliedEvent['outcome']
  summary: string
  /** ⚑ The resources the reply handed in, by id — possibly none. */
  resources: readonly string[]
  needsUserAction?: true
  /** The label the piece is known by — absent when its `work_given` is before the retained suffix. */
  label?: string
  /**
   * ⚑ **The conversation that GAVE the piece, as a profile** — the relayer the brief that gave it
   * named (`user_turn.relayedFromProfile`). ⚠️ Absent when that turn is before the retained suffix
   * or names no identity: the card then says *its parent* rather than a name it guessed.
   */
  toProfile?: string
  /** ⚑ That conversation's id — `work_given.givenBy` — so the card can open it. Absent with the row. */
  toConversation?: string
  /**
   * The piece was taken on for the person (work_given.givenBy null), so the reply went to no
   * conversation.
   */
  toThePerson?: true
  /**
   * Set from a reply_undelivered row: the recorded reply reached no one. The row can arrive
   * after the call answered, so a card reading "delivered" changes when it lands.
   */
  undelivered?: string
}

/** ⚑ `message_sent`, as the card draws it. */
export interface OutgoingMessage {
  /** ⚠️ The recipient's PROFILE — `null` when its identity row was not written yet. */
  toProfile: string | null
  /** The recipient conversation's sess_ handle, for the card's press. */
  toConversation: string
  /** The receiver's recorded conversation label, separate from the subject piece. */
  toLabel?: string
  /** The recorded kind; `null` when a replayed row carries a word this app does not know. */
  kind: MessageSentEvent['kind'] | null
  /** null when the row carries neither 'sent' nor 'queued'. */
  delivery: MessageSentEvent['delivery'] | null
  /** The held message's id, which the receiver's rows name when it goes out. */
  messageId?: string
  /**
   * The words as the host recorded them. null when the row's text is not a string, and the
   * card then reads the call's arguments.
   */
  text: string | null
  /** ⛔ **`text` is the head of a longer message** — `MessageSentEvent.clipped`, never inferred. */
  clipped: boolean
  /**
   * Present when the receipt names a piece, with `label` only when it is a valid label. Drawn
   * by pieceSays, which shows 'Piece' when there is no label.
   */
  about?: { label?: string }
}

/**
 * What became of one call's detached work. It lives on the call (ToolItem.background), not
 * as its own transcript item, so the transcript does not show the work twice.
 */
export interface DetachedWork {
  /**
   * The provider's id for this work, when known. ToolEntry renders it as data-background-id so
   * the row can be matched with the background registry above the composer.
   */
  id?: string
  /** Set only from a reported ending (background_work.ended). */
  outcome?: BackgroundOutcome
  /**
   * Set by stopDetachedWork at session boundaries (not at a turn end) when no ending arrived.
   * Not an outcome: it turns "still running" into "did not finish".
   */
  unfinished?: boolean
  /** The provider's sentence about how it ended, shown in the row's body (ToolEntry). */
  summary?: string
  /** Where the work wrote its output. No view opens or shows it. */
  outputFile?: string
  /**
   * When the ending landed. toolTook measures a detached call's duration to here rather than
   * to the receipt, which arrives when the work detaches.
   */
  endedAt?: number
  /** How long the work took where it ran, which toolTook prefers to {@link endedAt}. */
  durationMs?: number
}

/**
 * One workflow folded from its frames and kept on the Workflow call that launched it, bound
 * by toolUseId (attachWorkflow). It is updated in place, so frames do not each become a
 * transcript item.
 */
export interface WorkflowRunCard {
  run?: NativeRun
  /** The provider's task_id: the key workflow_run frames are folded by. */
  taskId: string
  /** The launching tool-use id, so the run can attach to its row whenever that row appears. */
  toolUseId?: string
  name?: string
  description?: string
  phases: WorkflowPhase[]
  agents: WorkflowAgent[]
  /**
   * Run-level totals, replaced rather than summed by a frame that carries them: they are a
   * statement about now.
   */
  usage?: { tokens?: number; toolCalls?: number; ms?: number }
  /** True until an ending arrives, or until the thing running it goes away. */
  running: boolean
  /** Set only from a reported ending. */
  outcome?: 'completed' | 'failed' | 'unknown'
  /** Where the run wrote its answer. WorkflowEntry names it rather than inlining it. */
  outputFile?: string
  /**
   * Set when we stopped watching before the run reported back. Not an outcome: `outcome` stays
   * absent, and a later non-terminal frame clears it.
   */
  unfinished?: boolean
  /** Agents the provider named past the cap, so the tree can say so rather than look complete. */
  droppedAgents?: number
}

/**
 * One sub-agent the main agent dispatched. placeCard and rehome put it on the dispatching
 * call's row when that row is in view (via workAncestry), and otherwise at top level.
 */
export interface SubAgentCard {
  run?: NativeRun
  agentId: string
  /**
   * Whether agentId names a dispatch inside the parent's process (`task`) or a thread of its
   * own (`thread`), as the adapter stated it.
   */
  idKind?: 'task' | 'thread'
  /** The dispatching tool-use id — the binding, kept so an orphan can be adopted later. */
  parentToolCallId?: string
  /**
   * `observed` means the dispatch happened on another connection, so no call will adopt the
   * card. A card that only lacks parentToolCallId may still be adopted by rehome.
   */
  origin?: 'announced' | 'observed'
  kind?: string
  title?: string
  lastTool?: string
  usage?: { tokens?: number; toolCalls?: number; ms?: number }
  running: boolean
  /** Only ever set from an outcome the provider reported. Absent = "we were not told". */
  outcome?: 'completed' | 'failed' | 'interrupted'
  summary?: string
  /**
   * Tool calls and prose in one list, in arrival order, so how they interleave cannot drift
   * the way two merged lists could.
   */
  body: SubAgentBodyRow[]
}

/** One of the child's own tool calls, as it appears in {@link SubAgentCard.body}. */
export interface SubAgentToolRow {
  run?: Partial<NativeRun>
  kind: 'tool'
  callId: string
  name: string
  displayName?: string
  summary: string
  result?: { summary: string; ok: boolean }
  /** As {@link ToolItem.unfinished}, for the child's own rows. */
  unfinished?: boolean
  /** As ToolItem.background, for a child's own detached commands. */
  background?: DetachedWork
  /** The agents this child call dispatched, nested under it rather than at top level. */
  subAgents?: SubAgentCard[]
}

/**
 * A run of the child's words between its tool calls. Runs are not merged, so their order
 * relative to the calls survives.
 */
interface SubAgentProse {
  kind: 'prose'
  id: string
  text: string
}

type SubAgentBodyRow = SubAgentToolRow | SubAgentProse

/**
 * The agent's checklist, one item updated in place. Each plan_update states the complete
 * step list, so the fold replaces `steps` rather than merging.
 */
export interface PlanItem {
  run?: NativeRun
  kind: 'plan'
  id: string
  steps: { text: string; status: 'pending' | 'active' | 'done' }[]
  /** Codex's `explanation` — a sentence about the plan, not a step in it. */
  note?: string
  /** A plan document from plan mode (ExitPlanMode). It is kept when later plan updates omit it. */
  body?: string
}

export interface PermissionItem {
  kind: 'permission'
  id: string
  request: PermissionRequestEvent
  /** The decision this app sent; null until one is sent. */
  outcome: PermissionOutcome | null
  /** Why it stopped being actionable without a decision (teardown), or why answering failed. */
  note: string | null
  /** {@link UserInputItem.refused} — the same field, for the same reason. */
  refused: string | null
  /**
   * Who answered: user_decision.by from the row that set `outcome`. Absent on older rows. Read
   * only when `outcome` is non-null, since a teardown has no answerer (whoAnsweredIt).
   */
  by?: ActedBy
  /**
   * Set from request_routed. listedNowhereElse leaves routed cards out of this window's own
   * Waiting-on-you list, because another conversation answers them or the host's read lists
   * them.
   */
  routed?: true
  /**
   * The conversation it was last routed to (request_routed.parent). It is removed when routed
   * to a person, and counted in TranscriptState.routedAway while the card waits.
   */
  routedTo?: string
}

/**
 * Waiting cards routed to another conversation (recountPending): counts by kind, and `to`
 * from the first one.
 */
export interface RoutedAway {
  permissions: number
  questions: number
  to: string
}

export interface UserInputItem {
  kind: 'userInput'
  id: string
  request: UserInputRequestEvent
  answered: 'answered' | 'rejected' | null
  note: string | null
  /** {@link PermissionItem.by} — the same field, off the same row, for the same reason. */
  by?: ActedBy
  /** {@link PermissionItem.routed} — the same field, off the same row, for the same reason. */
  routed?: true
  /** {@link PermissionItem.routedTo} — the same field, off the same row, for the same reason. */
  routedTo?: string
  /**
   * Why the last attempt to answer did not land, on a card still waiting. Kept apart from
   * `note`, which isAwaitingAnswer reads as an ending. Display text only, and attentionQueue
   * copies it to AttentionRequest.refused.
   */
  refused: string | null
}
