import type { ShownFile } from './shown-files'
import type { WorkAncestry } from '../../../shared/work-ancestry'
import type { BackgroundRow, ScheduledRow } from '../../../shared/agent-state-contracts'
import type { HumanAnswers } from '../../../shared/human-answer-contracts'
import type { RefusalTold } from '../../../shared/refusals'
import type {
  BackgroundWorkEnding,
  ContextReading,
  DeclaredToolset,
  FileChange,
  ProviderCommandSet,
  PublishedInventory,
  SessionRef,
  SessionStatus,
  ToolNaming,
} from '../../../shared/runtime-ipc'
import type { MessageJoins } from './message-receipt-contracts'
import type { StopUnanswered } from './stop-unanswered'
import type { NoticeItem, RelayedItem, TranscriptItem } from './transcript-message-contracts'
import type {
  OutgoingWords,
  RoutedAway,
  WorkflowRunCard,
  SubAgentCard,
} from './transcript-tool-contracts'

/**
 * What is still running, from the last level frame. A frame that carries `running`
 * replaces the rows (never merged) and `[]` clears them; a frame without it keeps the
 * same rows. The session-boundary sweeps also empty it. A row's command is resolved
 * when the level arrives (withCommand, falling back to the previous level's command),
 * because carryForward carries this registry across a window release without the
 * items that hold the call.
 */
export interface BackgroundRegistry {
  running: BackgroundRow[]
  /**
   * Work that left the level or ended, kept with its last known facts, so an ending
   * that arrives after a level dropped the row still finds its call and run.
   */
  history?: (Omit<BackgroundWorkEnding, 'outcome'> & {
    outcome?: BackgroundWorkEnding['outcome']
    unfinished?: boolean
    description?: string
    at?: number
  })[]
  /**
   * Rows the provider listed that this level leaves out; non-zero means `running`
   * understates what is running. Replaced together with `running`.
   */
  dropped: number
}

/**
 * `set: null` means this fold has seen no provider_commands frame; `{commands: []}`
 * means the provider said this agent has none. `commands` is required on the event, so
 * null can only come from the event's absence.
 */
export interface CommandRegistry {
  /** The list and its prefix, together, as one frame stated them — or `null` if none has. */
  set: ProviderCommandSet | null
  /**
   * Rows the provider named that this list leaves out; non-zero means the list
   * understates what the agent has. Replaced together with `set`.
   */
  dropped: number
}

/**
 * Three states: `set: null` means no tool_inventory frame yet, which must not read
 * as no tools; `set.published === null` means this provider publishes no inventory,
 * so only what BroBot declared is known; otherwise the child's own list, which can
 * be compared with what was declared. `published` is required and nullable, so the
 * outer null comes only from the event's absence.
 */
export interface ToolRegistry {
  /** The last whole statement — both halves, as one frame made them — or `null` if none has. */
  set: ToolInventorySet | null
  /**
   * Rows the last inventory frame left out (declared and published counted together);
   * non-zero means the inventory understates. Replaced together with `set`.
   */
  dropped: number
  /**
   * When this inventory was stated, epoch ms; null before any, or when the fold had
   * no clock. Required, so carryForward (which builds this registry by hand) fails to
   * compile if it leaves it out.
   */
  at: number | null
}

/**
 * One frame's statement: `declared` and `published` are replaced together, so a
 * consumer never compares halves from different frames.
 */
interface ToolInventorySet {
  /**
   * How this provider spells a server's tool name, carried so consumers can read
   * names without knowing the provider.
   */
  naming: ToolNaming
  /** What BroBot handed this session — offered, never proof. */
  declared: DeclaredToolset | null
  /**
   * What the child published about itself; null means this provider publishes no
   * inventory.
   */
  published: PublishedInventory | null
}

export interface ScheduleRegistry {
  /**
   * Jobs from the last frame that stated the level. `listedSince` (when this fold first
   * saw a job listed) is what a one-shot's time is read from. Not cleared at a session
   * boundary; it stands until the provider restates it.
   */
  jobs: ScheduledRow[]
  /**
   * Rows the provider listed that this level leaves out; non-zero means `jobs`
   * understates what is scheduled. Replaced together with `jobs`.
   */
  dropped: number
  /**
   * Jobs the last level removed, with their `listedSince`, so a job the next level
   * restores keeps its first-listed moment (listedSinceOf) instead of a later one
   * that would misplace a one-shot's time. One level back only.
   */
  left: ScheduledRow[]
}

/**
 * The current context reading, replaced wholesale rather than stored as items,
 * since usage is reported every turn or message. `reading` starts as
 * `{kind:'unknown'}` rather than null, so the surface shows no reading, not a zero.
 */
interface ContextMeter {
  reading: ContextReading
  /**
   * The provider's signal name the reading came from; null before any reading and
   * after a compaction that gave no size.
   */
  source: string | null
  /** When it was read, epoch ms; null when there is no reading or the fold had no clock. */
  at: number | null
}

export interface ChangeReport {
  /** A monotonic id, so a row can point at the report holding its diff without holding the text. */
  id: string
  changes: FileChange[]
  /** Files the report named beyond the cap. */
  dropped: number
  /** The provider's own signal name: `turn/diff/updated`, `Edit`, `Write`. */
  source: string
  /** Which turn it landed in, counting from 1. The pane's This turn / Whole conversation axis. */
  turn: number
  /** True once this report's diff bodies were released — see {@link MAX_HELD_DIFF_REPORTS}. */
  released: boolean
  /**
   * The ledger ordinal of the event that produced it, when the fold had one.
   * carryChanges carries only stamped reports older than the retained suffix, so the
   * re-fold does not build them twice; an unstamped report is not carried.
   */
  ordinal?: number
}

/**
 * Kept out of `items`, so file changes do not alter transcript counts or windows;
 * the Changes pane consolidates them while the writes stay inline as tool rows.
 */
export interface ChangeLog {
  reports: ChangeReport[]
  /**
   * Turns counted so far for the Changes pane's This turn filter; provider-started
   * turns do not advance it.
   */
  turn: number
  /** Monotonic counter behind {@link ChangeReport.id}. */
  seq: number
  /**
   * Reports no longer held because a window release carried more than
   * MAX_CARRIED_CHANGE_REPORTS. Counts reports, not files.
   */
  dropped: number
}

export interface TranscriptState {
  workAncestry: {
    after: number
    agents: Map<string, WorkAncestry['agents'][number]>
    tools: Map<string, WorkAncestry['tools'][number]>
    dispatches: Map<string, WorkAncestry['dispatches'][number]>
    missing: NonNullable<WorkAncestry['missing']>
    truncated: boolean
  }
  humanAnswers: HumanAnswers
  items: TranscriptItem[]
  status: SessionStatus
  ref: SessionRef | null
  /**
   * True once the session ended or errored; cleared when a new session starts or the
   * conversation is reopened.
   */
  ended: boolean
  /** Monotonic item-id counter. */
  seq: number
  /** The assistant item currently receiving deltas. */
  streamingId: string | null
  /**
   * The streamed assistant block no authoritative `assistant_message` has confirmed
   * yet, so that message can replace it (dropProvisional) even after a `tool_call`
   * closed the stream. Cleared at turn end, so a later turn cannot remove it.
   */
  provisionalId: string | null
  /** The answer under way: its newest words, and the files shown in it so far. */
  answer: { id: string | null; shown: readonly ShownFile[] }
  /**
   * What the agent is doing now, or null; not an item. An activity can arrive outside
   * a turn, so it is not proof a turn is running: sessionDoing uses it only to refine
   * a working or waiting status.
   */
  activity: { phase: 'thinking' | 'tool' | 'waiting' | 'compacting'; detail?: string } | null
  /** The thinking block currently taking deltas, if any. */
  thinkingId: string | null
  /**
   * The checklist the current turn is updating, or null. Cleared at turn end, so a
   * plan carried into the next turn opens a new block instead of rewriting one far
   * above the reader.
   */
  planId: string | null
  /**
   * Whether a finished plan has come since planning was last turned on; null while the events read
   * so far do not reach back far enough to say. Carried across a window release.
   */
  planCame: boolean | null
  /** The same for a finished answer. */
  answerCame: boolean | null
  /** The turn now running, begun since then: nothing said, an answer said, or a question left open. */
  answering: 'open' | 'said' | 'asked' | null
  /** tool-call id → item id. */
  toolItems: Record<string, string>
  /**
   * sub-agent id to where its card lives: an item id, or `card:<agentId>` when nested
   * in another sub-agent's card, so later frames find the card by identity, not position.
   */
  subAgentHomes: Record<string, string>
  subAgentCards: Map<string, SubAgentCard>
  /**
   * A sub-agent's own tool call id to the agent that made it. Kept apart from
   * toolItems because those calls have no top-level item.
   */
  cardTools: Record<string, string>
  /**
   * sub-agent id to the summary whose echo dropEchoedProse already removed, so each
   * answer removes at most one trailing copy; a different summary gets its own
   * removal. Not carried across a window release: asSubAgentEvent omits the summary,
   * so the rebuilt card has nothing to remove twice.
   */
  echoedAnswers: Record<string, string>
  /**
   * request id to item id, for permission and user-input cards. A Map because the
   * provider chooses the request id, and `__proto__` as a key on a plain object would
   * hit the inherited setter.
   */
  requestItems: Map<string, string>
  /**
   * piece id to label and title from `work_given`, so a reply's card can name the
   * piece. Draws no item. A piece given before the retained suffix has no entry, and
   * its card goes without a label rather than guessing one.
   */
  piecesGiven: Map<string, { label: string; title?: string }>
  /**
   * piece id to who gave it: the conversation from `work_given.givenBy`, the profile
   * from the relayed brief, or `person` when givenBy is null (a piece taken on for a
   * person).
   */
  pieceGivers: Map<string, { profile?: string; conversation?: string; person?: true }>
  /**
   * A relayed brief that arrived before its `work_given` row; that row fills in the
   * title and removes it. A brief whose row never comes stays here without a title.
   */
  briefsAwaitingTheirTitle: Map<string, RelayedItem>
  messageReceipts?: MessageJoins
  /**
   * Messaging rows that landed before the call that wrote them: the host writes them
   * inside the tool's handler, so nothing orders them after the call's own row.
   * landOutgoing parks them here for that call to claim.
   */
  outgoingAhead: OutgoingWords[]
  /**
   * The notices this turn's errors drew, so a renewed sign-in can replace them with
   * one line (followTheTurnsErrors).
   */
  turnErrorRows: NoticeItem[]
  /** The rows that warn of a usage limit, for as long as what they say is true. */
  limitWarnings: { row: NoticeItem; window: string; resetsAt: number | null }[]
  /** Whether this turn began with nobody's message; `null` while nothing has said who began it. */
  nobodySentThisTurn: boolean | null
  /** The last error this turn recorded, so its ending can tell whether that is why it failed. */
  lastErrorEvent: {
    readonly message: string
    /** The reason it gives for the ending; empty when it is an ending without one. */
    readonly ending?: string | undefined
    /** It says how a turn at work is doing, not why it ended. */
    readonly progress: boolean
  } | null
  /** The host said that it is reopening this conversation after a refused sign-in, and nothing since. */
  reopeningAfterARefusal: boolean
  /**
   * The notice a reopen after a renewed sign-in drew, kept so a following turn that
   * carries on can reword it; `name` is the provider's display name.
   */
  renewedLine: {
    readonly line: NoticeItem
    readonly name: string
    readonly replacedCopy?: true
  } | null
  /**
   * Refusal notices waiting for their call's receipt, which tellItsRefusal joins to
   * them; the host records the refusal while the call runs, so it lands before the
   * receipt.
   */
  refusalsAwaitingReceipt: {
    tool: string
    rail: string
    notice: NoticeItem
    told: RefusalTold | null
  }[]
  /**
   * Counts of cards awaiting an answer, kept so callers such as attentionQueue can
   * skip a conversation without scanning its items. Recomputed in full by
   * recountPending rather than incremented.
   */
  pending: { permissions: number; questions: number }
  /**
   * The cards in `pending` routed to another conversation; absent when none. Still
   * counted in `pending`; forAPerson subtracts them. Set by recountPending.
   */
  routedAway?: RoutedAway
  meter: ContextMeter
  changes: ChangeLog
  /**
   * Dynamic workflow runs by task id. The tool row's `workflow` is the same object,
   * so the drawer and the transcript show one run. Keyed by task id because a frame
   * may arrive without its tool_use_id.
   */
  workflows: Record<string, WorkflowRunCard>
  /**
   * The last error notice this turn drew, as received and as shown, so a turn ending
   * that repeats it is not drawn twice. One slot; cleared when a turn opens
   * (user_turn, provider_turn), not at its end. Not carried across a window release,
   * so a rebuilt fold can draw the cause again.
   */
  lastError: {
    raw: string
    shown: string
    diagnostic?: string
    signInNotice?: string
    /** The line the next try of the same kind is written into. */
    countsUp?: string | undefined
  } | null
  /**
   * Replaced by each frame that states the level, never merged. Carried across a
   * window release because it describes the present, not the windowed events.
   */
  background: BackgroundRegistry
  /**
   * Carried across a window release like `background`, since the retained events may
   * not restate the schedule.
   */
  schedule: ScheduleRegistry
  /**
   * Carried across a window release like `background`; the provider rarely restates
   * its commands, so a rebuilt fold would otherwise lose them.
   */
  commands: CommandRegistry
  /**
   * Separate from `commands`: commands are typed by a person and tools called by the
   * model, they arrive on different frames, and a provider can publish one without
   * the other.
   */
  tools: ToolRegistry
  /**
   * The unanswered ask to stop the provider, or null; the Stop control reads it
   * (stopJoinsThatAsk). Cleared on the next `turn`, on reopen and on a newer
   * `work_interrupted`. A late answer writes no row, so this can outlive the ask.
   */
  stopUnanswered: StopUnanswered | null
  /**
   * Request ids left live when a turn that was not interrupted ended while the status
   * was `waiting_permission`, because the provider can still hold the request past its
   * turn. letGoOfHeldRequests settles them when the status becomes idle or working.
   */
  heldPastTheirTurn: Set<string>
}
