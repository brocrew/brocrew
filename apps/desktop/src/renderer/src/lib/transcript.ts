import type { WorkAncestry } from '../../../shared/work-ancestry'
import type { TranscriptState } from './transcript-state-contracts'
import type { HumanFinalContext } from '../../../shared/human-answer-contracts'
import type { PersistedEventInfo, TranscriptEvent } from '../../../shared/conversation-events'
import type { ErrorFacts } from '../../../shared/error-facts'
import { startHumanAnswer } from './human-answers'
import { endLimitWarnings, followTheTurnsErrors, resetBy } from './transcript-parts/notices'
import { itemSeq } from './transcript-parts/lifecycle'
import { followPlanning } from './transcript-parts/planning-answers'
import { acceptWorkAncestry, findCard } from './transcript-parts/cards'
import { foldEvent } from './transcript-parts/events'

export type {
  UserItem,
  ContinuationItem,
  AppNoticeItem,
  WorkReportItem,
  RelayedItem,
  QueuedItem,
  AssistantItem,
  ThinkingItem,
  NoticeItem,
  CompactionItem,
  ResetItem,
  ImageItem,
  UnknownItem,
  MemoryNoteItem,
  MemoryRecallItem,
  MemoryLoadedItem,
  TranscriptItem,
} from './transcript-message-contracts'
export type {
  PermissionRequestEvent,
  UserInputRequestEvent,
  PermissionOutcome,
  NoPositiveBecause,
  ToolItem,
  OutgoingWords,
  QuestionTool,
  OutgoingQuestionPart,
  OutgoingQuestion,
  DetachedWork,
  WorkflowRunCard,
  SubAgentCard,
  SubAgentToolRow,
  PlanItem,
  PermissionItem,
  RoutedAway,
  UserInputItem,
} from './transcript-tool-contracts'
export type {
  BackgroundRegistry,
  CommandRegistry,
  ToolRegistry,
  ScheduleRegistry,
  ChangeLog,
  TranscriptState,
} from './transcript-state-contracts'
export {
  MAX_CARRIED_CHANGE_REPORTS,
  MAX_HELD_DIFF_REPORTS,
  createTranscript,
  markReopened,
  markReadOnly,
  NOTHING_WAITS_FOR_THIS_ANSWER,
  HELD_REQUEST_LET_GO,
  THE_APPS_OWN_WORD,
  markPermissionAnswered,
  markUserInputAnswered,
  markRequestFailed,
  markAnswerRefused,
  isAwaitingAnswer,
  itemKey,
  opensTurn,
} from './transcript-parts/lifecycle'
export {
  REOPENED_AND_GOES_ON,
  REOPENED_ON_A_RENEWED_SIGN_IN,
  REOPENED_UNTIL_RESUME,
  REOPENED_FOR_WHAT_WAITED,
  receiptOf,
  toldClause,
} from './transcript-parts/notices'
export {
  isALabel,
  askedQuestionItemIn,
  briefItemIn,
  appendUserMessage,
  theLastAnswer,
} from './transcript-parts/messages'
export { cardHomes, acceptWorkAncestry, everyCard, restoreSubAgent } from './transcript-parts/cards'

/**
 * Replay ancestry rows the transcript does not hold yet. A tool already held is skipped. A sub-agent
 * card already held is skipped too, for every phase of a live baseline; saved history skips only a
 * repeated start (`startsOnly`), so its later phases still reach the card.
 */
function replayAncestry(
  state: TranscriptState,
  rows: readonly PersistedEventInfo[],
  startsOnly: boolean,
): void {
  for (const { event, at, ordinal, errorFacts } of rows) {
    if (
      event.type === 'tool_call' &&
      (state.toolItems[event.id] !== undefined || state.cardTools[event.id] !== undefined)
    )
      continue
    if (
      event.type === 'sub_agent' &&
      (!startsOnly || event.phase === 'started') &&
      findCard(state, event.agentId) !== undefined
    )
      continue
    applyEvent(state, event, at, ordinal, undefined, undefined, undefined, errorFacts)
  }
}

/** Room for the ids one event gives out; no event comes near it. */
const IDS_PER_EVENT = 1_000

/**
 * Fold one event and stamp added rows with its ledger time and ordinal.
 * Mutated rows keep the time they were created with; a streamed message takes the time it was complete.
 */
export function applyEvent(
  state: TranscriptState,
  event: TranscriptEvent,
  at?: number,
  ordinal?: number,
  humanFinal?: HumanFinalContext | null,
  workAncestry?: WorkAncestry,
  ancestryContext?: readonly PersistedEventInfo[],
  errorFacts?: ErrorFacts,
): void {
  if (workAncestry !== undefined) acceptWorkAncestry(state, workAncestry)
  replayAncestry(state, workAncestry?.baseline ?? [], false)
  replayAncestry(state, ancestryContext ?? [], true)
  // Counted from the event's place in the ledger, so a re-fold gives a row whose event is still held
  // the id it had. On the page it is then the same row: the reader keeps their place and what they
  // opened.
  if (ordinal !== undefined) state.seq = Math.max(state.seq, ordinal * IDS_PER_EVENT)
  // Before the rows are counted, since this takes some away.
  if (event.type === 'user_turn' || event.type === 'turn') endLimitWarnings(state, resetBy(at))
  const before = state.seq
  const from = state.items.length
  startHumanAnswer(state.humanAnswers, event, ordinal ?? state.seq)
  followPlanning(state, event, ordinal)
  foldEvent(state, event, at, ordinal, humanFinal, errorFacts)
  followTheTurnsErrors(state, event, from)
  if ((at === undefined && ordinal === undefined) || state.seq === before) return
  // Sequence identifies new rows even when a confirmed message replaced a streamed row.
  for (let index = state.items.length - 1; index >= 0; index--) {
    const item = state.items[index]
    if (!item || itemSeq(item.id) <= before) break
    if (at !== undefined) item.at = at
    // Stamp each new row's ledger position in the same walk. See {@link Placed}.
    if (ordinal !== undefined) item.ordinal = ordinal
  }
}
