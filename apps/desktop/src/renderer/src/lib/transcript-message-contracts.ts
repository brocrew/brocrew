import type { ShownFile } from './shown-files'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MemoryNoteSeen, TranscriptEvent } from '../../../shared/conversation-events'
import type { AnsweredQuestion } from '../../../shared/human-answer-contracts'
import type { MoveOrigin } from '../../../shared/move-contracts'
import type { MemoryRecallEntry, RuntimeEvent, UnknownCategory } from '../../../shared/runtime-ipc'
import type { AgentMessageKind, WorkReport } from '../../../shared/task-contracts'
import type { InstructionAsked } from './instruction-asked'
import type { AskedToStop, StopUnanswered } from './stop-unanswered'
import type {
  PermissionItem,
  PlanItem,
  SubAgentCard,
  ToolItem,
  UserInputItem,
} from './transcript-tool-contracts'

export interface UserItem {
  movedFrom?: MoveOrigin
  kind: 'user'
  id: string
  text: string
  /**
   * The whole text the provider was handed for this turn (set by keepWhatWasSent when the
   * event carries a string `sent`). `text` stays the person's words alone, which is what the
   * transcript draws.
   */
  sent?: string
  /** Set when `sent` also carries other messages handed over in the same turn. */
  sentWithOthers?: true
  /** Its place among the messages handed over in the same turn, where there were several. */
  part?: number
  /**
   * Only 'provider_transcript' (a turn read from the provider's transcript, which
   * UserMessage.vue marks beside "You"). An app_authored turn never becomes a UserItem.
   */
  attribution?: 'provider_transcript'
  /**
   * Paths handed with this turn, kept out of `text`. The provider receives them in a block
   * BroBot appends (handed-path.ts), and the bubble draws them separately so that block never
   * reads as the person's words.
   */
  attachments?: HandedPath[]
}

/**
 * An app-authored turn with no work report, relayer or app notice: words BroBot wrote and
 * sent, such as the plan go-ahead from endPlanMode. It is its own kind, not a UserItem with
 * a flag, so these words never draw under the person's "You" heading. The fold also uses it
 * for a batched turn that has no readable messages.
 */
export interface ContinuationItem {
  kind: 'continuation'
  id: string
  /** The whole text the provider was handed for it, as {@link UserItem.sent}. */
  sent?: string
  /** As {@link UserItem.sentWithOthers}. */
  sentWithOthers?: true
  text: string
}

/**
 * A turn the app sent to report something it observed (see shared/app-notice.ts), for
 * example a decision on an approval or a question a person answered. It is its own kind
 * because app_authored names who wrote the words, not their subject, and drawing it as a
 * ContinuationItem would give it the go-ahead's caption.
 */
export interface AppNoticeItem {
  answeredQuestion?: AnsweredQuestion
  kind: 'appNotice'
  id: string
  /** The whole text the provider was handed for it, as {@link UserItem.sent}. */
  sent?: string
  /** As {@link UserItem.sentWithOthers}. */
  sentWithOthers?: true
  text: string
  /**
   * Which app notice this is. The caption comes from it through noticeMeans. It is read as
   * any non-empty string (carriesANotice), so a word an older build wrote still draws as an
   * app notice, with noticeMeans' generic sentence, and not as the go-ahead.
   */
  notice: string
}

/**
 * A turn reporting on work this conversation gave out (UserTurnEvent.work). It is its own
 * kind because app_authored names who wrote the words, not what they are about. `report`
 * carries the facts, so the renderer never re-reads the outcome out of `text`.
 */
export interface WorkReportItem {
  /** The recorded sender, retained for opening its conversation. */
  relayedFrom?: string
  kind: 'workReport'
  id: string
  /** The whole text the provider was handed for it, as {@link UserItem.sent}. */
  sent?: string
  /** As {@link UserItem.sentWithOthers}. */
  sentWithOthers?: true
  text: string
  /** The facts, as the app reported them at that moment. */
  report: WorkReport
  /**
   * Identity slug of the conversation whose reply this report carries, for agentName. Set
   * only on a relayed report whose relayedFromProfile is a non-empty string (relayerIdentity).
   * A report the app wrote itself has none.
   */
  relayedFromProfile?: string
  /**
   * Whether another conversation's words are on this row, kept separate from
   * relayedFromProfile. A relay whose sender has no identity still counts as from outside
   * (fromOutside) and is headed AN_UNNAMED_RELAYER.
   */
  relayed?: true
}

/**
 * Words another conversation wrote, delivered here, for example a message_agent note or
 * follow-up, a give_work brief, or a child's question or an agent's answer routed to it.
 * Drawn under the sender, not the person and not the go-ahead's caption. The name comes from
 * relayedFromProfile through agentName.
 */
export interface RelayedItem {
  answeredQuestion?: AnsweredQuestion
  /** The recorded sender, retained for opening its conversation. */
  relayedFrom?: string
  kind: 'relayed'
  id: string
  text: string
  /** The whole text the provider was handed, as UserItem.sent. */
  sent?: string
  /** As UserItem.sentWithOthers. */
  sentWithOthers?: true
  /**
   * The relayer's identity slug, read as a non-empty string (relayerIdentity) because
   * replayed rows are untrusted. Absent when the ledger names none, and the heading is then
   * AN_UNNAMED_RELAYER (relayed-turn.ts).
   */
  relayedFromProfile?: string
  /**
   * The piece these words give or re-brief (UserTurnEvent.piece), so the card can say they
   * arrived as work. `label` is the turn's own (isALabel) or the work_given row's.
   * `title` comes from the work_given row: if that row came first, from
   * piecesGiven; if it comes later, the turn waits in briefsAwaitingTheirTitle until
   * work_given fills it in. With no title the card shows the label alone, and with no label
   * it says 'Piece' (pieceSays).
   */
  opened?: { label?: string; title?: string }
  /**
   * The recorded kind of these words (UserTurnEvent.says: 'note' or 'follow-up').
   * Set only on a relayed turn, and only when isAgentMessageKind accepts the value. Absent
   * is never read as 'a question'.
   */
  says?: AgentMessageKind
}

/**
 * A message held while a turn runs, shown as not sent. It is its own kind so a held message
 * cannot be confused with a sent one. When message_unqueued says 'sent', the fold removes
 * this item and the user_turn that follows draws the message, so the text is not on screen
 * twice.
 */
export interface QueuedItem {
  movedFrom?: MoveOrigin
  answeredQuestion?: AnsweredQuestion
  /** The recorded sender, retained for opening its conversation. */
  relayedFrom?: string
  kind: 'queued'
  /** On its way to a provider that is still starting; it waits for no turn. */
  sending?: true
  id: string
  /**
   * The held words. A work_rebriefed whose messageId names this waiting row replaces them.
   */
  text: string
  /**
   * How it ended, or null while it is still waiting. 'sent' is in the union because the event
   * has it, but the fold removes a sent item instead of marking it.
   */
  outcome: 'sent' | 'cancelled' | 'retracted' | 'abandoned' | 'handover' | null
  /**
   * Paths held with the message, shown while it waits and handed back to the composer with
   * the text by 'Put it back in the composer'.
   */
  attachments?: HandedPath[]
  /** A more specific reason than the outcome word, from the event's `detail`. */
  detail?: string
  /**
   * The work report an app-queued held message carries (see WorkReportItem), so the held row
   * is headed like the turn it becomes and not as "You".
   */
  report?: WorkReport
  /**
   * Whether the held words came from another conversation. This flag hides
   * 'Cancel it' and 'Put it back in the composer' (`theirs` in QueuedMessage.vue).
   * relayedFromProfile supplies only the name, so a relayed row with no identity is still not
   * treated as the person's.
   */
  relayed?: true
  /**
   * The relayer's identity, as RelayedItem.relayedFromProfile, so the held row names the same
   * sender as the turn it becomes. Set only when `relayed` is.
   */
  relayedFromProfile?: string
  /**
   * The app notice a held row carries (read like AppNoticeItem.notice), so while it waits it
   * is headed as the app's and not "You", as the turn it becomes will be.
   */
  appNotice?: string
  /**
   * Set when the held row is app_authored with no work report, relayer or notice
   * (isTheGoAhead), the same rule that makes the delivered turn a ContinuationItem, so the
   * held row and the turn agree. Decided from the attribution, never from the text.
   * QueuedMessage.vue heads it as the app's and hides Cancel and restore.
   */
  goAhead?: true
  /** As RelayedItem.says, for the held row, with the same absence rule. */
  says?: AgentMessageKind
  /**
   * The messageId it was queued under. A session can hold several queued messages, so
   * openQueuedItem settles an ending on the row with this id, and falls back to the newest
   * open row with no id only when nothing matches.
   */
  messageId?: string
  /**
   * The label of the piece these held words give, set when a work_given names this waiting row's
   * messageId. The work is already given while the words still wait, so the row should not read as
   * plainly not sent.
   */
  label?: string
}

export interface AssistantItem {
  /** A provider-marked final paired to an observed human turn. */
  humanFinal?: true
  humanFinalPromptOrdinal?: number
  /** Marked as its turn's answer, whoever it is for. */
  final?: true
  /** The words a turn ended with, whoever they are for. */
  endsTurn?: true
  providerMessageId?: string
  kind: 'assistant'
  id: string
  text: string
  streaming: boolean
  /**
   * Set on a sub-agent's words that arrived before its card existed. reclaimChildRows moves
   * them into the card when it appears.
   */
  parentToolCallId?: string
  /**
   * Questions the message asked without waiting for an answer, carried so a surface can draw
   * their options as choices. `text` already says them, and picking one sends an ordinary
   * message (asked-without-waiting.ts).
   */
  questions?: readonly { title: string; options?: readonly string[] }[]
  /** The files shown in this answer, drawn under its newest words; `text` is empty while it has none. */
  shown?: readonly ShownFile[]
}

/**
 * A sub-agent card with no dispatching tool row (or call on another card) to sit in yet. It
 * is drawn at top level instead of being dropped, and rehome moves it under its row once
 * the dispatch is known.
 */
interface SubAgentItem {
  kind: 'subAgent'
  id: string
  card: SubAgentCard
}

/** One item per reasoning block, growing while it streams. */
export interface ThinkingItem {
  kind: 'thinking'
  id: string
  /** The reasoning text so far. Often empty: a block can carry only a token count. */
  text: string
  /**
   * True when the provider marked the block redacted and sent no words. Any later words clear
   * it.
   */
  redacted: boolean
  tokens?: number
  streaming: boolean
}

export interface NoticeItem {
  kind: 'notice'
  id: string
  level: 'info' | 'warn' | 'error'
  /**
   * On a lostReply, instructionAsked, stopUnanswered or askedToStop notice, `text` is the
   * matching sentence built without the roster or provider. NoticeEntry builds the same
   * sentence again with them.
   */
  text: string
  /** What a program printed as it failed, behind Details. */
  detail?: string
  /** Sign-in retries and the final refusal share one row; diagnostics stay in Details. */
  signIn?: {
    state: 'retrying' | 'refused' | 'recovered' | 'ended'
    captions?: NonNullable<Extract<TranscriptEvent, { type: 'error' }>['signIn']>['captions']
    needsSignIn?: true
    /** The app is reopening the conversation, which takes its turn behind others. */
    reopening?: true
    details: string[]
  }
  /** The provider refused the sign-in this turn ran on; `text` says so. */
  signInRefused?: true
  /** It says that the app carries on by itself, until a later event says that it does not. */
  startsAgain?: true
  /**
   * Facts behind a lost-reply notice (lib/lost-reply.ts), kept so NoticeEntry can name the
   * parent with the roster, which can arrive after the fold.
   */
  lostReply?: LostReply
  /**
   * Marks the info notice naming the scheduled job that woke a turn the provider began. The
   * reading view keeps it (transcript-mode.ts) because it says what the turn acts on.
   */
  wokenByAJob?: true
  /**
   * Facts behind an ask about an identity's own rules (lib/instruction-asked.ts). `text` is
   * instructionAskedSentence without the roster, and NoticeEntry redraws it with one.
   */
  instructionAsked?: InstructionAsked
  /** The MCP server request this line is about, so its ending can rewrite it. */
  mcpServerRequest?: { readonly requestId: string; readonly name: string; readonly url: string }
  /**
   * Marks `text` as the provider's own words. NoticeEntry clamps them on non-warn rows, with
   * the whole text on the title.
   */
  providersWords?: true
  /**
   * What the refused call was told, quoted from its tool receipt or the host's kept copy,
   * with sess_ handles replaced (withoutHandles). tellItsRefusal sets it only when exactly one
   * waiting refusal of that tool matches. It is kept apart from `text`, which is the app's
   * own sentence. A truncation mark is removed, and toldInPart says the quote is partial.
   */
  told?: string
  /** `told` is only the first part of what the call was told. */
  toldInPart?: true
  /**
   * Facts behind an unanswered Stop (lib/stop-unanswered.ts). `text` is stopUnansweredSays
   * with no provider ('The provider'), and NoticeEntry redraws it with the pane's provider.
   */
  stopUnanswered?: StopUnanswered
  /**
   * Facts behind an ask to stop: who asked, and which agent if one did. `text` names only the
   * asker's category (askedToStopSays without the roster), and NoticeEntry redraws it with
   * the roster to name the agent.
   */
  askedToStop?: AskedToStop
}

/**
 * Marks where the provider compacted the context. It is its own kind, not a NoticeItem, so
 * the reading view (transcript-mode.ts), which hides info notices, still shows it. Sizes
 * stay absent when the provider gave none. compactionId lets the fold skip a repeated
 * announcement of the same compaction.
 */
export interface CompactionItem {
  kind: 'compaction'
  id: string
  compactionId?: string
  before?: number
  after?: number
  trigger?: 'manual' | 'auto'
  /** The provider's own signal name, shown verbatim so the row cites its source. */
  source: string
}

/**
 * Marks where the provider dropped the earlier turns and continued in a new provider
 * conversation. It is its own kind, not an info NoticeItem, so the reading view shows it.
 * `sessionId` is the provider conversation it moved to.
 */
export interface ResetItem {
  kind: 'reset'
  id: string
  /** The provider's id for the conversation this session is on FROM here. */
  sessionId: string
  /** The provider's own signal name, shown verbatim so the row cites its source. */
  source: string
}

/**
 * `path` can be absent, and the file can be moved after the event was recorded.
 * Absent is a state to draw: the entry still says the image was made.
 */
export interface ImageItem {
  kind: 'image'
  id: string
  /** The provider's id for the image — the only stable handle when there is no file. */
  imageId: string
  /** Absolute path on disk, checked when recorded. Absent when no file was found. */
  path?: string
  /** What it was generated from. The caption, and the `alt` text. */
  prompt?: string
}

export interface UnknownItem {
  kind: 'unknown'
  id: string
  provider: string
  /**
   * Provider-neutral classification, from the runtime except where the fold turns a known
   * quiet label into 'lifecycle' (QUIET_BY_ITS_LABEL). Display decisions use it, not provider
   * details, and an 'unrecognized' item shows only in Debug mode (transcript-mode.ts).
   */
  category: UnknownCategory
  /**
   * The provider's own kind string from the adapter, for example `thread/compacted`, shown
   * beside the category. Absent when the adapter named none.
   */
  label?: string
  raw: unknown
}

/**
 * Epoch ms from the ledger envelope's `at`, so a replayed conversation shows its original
 * times. Optional: a fold with no time to give stamps none.
 */
interface Timed {
  at?: number
}

/**
 * Ledger ordinal of the event that built this row. useOlderHistory uses it to keep the
 * reader's row in place after older history loads. Optional, as `at` is.
 */
interface Placed {
  ordinal?: number
}

/**
 * Notes that appeared in this profile's memory folder while the turn ran, found by listing
 * the folder at each end of the turn. Not a ToolItem, because no provider event reported a
 * write, and not an info NoticeItem, so the reading view shows it. `notes` is empty only on
 * an unfinished check: the fold draws nothing for a finished check that found nothing.
 */
export interface MemoryNoteItem {
  kind: 'memoryNote'
  id: string
  /** Whether the folder was listed at both ends of the turn; absent on a row stored before the flag. */
  check?: 'finished' | 'unfinished'
  notes: MemoryNoteSeen[]
  /** Notes past the per-event cap. Absent or 0 normally, and the row says so when it is not. */
  dropped?: number
}

/**
 * Memory files the model cited, as the provider reported them, as opposed to
 * MemoryNoteItem's writes the app saw on disk. It is a claim, not an observed read, so it
 * is not a ToolItem and the row says 'cited'. Shown in the reading view.
 */
export interface MemoryRecallItem {
  kind: 'memoryRecall'
  id: string
  /**
   * The cited files, in the model's order. Never empty: the fold draws no row for an empty
   * citation.
   */
  entries: MemoryRecallEntry[]
  /** Entries the citation named that this row does not hold. Absent or 0 normally. */
  dropped?: number
  /**
   * Ids of earlier provider sessions the citation names. Drawn only as a count (with
   * threadsDropped) because nothing in the app can open one.
   */
  threadIds?: string[]
  /** Ids past the cap, added to the drawn count. */
  threadsDropped?: number
}

/**
 * The profile's memory index was in the prompt this conversation opened with, so an answer
 * can come from it with no read, tool call or citation. Shown in the reading view. `index`
 * is never empty: the fold skips an event with an empty index.
 */
export interface MemoryLoadedItem {
  kind: 'memoryLoaded'
  id: string
  /** The index file that is in the prompt, absolute — which store, and pasteable. */
  index: string
  /** Memories on disk beside it. `0` draws no clause — see the component. */
  beside: number
}

type TurnSummaryItem = { kind: 'turnSummary'; id: string } & Omit<
  Extract<RuntimeEvent, { type: 'turn_summary' }>,
  'type'
>
type CommandSummaryItem = { kind: 'commandSummary'; id: string } & Omit<
  Extract<RuntimeEvent, { type: 'command_summary' }>,
  'type'
>
type CodeChangeItem = { kind: 'codeChange'; id: string } & Omit<
  Extract<RuntimeEvent, { type: 'code_change_published' }>,
  'type'
>

export type TranscriptItem = (
  | UserItem
  | ContinuationItem
  | AppNoticeItem
  | WorkReportItem
  | RelayedItem
  | QueuedItem
  | AssistantItem
  | ToolItem
  | PermissionItem
  | UserInputItem
  | ThinkingItem
  | PlanItem
  | SubAgentItem
  | NoticeItem
  | CompactionItem
  | ResetItem
  | ImageItem
  | MemoryNoteItem
  | MemoryRecallItem
  | MemoryLoadedItem
  | TurnSummaryItem
  | CommandSummaryItem
  | CodeChangeItem
  | UnknownItem
) &
  Timed &
  Placed

/**
 * The reply_to_parent delivery answers that reached nobody: the REPLY_DELIVERIES members
 * that REPLY_LANDED marks false (main/runtime/reply-rails.ts). Spelled out here because the
 * renderer's tsconfig.web.json does not include main/.
 * test/the-three-sentences-beside-the-cards.test.ts asserts at the type level that main's
 * vocabulary is this plus the landed answers.
 */
export type UndeliveredReason = 'not-delivered'

/**
 * Facts, not a sentence, so the notice can name the parent with the roster, which can
 * arrive after the fold.
 */
export interface LostReply {
  /** Set when the lost words were an answer to a question or a message, not a piece's reply. */
  readonly what?: 'answer' | 'message'
  /** The piece's label, when its `work_given` is in this transcript. */
  readonly label?: string
  /**
   * The giver's identity, set only when the giving conversation recorded in view is this
   * reply's parent, so a name is never borrowed from another giver.
   */
  readonly toProfile?: string
  /** `null` for a word this build does not know, so the raw word is never shown. */
  readonly because: UndeliveredReason | null
  /**
   * What failed, in the event's own words (ReplyUndeliveredEvent.detail), added after the
   * reason.
   */
  readonly detail?: string
}
