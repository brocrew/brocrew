import type { PersonsQuestionsRead } from '../../shared/persons-questions-read'
import { type AskHandoffInput, type AskLedgerReference } from '../../shared/ask-delivery-contracts'
import { RecordWriteFailed } from './record-write'
import { InstructionDecisions } from './host-split/instruction-decisions'
import { WorkspaceAnswers, everyRowWasRead } from './host-split/workspace-answers'
import { AgentCreation } from './agent-creation'
import type {
  WaitOnAsked,
  TheCopiesRefusal,
  TakeBackOutcome,
  AgentRecordReading,
  UpdateWorkOutcome,
  TakeOnWorkOutcome,
  CreateAgentOutcome,
  ProposeRulesOutcome,
  AgentOwnNotesOutcome,
  AgentRulesOutcome,
  McpServerRequestOutcome,
  McpServerAsked,
} from './host-split/host-command-contracts'
import { CompactionRequests } from './host-split/compaction-requests'
import { SignInReopens } from './host-split/signin-reopens'
import { ProviderLimitReads } from './host-split/provider-limits-and-person-reads'
import { CutTurnContinuations } from './host-split/cut-turn-continuations'
import { AgentKnowledgeAndSettings } from './host-split/agent-knowledge-and-settings'
import { AgentDirectoryReads } from './host-split/agent-directory-reads'
import { QuestionsItRaises } from './host-split/questions-a-conversation-raises'
import { TurnHandover } from './host-split/turn-handover'
import { WindowLooksAndClaims } from './host-split/window-looks-and-claims'
import { TurnWords } from './host-split/turn-words'
import { SendNotices } from './host-split/send-notices'
import { ProviderAnswers } from './host-split/provider-answers'
import { SessionSettings } from './host-split/session-settings'
import { TurnGate } from './host-split/turn-gate'
import { CallerGates } from './host-split/caller-gates'
import { StopAsks } from './host-split/stop-asks'
export type {
  WaitOnAsked,
  TakeBackOutcome,
  AgentRecordReading,
  UpdateWorkOutcome,
  TakeOnWorkOutcome,
  CreateAgentOutcome,
  ProposeRulesOutcome,
  AgentOwnNotesOutcome,
  AgentRulesOutcome,
  McpServerRequestOutcome,
  McpServerAsked,
} from './host-split/host-command-contracts'
import {
  grantsOf,
  theWorkFoldersFor,
  theWorkFoldersALaunchCarries,
  whatAGrantReaches,
} from './host-split/folder-grants'
import {
  aRefusalAPersonReads,
  aFolderThatIsGoneAsARefusal,
  howAFailureReads,
} from './host-split/start-refusals'
import {
  SchedulePlanning,
  WAKE_LEAD_MS,
  THE_ONE_CLOCK_ERA,
  type OwedToItsJobs,
  type PlannedWake,
} from './host-split/schedule-planning'
import { QuestionAnswers } from './host-split/question-answers'
import { LedgerWrites } from './host-split/ledger-writes'
import { Launching } from './host-split/launching'
import { StallNotices } from './host-split/stall-notices'
import { ListingReads } from './host-split/listing-reads'
import { RegistrationAndLedger } from './host-split/registration-and-ledger'
import { WorkCardReads } from './host-split/work-card-reads'
import { EventDelivery } from './host-split/event-delivery'
import { SendBlock, type CaughtSendHold } from './host-split/send-block'
import { WorkspaceReads } from './host-split/workspace-reads'
import { LaunchInstructionFacts } from './host-split/launch-instruction-facts'
import { ProcessMemoryReads } from './host-split/process-memory-reads'
import { TranscriptReads } from './host-split/transcript-reads'
import { SendAndQueue } from './host-split/send-and-queue'
import { WaitsStaleAndLevels } from './host-split/waits-stale-and-levels'
import { DeliveryAndWindow } from './host-split/delivery-and-window'
import {
  ASKS_A_PERSON_STEPS,
  GRANTS_MAY_MOVE,
  MOVES_A_LIVE_FACT,
  MOVES_A_PIECE_THAT_WAITS_ON_WHO_WROTE,
  MOVES_ITS_GIVERS_WAIT,
  MOVES_ITS_NAME,
  MOVES_WHAT_A_PERSON_IS_ASKED,
  theSameLevel,
} from './state-publication-inputs'
import { LocationAccess } from './host-split/location-access'
import type { RuntimeHostDeps } from './host-dependencies'
export type { RuntimeHostDeps } from './host-dependencies'
import { ConversationIdle } from './conversation-idle'
import { ModelCatalogues } from '../connections/catalogues'
import { ModelProbe } from './host-split/model-probe'
import { aKeyIsSaved, connectionForLaunch, prepareConnectionHome } from '../connections/runtime'
import { AgentKnowledge } from './host-split/agent-knowledge'
import { AgentInputReads } from './host-split/agent-input-reads'
import { HomeLaunchesAndSignIns } from './host-split/home-launches-and-sign-ins'
import { SessionBundles } from './host-split/session-bundles'
import { FirstMessageStarts } from './host-split/first-message-starts'
import { ProviderUsage } from './host-split/provider-usage'
import { ProviderCredentials } from './host-split/provider-credentials'
import { ActionsAndTakeBacks } from './host-split/actions-and-take-backs'
import type {
  ProviderLaunchChoices,
  ResolveProviderLaunchInput,
  ResolvedProviderLaunch,
} from '../../shared/provider-launch'
import { filesLibraryForWindow, teamProfileGraphForWindow } from './window-reads'
import type {
  FactsAQueueCarries,
  ThePieceWrittenDown,
  ThePieceATurnCarries,
  OneMessageOfATurn,
  TurnFacts,
  InterruptOutcome,
  TheStopItsWordsAsked,
  AnswerWithItsStop,
  MessageNowOutcome,
  RecordedAgentMessage,
  TheDoorsReach,
  NewBriefDelivery,
  Told,
} from './message-records'
export type {
  TurnFacts,
  InterruptOutcome,
  TheStopItsWordsAsked,
  AnswerWithItsStop,
  MessageNowOutcome,
  TheDoorsReach,
  NewBriefDelivery,
  Told,
} from './message-records'
import type { FindFilesAsked, FoundFiles } from './kept-file-search'
import { KeptFiles } from './kept-files'
import { WaitingCount, waitingTotal } from './waiting-count'
import { startRecordedMessage } from './start-recorded-message'
import { AskRecording } from './host-split/ask-recording'
import { ReplyDelivery } from './host-split/reply-delivery'
import { PerAnswerReads } from './host-split/per-answer-reads'
import { WorkReads } from './work-reads'
import { ReconciliationNotices } from './host-split/reconciliation-notices'
import { QueuedDeliveries } from './host-split/queued-deliveries'
import {
  listConversationTasks,
  readAllConversationTasks,
  readConversationTasks,
  type ConversationTasksInput,
} from './conversation-tasks'
import type {
  AllConversationTasksInput,
  ConversationTaskPageInput,
} from '../../shared/conversation-task-page'
import { GiveWork } from './give-work'
import type {
  ConversationIdentity,
  ConversationIdentityBatchInput,
  ConversationRenameInput,
  ConversationRenameResult,
  ConversationTitleAuthor,
  ConversationTitleHistory,
  ConversationTitleHistoryInput,
  ConversationTitledEvent,
  CurrentRulesInput,
  CurrentRulesResult,
  CurrentRulesSetEvent,
} from '../../shared/conversation-title'
import { CURRENT_RULES_CHARS } from '../../shared/conversation-title'
import {
  canonicalAddressOf,
  describeConversation,
  isRecordedServiceConversation,
  resolveConversationAddress,
} from '../db/conversation-address'
import { theWorkReplyEvent } from './reply-commit'
import type { WorkReplies } from '../database/work-replies'
import type { WorkRecords } from '../database/work-records'
import { sqliteWorkReplies } from '../database/sqlite/ledger/work-replies'
import type { KeptResources } from '../database/kept-resources'
import { sqliteKeptResources } from '../database/sqlite/ledger/kept-resources'
import { sqliteLedgerAppends } from '../database/sqlite/ledger/appends'
import { sqliteWorkRecords } from '../database/sqlite/ledger/work-records'
import type { MovedRequests } from '../database/moved-requests'
import { sqliteMovedRequests } from '../database/sqlite/ledger/moved-requests'
import type { LedgerAppends, RowToAppend } from '../database/ledger-appends'
import { anOverflowToKeep, madeFilesToKeep } from './kept-files'
import { sendReceipt, type SendFacts } from './send-receipt'
import { outboundQuestionText } from './outbound-question-words'
import {
  INLINE_TEXT_LIMIT,
  inputsWithOverflow,
  keepSendOverflow,
  keepTasklessSendFiles,
  keepTasklessSendText,
  questionPromptForModel,
  textWithOverflowResource,
  type PreparedSendFiles,
  type PreparedSendText,
  type SendOverflow,
} from './send-overflow'
import type { SendReceipt, SendRecipientState } from '../../shared/tool-outcome'
import type { NewSessionRecord, ProviderFailureEvidence } from '../db/session-store'
import type {
  ItsLedger,
  StateLedger,
  WorkOutOf,
  EndedPieceDetail,
  PieceBoard,
  PieceRecord,
  TaskRecordSelection,
  MadeByItsProfile,
  WhatAPieceIsToIt,
} from './work-records'
export type {
  PieceBoard,
  PieceRecord,
  MadeByItsProfile,
  EndedPieceDetail,
  WhatAPieceIsToIt,
} from './work-records'
import type {
  ProfileReport,
  ProfileReading,
  RulesOnARecord,
  WhoStartedIt,
  ConversationOnARecord,
  PieceOnARecord,
} from './agent-records'
export type { ProfileReading, WhoStartedIt, ConversationOnARecord } from './agent-records'
import {
  errorMessage,
  theGoAheadWasNotSent,
  approvalDisclosure,
  sessionDisclosures,
  settingsDisclosure,
  instructionsFor,
  describeApprovalMode,
  type WhatAFailedTurnWasFor,
  type HeldGrant,
  type SessionEnding,
} from './session-disclosures'
export type { WhatAFailedTurnWasFor } from './session-disclosures'
import {
  dealtWith,
  scheduleNoticesText,
  theSameIsSaid,
  whatItSaysIsNotStarted,
  type NoticeAboutAJob,
  type WordOwed,
} from './schedule-notices'
export { scheduleNoticesText, type NoticeAboutAJob } from './schedule-notices'

import {
  type AgentsListed,
  type DirectoryPageInput,
  type ArchivedListed,
  type StoppedOnAPerson,
  type AgentCard,
} from './agent-directory'
export type { AgentsListed, ArchivedListed, StoppedOnAPerson, AgentCard } from './agent-directory'
export type { FindFilesAsked, FoundFiles } from './kept-file-search'
import {
  THE_APP_ITSELF,
  mayControl,
  mayClaim,
  mayHandBack,
  mayCommand,
  mayAnswerAsAHuman,
  aPersonTypedIt,
  aPersonIsAsking,
  theSurfaceAsking,
  whoDidIt,
  agentCallerId,
  sessionSpeakingAs,
  type RuntimeEventSink,
  type CallerIdentity,
  type Caller,
} from './conversation-caller'
export {
  THE_APP_ITSELF,
  mayControl,
  mayHandBack,
  mayCommand,
  mayAnswerAsAHuman,
  aPersonTypedIt,
  whoDidIt,
} from './conversation-caller'
export type { RuntimeEventSink, CallerIdentity, Caller } from './conversation-caller'
import type { ProviderHomesReprovision } from '../../shared/runtime-ipc'
import { providerAuthPolicies } from '../providers/index'
import type { IdentityFact } from '../providers/auth-policy'
import {
  providerDefinitions,
  providerCatalogue as registeredProviderCatalogue,
} from '../providers/index'
import { transcriptMessageForDisplay } from '../providers/error-presentation'
import { withManagedPluginAttachments, type CompactResult } from '@brobot2/runtime'
import type { FilesLibraryRequest, FilesLibraryResult } from '../../shared/files-library'
import type {
  TeamProfileGraphRequest,
  TeamProfileGraphResult,
} from '../../shared/team-profile-graph'
import type { SkillsRequest, SkillsReply } from '../../shared/skills-window'
import type { PastWorkSearchResult, PastWorkTranscriptScope } from '../../shared/past-work-search'
import type { RecentActivityReading } from '../../shared/recent-activity'
import {
  linkKindOf,
  deletedLink,
  parseLinkTarget,
  unavailableLink,
  type LinkResolution,
} from '../../shared/link-resolution'
import { LINK_TITLE_CHARS } from '../../shared/links'
import {
  WorkReconciler,
  WORK_RECONCILIATION_MS,
  currentIncident,
  whoWasTold,
  type ReconciliationPiece,
} from './work-reconciliation'
import type {
  HolderReconciliationReceipt,
  ProviderFailureReconciliationEvent,
  WorkRecoveryEvent,
  ReconciliationReceipt,
  WorkReconciliationEvent,
} from '../../shared/reconciliation-contracts'
import { providerFailureDiagnosis } from '../../shared/work-reconciliation'
import { indexWorkerReadings } from '../worker-readings'
import type { WorkerBindingReading } from '../../shared/worker-reading'
import type { StartAttemptLine } from '../start-attempt-line'
import type { NormalWorkerAssignment, WorkerBorn } from '../profile-execution-file'
import {
  RUNTIME_CHANGE_SUBJECTS,
  TURN_ATTRIBUTION_KEYS,
  type SetStarredConversation,
} from '../../shared/runtime-ipc'
import { moveOfferDecisions, recordMovedRequest, rejectOpenMoveOffersForTurn } from './move-request'
import { originalMoveRequest, previousMoveDecision } from '../database/sqlite/ledger/move-reads'
import { DO_IT_HERE, MOVE_WORDS } from '../../shared/move-request'
import type { MoveOffer, MoveRequestAck, DecideMoveRequestInput } from '../../shared/move-contracts'
import { BUILT_IN_SKILLS_FAILURE } from '../../shared/built-in-skills'
import { randomUUID } from 'node:crypto'
import { returnedDocumentIndex } from '../resources/returned-document-index'
import { CurrentProviderLimitFacts } from './current-provider-limit-facts'
import type { SkillLaunchSelection } from '../skills/launch-selection'
import type { PreparedBuiltInSkills } from '../skills/prepare-built-in-skills'
import type { TextPackRead } from '../skills/text-pack'
import type {
  AgentRuntime,
  AuthState,
  ContextReading,
  NotStartedBecause,
  PermissionDecision,
  ProviderUsageEvent,
  ReprovisionOutcome,
  RuntimeEvent,
  SessionHandle,
  SessionRef,
  TurnLimit,
  TurnProvenance,
  UserInputResponse,
  StartPhaseSink,
} from '@brobot2/runtime'
import { join } from 'node:path'
import {
  askedOfTheChannel,
  type UserInputQuestion,
  resolveReasoningEffort,
  // ⚑ **657 · the one half of a refused turn that clears on its own** — `queueMessage` holds it.
  TurnInProgress,
  // ⚑ **708 · each provider's command prefix, known before any list is** (`R42`).
  PROVIDER_COMMAND_PREFIX,
  withDeadline,
  type AgentToolset,
  type AgentToolAnswer,
  type LaunchSetting,
} from '@brobot2/runtime'
import {
  providerDescriptor,
  providerRecord,
  providerSchema,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import { archivedInMemory, type ArchivedConversations } from '../archived-file'
import {
  type FileLeft,
  memoryNotesOf,
  providerFilesOf,
  removeFromHome,
} from '../conversation-files'
import type { TreeDeleted } from '../db/conversation-tree'
import type {
  ArchiveOutcome,
  DeleteOutcome,
  DeletePart,
  DeleteVerdict,
} from '../../shared/conversation-archive'

import { userProviderHomePath } from '../adopt/user-homes'

import { recheckHandedPaths } from './handed-path'
import { ReopenQueue } from './reopen-queue'
import { type InstructionContext, type TheBuildRunning } from './factory-text'
import { notesThatAppeared } from './memory-notes'
import type { ProviderSignIn } from '@brobot2/runtime/provider-module'
import type { ProviderAuthOps } from '../providers/auth-operations'
import type { GivenFolder } from '../../shared/work-folders'
import {
  // 🔴 **610 · the derivation the rail already draws, CALLED rather than copied** (HO-092 §2.1).
  // ⛔ A second naming rule here would be the defect `449` closed on the other side: *"the identity
  // a person NAMED showed up under its name in one list and under its slug in another."*
  agentName,
  PROVIDER_NAME,
} from '../../shared/runtime-ipc'
import type {
  AgentIdentities,
  AgentIdentity,
  CwdVerdict,
  NewAgent,
  ProviderSignInResult,
  RuntimeChangeMessage,
  AgentStateMoved,
  ProcessMemory,
} from '../../shared/runtime-ipc'
import type { ModelList, ReportedModel } from '../../shared/model-choice-contracts'
import type {
  InstructionProposedEvent,
  InstructionChangedEvent,
  InstructionSettledEvent,
  McpServerRequestedEvent,
  TranscriptEvent,
  PendingCompactionEvent,
} from '../../shared/conversation-events'
import {
  ABriefThatDidNotArrive,
  cannotRunOf,
  AStartThatDidNotHappen,
  SessionUnavailable,
} from './session-unavailable'
import {
  labelsSaid,
  takeOnWorkRequestSchema,
  workRequestRefused,
  doneConditionText,
  workBriefText,
} from './spawn-rails'
import type { ListsAsLastRead, ModelRefusal } from '../connections/model-rails'
import type {
  AdmittedSpawn,
  AStallAGiveNames,
  GiveOutcome,
  GivingConversation,
  HeldPiece,
  ServiceAtAGive,
  WhatItRunsOn,
} from './spawn-rails'
export type { GiveOutcome } from './spawn-rails'
import { agentIdentityRowId, foldProfileName } from '../db/identity'
import { createSqliteAgentNotes } from '../database/sqlite/agents/own-notes'
import type { AgentCreationBook, AgentNotes, AgentRulesBook } from '../database/agents'
import { asyncAgentCreationBook, asyncAgentRulesBook } from '../database/sqlite/agents/rules-book'
import { LinkAnswers, type ReadLinkAnswer } from './link-answers'
import type { Exchange, ReceivedInATurn, TranscriptAsked } from '../../shared/last-exchange'
import type { WhatARestartWouldStopIn } from '../../shared/updates'
// ⚑ **D-016 · commit 7 · a conversation named by the piece it owns** (R1, R3), and a person's
// rename of a piece (R4) — beside the one spelling of a piece.
import {
  anAddressOf,
  // ⚑ **467 · the one derivation of *what work is this conversation holding*** — see `openWorkOf`.
  openWorkOf,
  pieceLine,
  pieceNumbersOf,
  RETITLE_SAID,
  theConversationCalled,
  theWorkAlone,
  type RetitleRail,
  type WorkClosedByAPerson,
  type WorkRetitled,
  type WorkTakenBackByAPerson,
  type WorkThatNamesIt,
} from '../../shared/piece-called'
import {
  MADE_FILES_LISTED,
  type DocumentContent,
  type DocumentForm,
  type ResourceRole,
} from '../../shared/documents'
import { refuseResource, type OfferedFile, type ResourceRefusal } from '../resources/resources'

import {
  libraryChild,
  type LibraryEntry,
  type LibraryPage,
  type LibraryQuery,
} from '../library/session-library'
import type { SessionBundle } from '../archive/export-session'
import type { TurnAsSent } from '../../shared/turn-as-sent'
import { createLaunchRegistry, type Launch } from './launch-registry'
import { type ResourceClaim } from './held-resources'
import { joinLiveHosts, workRunningElsewhere, type LiveHost } from './live-hosts'
import {
  HISTORY_WINDOW_MAX_EVENTS,
  HISTORY_WINDOW_TURNS,
  type AdoptionReport,
  type ApiKeyChanged,
  type ApiKeyCheck,
  type ProviderResources,
  type ProvidersChangedMessage,
  type ProviderUsageReading,
  type UsageWindowSeen,
  type ProviderVersion,
  type KeptRuleRemoved,
  type KeptRules,
  type ProviderSetup,
  type ApiKeyStatus,
  type AnswerAck,
  type ProviderAnswerAck,
  type ApprovalModeDisclosure,
  type CreateSessionInput,
  type CreatedSession,
  type ProviderConfigInfo,
  type ExportAsked,
  type ExportedSession,
  type HistoryWindow,
  type ImportedBundle,
  type ImportedFromHome,
  type ImportedRecording,
  type LedgerStatus,
  type RebuiltLedger,
  type ProviderCapabilityMap,
  type AgentProviderSet,
  type ReleasedSession,
  type ResumedSession,
  type FirstMessageAnswer,
  type RuntimeEventMessage,
  type QueuedMessageDisclosure,
  type QueueOutcome,
  type WordsKeptForItsStart,
  type SessionHandover,
  type ChildSendResult,
  type ChildStateResult,
  type ChildWorkInput,
  type ChildWorkResult,
  type CommandTail,
  type ToolAnswer,
  type ResourceReading,
  type ResourceDrawing,
  type ResourceReveal,
  type FilesKept,
  type FilesKeptForWindow,
  type FilesKeptScope,
  type KeptFile,
  type WorkflowOutputResult,
  type InstructionSourceResult,
  type RevealResult,
  type MessagePath,
  type MessagePathAsk,
  type MessagePathTarget,
  type OpenMessagePathResult,
  type ConfigFileResult,
  type SessionPathTarget,
  type ResumableSessionInfo,
  type RunningState,
  type UnresumableSessionInfo,
  // ⚑ **D-027 · the most messages one turn delivers** — see `theTurnItTakes` — and the messages
  // a turn delivered.
  MAX_TURN_PARTS,
  theMessagesOf,
} from '../../shared/runtime-ipc'
import type { LeadInFront, UserTurnEvent } from '../../shared/human-answer-contracts'
import type { SessionSettingChanged, ModelCatalogue } from '../../shared/model-choice-contracts'
import type { HandedPath } from '../../shared/attachment-contracts'
import type {
  MemoryLoadedEvent,
  MemoryNoteEvent,
  MessageSentEvent,
  ToolRefusedEvent,
  ReplyUndeliveredEvent,
  ReopenedEvent,
  LaunchedEvent,
  UserDecisionEvent,
  QueuedMessageEvent,
  UnqueuedMessageEvent,
  UserCommandEvent,
  StopUnansweredEvent,
  RestoredFromTheArchiveEvent,
  ReplacedByEvent,
  ReplacesEvent,
  MailboxKind,
} from '../../shared/conversation-events'
import type { KeptPromptStart } from '../../shared/instruction-contracts'
import { hasCompactionAfter, promptStartFor } from './kept-prompt-start'
import type { PromptUpdateBaseline } from '../../shared/human-answer-contracts'
import type {
  RequestEscalatedEvent,
  QuestionAskedEvent,
  RequestRoutedEvent,
  RequestInterruptedEvent,
  QuestionWithdrawnEvent,
  QuestionRecipientEndedEvent,
  QuestionEndedWithItsPieceEvent,
} from '../../shared/question-contracts'
import type {
  WorkRestartedEvent,
  WorkStallTold,
  WorkRepliedEvent,
  WorkTakenBackEvent,
  WorkRetitledEvent,
  WorkStatusSetEvent,
  WorkRebriefedEvent,
  WorkClosedEvent,
  WorkSentEvent,
  WorkInterruptedEvent,
} from '../../shared/task-contracts'
// ⚑ **F097** — whose words a turn's messages are, read the same way by the fold.
import { aPersonsOwnWords } from '../../shared/a-persons-own-words'
import { aRowADeliveryCanStart, ledgersSkippedOf, skipTheLedger } from '../db/session-store'
import { rowsUnreadOnce } from '../db/rows-unread'
import { type Committed, type CommittedRow, type WholeChange } from '../database/committed-changes'
import { whatACommitShows } from '../database/commit-shows'
import type {
  LeftRunning,
  LiveSessionRow,
  OpenTurn,
  RecordedSession,
  ResumableSession,
  ResourceRow,
  SessionStore,
  ThreadLeadRow,
  WaitingMessage,
  WorkRow,
} from '../db/session-store'
import type { RowsUnread } from '../db/rows-unread'
import { AGENT_TOOL_SERVER, aWakeThatDidNotHappen, agentToolsFor } from './agent-tools'
// ⚑ **516 · the registry's rules and its row shape** — a `src/shared` module, so the renderer names
// the same row this host writes.
import { type ExternalMcpServerReach, type ExternalMcpServerRow } from '../../shared/external-mcp'
import type { RefusalFacts } from '../../shared/refusals'
import type { ToolName, ToolRefusal } from './agent-tools'
import { aTaskChoiceSaid } from './tool-families/delivery'
import type { AgentStatusRead } from './tool-families/host'
import {
  type AQuestionAStopEnded,
  THE_PERSON_AT_A_WINDOW,
  type ACallerWithAnId,
  type AStopAskedFor,
  type TurnOrigin,
  type WhereTheSenderStands,
} from './turn-origin'
import {
  type OtherConversations,
  type AQuestionItHasOpen,
  type AHelperInTheTurn,
  type CurrentWorkInTheTurn,
} from './what-this-app-adds-to-a-turn'

import {
  ACommandTakesNoAttachments,
  aPersonsCompaction,
  mightBeAPersonsCommand,
} from './a-command-goes-as-typed'
import { REPLY_SUMMARY_LIMIT } from '../../shared/reply-summary-limit'
import {
  AN_AGENT_THIS_APP_CANNOT_NAME,
  REPLY_LANDED,
  admitReply,
  aNoticeALaterFactRetracted,
  aQuestionNoticeALaterFactRetracted,
  refuseReply,
  replyUnkeptFileReason,
  resourcesSaid,
  type WhatMadeItFalse,
  type ReplyOutcome,
  type ReplyRefusal,
} from './reply-rails'
// ⚑ **`TASK_IS_OPEN` — what *open* means for a piece**, the one predicate every door asks.
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import {
  // ⚑ **D-016 · commit 6 — a piece a conversation gave**, for every reader that tells, delivers to
  // or retracts from its giver.
  givenByAConversation,
} from '../../shared/tasks'
import {
  // ⚑ **603/609 · the ONE composition every surface that reports a task's state reads**
  // (HO-091 §1). ⛔ It takes ONE source of everything a conversation is waiting on — `HO-088` §5.1:
  // *one mechanism, three sources — NOT three mechanisms*.
  composeWhatEachPieceIsWaitingOn,
} from '../../shared/task-wait-vocabulary'
// ⚑ **D-022 · R4 — what a delivery row drives**, the fold's own spelling — see
// `HostedSession.itsTurnDrives`; ⚑ D-027: of a turn that delivered several, the one they share.
import { theDriveOfTheTurn, thePiecesTheTurnNames } from '../../shared/piece-fold'
import type { AgentMessageKind, WaitOn } from '../../shared/task-contracts'
import type {
  PieceAConversationGave,
  PieceRow,
  TaskOutcome,
  WhatAConversationIsWaitingOn,
  WhatEachConversationIsWaitingOn,
  WorkGivenOut,
} from '../../shared/task-contracts'
import {
  REQUEST_IS_OPEN,
  // ⚑ **609 · the permission half of *a person owes something here*.**
  // ⚑ **611 · the moment a request became a person's — the escalation's stamp, or its own.**
  aPersonsSince,
  // ⚑ **603 · the derivation a take-back counts and the composition reads.**
  openQuestionsByWork,
  // ⚑ **D-019 · a row the two wait reads select** — what drops a kept read (`waitAsLastRead`).
  aWaitReads,
  type UnreadQuestion,
} from '../../shared/questions'
import type {
  LedgerWalk,
  PersonsDecision,
  PersonsQuestion,
  RaisedQuestion,
  RequestState,
  RoutedRequest,
  VisibleQuestion,
  WorkInHand,
} from '../../shared/question-contracts'
import type { WorkspaceReading } from '../../shared/workspace-reading'
import { didIt } from '../../shared/who-did-it'
import type { WorkSearchQuery, WorkSearchResult } from '../../shared/work-search'
import { WorkSearch } from './work-search'
import { LIMITS_READ_BOUNDS } from '../database/limits-bounds'
import { PersonsQuestions } from './persons-questions'
import type { StateWork } from '../database/window-work-reading'
import type {
  WindowReadQuery,
  WindowReconciliationFolds,
  WindowReadResult,
} from '../database/window-read-protocol'
import {
  WINDOW_CHECKPOINT_EVERY_MS,
  WINDOW_CHECKPOINT_FIRST_MS,
  WindowReadMissed,
  WindowReadUnavailable,
} from '../database/window-reads'
// ⚑ **624 · the app's own report, as a subject a turn carries** — see `app-notice.ts`.
import { NOTICE_MEANS, type AppNotice } from '../../shared/app-notice'
// ⚑ **582 · the `configured` layer.** ⛔ Type-only but for the vocabulary the doors below spell —
// the fold and the bound live in `shared/` so the wire, the store and the surface read one copy.
import type {
  AgentInstructionsReading,
  InstructionAskWaiting,
  RulesAuthor,
} from '../../shared/own-instructions'
// ⚑ **F009 · how an agent's rules begin**, as its record quotes them.
import { howTheRulesBegin } from '../../shared/own-instructions'
import {
  type OwnNotesWrite,
  type OwnNotesReading,
  type OwnNotesReceipt,
  type AgentOwnNotesReading,
} from '../../shared/own-notes'
// ⚑ **625 · the memory door's shapes**, type-only for `own-instructions`' reason exactly: the
// vocabularies live in `shared/` so the wire, the store and the popup read one copy.
import type {
  MethodBody,
  MethodLibrary,
  MethodDeleteSelection,
  MethodChangeResult,
  MethodHistoryResult,
} from '../../shared/saved-method-library'
import type {
  AgentMemoryAmended,
  AgentMemoryReading,
  MemoryAmendmentAsked,
  MemoryUndoAsked,
  MemoryCheckAsked,
  MemoryChecked,
} from '../../shared/agent-memory'
import { type AgentMemoryInputs } from './agent-memory'
import type {
  WhatALaunchGave,
  WhatTheModelGot,
  WhatThisAgentWasGiven,
} from '../../shared/what-this-agent-was-given'
import type {
  AgentRulesReading,
  AgentRulesReceipt,
  AgentRulesWrite,
  RulesBaseline,
} from '../../shared/agent-rules'
// ⚑ **543 · the relationship shapes** — types only; the one function in that module builds a work
// edge from a task row and is the STORE's to call, beside the walk that found it.
import type { LastReported, SpawnEdge, WhoCalledWhom, WorkEdge } from '../../shared/who-called-whom'
import {
  type ForestNodesPage,
  type ForestReading,
  type ForestScope,
} from '../../shared/the-whole-forest'
import type { ActedBy } from '../../shared/who-did-it'
// ⚑ **533** — this host hands the store's rows straight on, so the recogniser and its fold stay
// where the store is; what a person is told is the account in use's ({@link limitsOfTheAccountInUse}).
import {
  PROVIDER_WALL_LOOKBACK_MS,
  type ProviderLimitAccountLife,
  type ProviderLimitSeen,
} from '../../shared/provider-limit'
import type { WorkIncident } from '../../shared/work-incidents'
import type { WaitingOnWhoWrote } from '../../shared/waiting-on-who-wrote'
import type { Coverage, PublicationEpoch } from '../../shared/data-version'
import {
  RECENT_CONVERSATION_PAGE_SIZE,
  type ListingAnswer,
  type ListingRefused,
  type PublishedListing,
  type RecentConversation,
} from '../../shared/listing-published'
import {
  PERSONS_PARTS,
  PERSONS_ROW_KEY,
  type CountedRows,
  type PersonsPart,
  type PersonsQueue,
  type PersonsQueueAnswer,
  type PersonsQueueRefused,
} from '../../shared/persons-published'
import { limitIdentity, type ReadingInUse } from '../providers/limits-in-use'
import type { KnownAccount } from '../provider-accounts-file'
import { whatTheThreadHolds } from './codex-lead'
import type { AgentRemoved, ItsProvider } from '../../shared/agent-roster'
import { sameModel } from '../../shared/model-choice'
import type {
  AgentModelChoice,
  ModelAndEffort,
  ModelChoiceSaved,
  SelectedModel,
  WhereItCameFrom,
} from '../../shared/model-choice-contracts'
import { A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION } from '../../shared/persons-questions-read'
import {
  admitAnswer,
  NOT_A_PERSONS_TO_ANSWER_HERE,
  NO_SUCH_QUESTION_TO_ANSWER,
  questionKey,
  questionText,
  quotingTheQuestion,
  refuseQuestion,
  type AnAnswerOnItsWay,
  type AnAnswersOrigin,
  type WithdrawQuestionOutcome,
  type AskOutcome,
} from './question-rails'
import { type ExplicitStopNotice } from './stop-turn'
import {
  type CompactConversationInput,
  type CompactConversationOutcome,
  type CompactionRequest,
} from './compact-conversation'
import { distilSkipping } from './digest'
import { MAX_DIGEST_SPAN_MS, WINDOW_WAS_CHOSEN, type DigestReading } from '../../shared/digest'
import { newQueuedMessageId } from './queued-message'
import { newWorkId } from '../db/ids'
import { type McpServerRequestWaiting } from '../../shared/mcp-server-requests'
import type { QueuedMessage } from './queued-message'
import { DEFAULT_PROFILE_ID, assertProfileMayBeCreated } from '../connections/homes'
// ⚑ **575 · the sibling of the line above** — see {@link BeingDoneTracker}, which is fed from the
// same line of {@link RuntimeHost.deliver} and for the same reason.
import type { ConversationAtWork, WhatIsBeingDone } from '../../shared/what-is-being-done'
import {
  agentStateWords,
  backgroundWhat,
  NOTHING_IN_THE_BACKGROUND,
  NOTHING_SCHEDULED,
  scheduleHeld,
  somethingRunning,
} from '../../shared/agent-state'
import type { AgentState, ScheduleLevel } from '../../shared/agent-state-contracts'
// ⚑ **D-029 · a job's time, with its day where that is not today** — {@link scheduleNoticesText}.
import { clockTimeFrom } from '../../shared/clock'
import { theZoneReadNow, type LocalZone } from '../../shared/local-time'
import { type CalendarSource } from '../../shared/schedule-wake'
import { type ReceiptSchedulePlan } from '../../shared/schedule-receipts'
import type { ToldNotice } from '../schedule-attempts-file'
import {
  createScheduleAttemptsOwner,
  type ScheduleStartReservation,
} from './schedule-attempts-owner'
import {
  entryWithout,
  kindOf,
  NO_PROFILE_EXECUTION,
  readAgainstTheDatabase,
  reconcileProfileExecution,
  type ProfileExecution,
  type ProfileExecutionRead,
  type ProfileKind,
  type Reconciled,
} from '../profile-execution-file'
import {
  newNoticeId,
  NO_CUTS_KEPT,
  withoutOldCuts,
  type CutRecord,
  type CutState,
  type KeptCuts,
  type NotContinuedBecause,
} from '../turns-the-app-cut-file'
import {
  hostCalendar,
  isScheduleEvidence,
  RECEIPTS_LEVEL_SOURCE,
  heldUntil,
  ScheduleEvidence,
} from './schedule-evidence'
import { profileSignInKey, ItsSignInMovedOn } from './host-split/sign-ins'
import {
  externalMcpContext,
  type PassedUpCopies,
  TOLD_ABOUT_A_SERVER_REQUEST,
} from './host-split/server-requests'
import { ConversationInspection, noPageBefore } from './host-split/conversation-inspection'
import {
  type WhatTheGateDecided,
  type WhatTheGateIsAsked,
  WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
  workFoldersIn,
  grantOf,
  whoseWordsTheseAre,
  theSenderItsAuthorshipNames,
  aPersonsOwn,
  whoseConversationIs,
  nameTheConversation,
  keptFileOf,
} from './host-split/whose-words'
import { type UnclaimedSession, NO_SURFACE } from './host-split/unclaimed-sessions'
import {
  ITS_PIECE_HAD_ENDED,
  isANoticeForItsNextInput,
  isRunnableHeldMessage,
  somethingRunnableIsHeld,
  reasonSaid,
  ItsPlaceWasTaken,
  notTold,
  deliveryOf,
  type OwedQuestion,
  type OwedBy,
  type IntoItsLedger,
  type TheHeldMessagesCarrying,
  AStartAfterItsWordsWereKept,
  ItEndedBeforeItsNewBrief,
  type WhereAReplyWent,
  type WhereHeldWordsWait,
  whyItWasNotDelivered,
  ITS_RECORD_WOULD_NOT_TAKE_IT,
  aQuestionKey,
  type Startable,
  type HowItWasTakenBack,
} from './host-split/deliveries'
import {
  handBackTheMainProcess,
  type CardReads,
  type OneLook,
  type ListingReadFloor,
} from './host-split/answer-reads'
import { openWindowReads } from '../database/open-window-reads'
import {
  type ItsToolsMoved,
  type WordsForTheNextStart,
  type RecordedProviderFailure,
  type TheTurnOnAPiece,
  type WhoseTurnItIs,
  type ProviderHandover,
  type HostedSession,
  livenessFor,
} from './host-split/hosted-session'
import {
  type WhatAReopenWaitsFor,
  REOPEN_LOOP_GUARD_MS,
  A_TURN_THAT_DID_NOTHING_HOLDS,
  WHAT_A_REOPEN_ADDS,
  compactionClearsContext,
  aRefusedGiveOnlyHeardHousekeeping,
  aGiveReopenOnlyHeardHousekeeping,
  THE_ROWS_A_REFUSED_TURN_IS_READ_IN,
  type RefusedInputReference,
  theProviderLostIt,
  itCanNeverBeReopened,
  type SetAsideFor,
  SET_ASIDE_FOR,
  type BringingBack,
} from './host-split/reopens'
import {
  DEFAULT_INTERRUPT_WAIT_MS,
  DEFAULT_CLOSE_DRAIN_TIMEOUT_MS,
  DEFAULT_REOPEN_LEADS_GRACE_MS,
  DEFAULT_DELIVERY_WAIT_MS,
  DEFAULT_COMMAND_LIST_WAIT_MS,
  settledWithin,
} from './host-split/host-waits'
import {
  type ScheduleLevelsAtTheLaunch,
  WAKE_BRIEF_HOLD_MS,
  SCHEDULES_HELD,
  WAKE_CHECK_MS,
  WAKE_RETRY_MAX_MS,
  ITS_JOB_MESSAGES_WERE_NOT_DELIVERED,
  IT_COULD_NOT_WAKE,
  NEWER_WORDS_ABOUT_ITS_JOBS,
  NEWER_WORDS_ABOUT_ITS_JOBS_NOW,
  NEWER_WORDS_AFTER_A_DELETE,
  FIRST_BRIEF_OBSERVATION_MS,
  RESTART_WAKE_GAP_MS,
  WALLS_READ_FOR_MS,
  AFTER_THE_RESET_MS,
  LOOK_AT_THE_LIMIT_AGAIN_MS,
  RESTART_STOPPED_WITHIN_MS,
  NEWER_WORDS_ABOUT_WHAT_THE_RESTART_STOPPED,
  ITS_START_AFTER_THE_RESTART_FAILED,
  backgroundTheRestartStoppedText,
  A_CUT_TURN_IS_CONTINUED_WITHIN_MS,
  A_PROGRAM_IS_STARTED_AGAIN_AFTER_MS,
  A_LIMIT_IS_WAITED_FOR_AT_MOST_MS,
  AUTOMATIC_CONTINUATIONS_IN_A_ROW,
  continuationsInARow,
  LIMIT_WAKES_APART_MS,
  ACCOUNT_WAIT_MS,
  ACCOUNT_LOOK_EVERY_MS,
  theTurnWasCut,
  AT_ONCE_START_GAPS,
  type WakeUp,
  sayTheSweep,
} from './host-split/wakes-and-restarts'
import {
  CONVERSATIONS_ON_A_RECORD,
  PIECES_ON_A_RECORD,
  FILES_ON_A_RECORD,
  RULES_BEGIN_CHARS,
  NOT_THE_ONLY_APP,
  NOT_STARTED_A_SERVICE,
  QUEUED_NEVER_TOLD,
  MAY_FREE_A_SERVICE,
  A_SERVICE_IT_MAY_BE,
  A_SERVICE_IT_STAYS,
  NOT_REMOVED_UNREADABLE,
  NOT_REMOVED_OPEN_TWICE,
  NOT_REMOVED_NOT_SAVED,
} from './host-split/services-and-records'
import { type SessionSlot, type TheWordsOfAQuestion, onItsWayOut } from './host-split/session-slot'
import { FinalizeAndArchive } from './host-split/finalize-and-archive'
import { McpServerRequests } from './host-split/mcp-server-decisions'
import type { SessionSettingRows } from '../database/session-settings'
import type { SessionLives } from '../database/session-lives'
import { asyncSessionLives } from '../database/sqlite/session-lives'
import type { BundleImports } from '../database/bundle-imports'
import { asyncBundleImports } from '../database/sqlite/ledger/bundle-imports'
import type { WindowCheckpoint } from '../database/window-checkpoint'
import { asyncWindowCheckpoint } from '../database/sqlite/window-checkpoint'
import { asyncSessionSettingRows } from '../database/sqlite/session-settings'
import { LibraryImport } from './host-split/library-import'
import type { AcceptedAskReceipt, RecordedAskAttempt } from './host-split/ask-handoffs'
import { Teardown } from './host-split/teardown'
import { ServiceConversations } from './host-split/service-conversations'

/**
 * The main-process runtime host: it owns every live provider session, drives them
 * through the `SessionHandle` contract, and forwards their event streams to the
 * renderer that asked for them.
 *
 * It holds no provider specifics — those live in the adapters behind
 * {@link RuntimeHostDeps.createRuntime} — and it never renders anything. Its whole
 * job is lifecycle: create, pump, address, tear down.
 */

/** A take-back that did not happen, and why. */
type TakeBackRefused = Extract<TakeBackOutcome, { readonly ok: false }>

/** What a take-back writes with, once none of its refusals stands ({@link RuntimeHost.takeBackPiece}). */
interface TakeBackReady {
  readonly ok: true
  readonly piece: PieceRow
  readonly by: Caller
  readonly asAgent: string | null
  readonly held: TheHeldMessagesCarrying
  readonly session: HostedSession | null
  readonly queued: boolean
  readonly itsTurn: TheTurnOnAPiece | null
  readonly copies: PassedUpCopies
  readonly briefNeverDelivered: boolean
  readonly endedQuestions: number
}

export class RuntimeHost implements LiveHost {
  /**
   * Every session id this host owns — from the moment it is RESERVED, not from the moment a
   * provider answers. See {@link SessionSlot}.
   */
  /**
   * The sign-in objects this host can CANCEL, keyed by {@link signInKey}.
   *
   * ⚠️ **The key is the RESOURCE and the value remembers the PROFILE** (257 §1). Those were the same
   * string until `256` measured that they are not: Codex's key is now provider-wide, so the map can
   * no longer tell you whose gesture it is holding, and the refusal has to. `098`'s per-profile
   * reading survives inside the value, which is where it was always a fact about the caller rather
   * than about the thing being contended.
   *
   * 🔴 **It is no longer the ADMISSION** (293 §2, from 289 rank 4). Admission is
   * {@link claimResource} in `held-resources.ts`, which is process-wide and outlives a bounded
   * cancel; this map is what a Cancel button in THIS host's windows reaches, which is correctly
   * host-local — a window belongs to one host. ⛔ **Two structures with one lifetime is drift, so
   * the rule is written down rather than assumed: the claim's span is a SUPERSET of this entry's,
   * and nothing decides whether a gesture may start by reading this map.**
   */
  private readonly signIns = new Map<string, { profileId: string; signIn: ProviderSignIn }>()
  /**
   * 🟠 **The profile spellings this host is bringing into existence right now** (265 §4, from 259
   * lens B finding 4).
   *
   * ⛔ **A profile has never been an entity, so "does it exist" is a directory listing** — and a
   * creation in flight is a profile that exists in intent and not yet on disk.
   * `provisionProviderHome` makes the profile ANCESTOR before it awaits the provider leaf lock,
   * while `listProfileIds` counts a profile only once a `claude` or `codex` leaf is there. 243 made
   * that wait yield in-process — correctly; it fixed a real main-thread freeze — and in doing so
   * turned the half-made state into an interleaving point. Two creations differing only in case then
   * both passed the uniqueness check: one folder, one credential set and one memory on the shipped
   * case-insensitive volume, two physical homes on a case-sensitive one, and in both cases a single
   * folded identity in the database.
   *
   * ⚑ **The eighth instance of a correct fix moving a cost somewhere nobody was looking**, which is
   * now the dominant failure mode in this codebase and is recorded here rather than in a changelog.
   *
   * ⚠️ **An array and not a `Set`, because two launches may hold the same spelling** and each must
   * release exactly its own claim. ⚠️ **And exact spellings, not folded ones**: the fold belongs to
   * `profileAlreadyNamed`, which is the one implementation of it, and a second fold here would be
   * the drift 238 paid for.
   *
   * ⛔ **What it does NOT cover, said out loud:** the lock that triggers the interleaving can be held
   * by another PROCESS, and a host-local list protects only the second command in this one. The
   * complete answer is a profile-level identity on disk — see the 265 response.
   */
  private readonly profilesBeingCreated: string[] = []
  /**
   * 🔴 **Work a surface has asked for that does not own a slot yet** (265 §1, from 259 lens B
   * finding 1).
   *
   * ⛔ **The reservation is what {@link closeSessionsForOwner} can see, and a reopen waits BEFORE it
   * takes one.** `resumeSession` awaits {@link settleTeardown} first — correctly, since 075 — and for
   * the whole of that wait the host held nothing bound to the asking window. A reload, a renderer
   * crash or a destroyed window in that interval released the slots that existed, of which this was
   * not one; the wait then finished, the reservation was taken, and a provider started for a document
   * that no longer existed. Reachable by Close → Reopen plus an ordinary reload.
   *
   * ⚠️ **And re-checking `sink.alive` would NOT have fixed it**, which is why this is a registration
   * and not a liveness test. Sink identity is `webContents:<id>` and a reload replaces the document
   * while keeping both the id and `alive === true`; the release event is the only thing that knows a
   * generation ended. So the release marks these, and the resume reads the mark.
   *
   * ⚑ **Entries, not a counter per owner.** Two reopens from one window must be released together and
   * each has to be able to end on its own — a count would have to be right in both directions across
   * every throw path, and the wrong direction leaves a window permanently unable to reopen anything.
   */
  private readonly ownedWaits = new Set<{ readonly ownerId: string; released: boolean }>()
  private readonly slots = new Map<string, SessionSlot>()
  /**
   * **Every provider spawn this host has asked for, owned before it exists** (070, from 068 findings
   * 1, 2, 3 and 7). Sessions AND model probes — see `launch-registry.ts` for why those are one
   * thing. It is also where "the app is shutting down" now lives, because that flag and this
   * registry were answering the same question in two places.
   */
  private readonly launches = createLaunchRegistry()
  private readonly libraryImport: LibraryImport
  private readonly closeDrainTimeoutMs: number
  private readonly interruptWaitMs: number
  private readonly launchTimeouts: Readonly<
    Record<Provider, { readonly fresh: number; readonly resume: number }>
  >
  private readonly reopenLeadsGraceMs: number
  private readonly recordStartAttempt: ((line: StartAttemptLine) => void) | undefined
  private readonly monotonicNow: () => number
  private readonly deliveryWaitMs: number
  /** ⚑ 708 · see {@link DEFAULT_COMMAND_LIST_WAIT_MS}. */
  private readonly commandListWaitMs: number
  private readonly afterALimitResetsMs: number
  private readonly lookAtTheLimitAgainMs: number
  private readonly conversationIdle: ConversationIdle
  /** {@link RuntimeHostDeps.startGapMs}, or {@link RESTART_WAKE_GAP_MS}. */
  private readonly startGapMs: number
  /** The conversations a person archived ({@link RuntimeHostDeps.archived}). */
  private readonly archived: ArchivedConversations
  private readonly workSearch: WorkSearch
  /**
   * The conversations an archive or a delete is stopping now, with which: nothing starts them until
   * it is over ({@link resumeSession}), and no notice, held message or schedule asks to.
   */
  private readonly settingAside = new Map<string, SetAsideFor>()
  /**
   * A start bringing a conversation back from the archive, until its `reopened` row says so: the
   * rest of its tree, when each was archived, and the sentence. A start that fails puts them back.
   */
  private readonly bringingBack = new Map<string, BringingBack>()
  /**
   * 🔴 **657 · briefs on their way to a conversation, from `queueAs`' idle branch.**
   *
   * ⛔ **A brief is handed over first and its piece written down afterwards** (D-016 · R4: the
   * piece is recorded once the brief is sent) — so between the two, a message handed over meanwhile
   * would be framed as though that piece did not exist. ⚑ Each entry settles when its handover
   * does; `queueAs` waits for them before it decides. ⚠️ **Keyed here and not on `HostedSession`**, so the session's shape
   * — another dispatch's ground — does not move for a fact only this host reads.
   */
  private readonly deliveriesInFlight = new WeakMap<HostedSession, Set<Promise<void>>>()
  private readonly keptFiles: KeptFiles
  /** 731 · how much waits on a person, told to the Dock and the windows when it changes. */
  private readonly waitingCount: WaitingCount = new WaitingCount(
    () => this.waitingOnAPerson(),
    (count, unread) => this.deps.waitingCountMoved?.(count, unread),
    () => this.waitingRowsUnread,
  )
  private waitingRowsUnread = 0
  private readonly now: () => number
  private readonly modelCatalogues: ModelCatalogues

  /**
   * **The sessions this host is REBUILDING right now** (198, from 194 H1's second failure).
   *
   * Not derivable from {@link slots}, and the reason is a rule `rebuildLedger` already enforces:
   * a session the host is running is refused as `in-use`, so **every in-flight rebuild is a session
   * no slot names**. Without this set, {@link workInFlight} would answer that question with silence
   * and a second host would clear the marker of a build that is still writing.
   *
   * ⚠️ **A COUNT and not a flag.** Two derives of one session can overlap — an adopt pass and a
   * rebuild are different doors — and a set would let the first one to finish announce that nothing
   * is building while the second still is. That is the guard failing in the direction that hides
   * the defect, which is the shape 186 named.
   */
  private readonly building = new Map<string, number>()

  /**
   * ⛔ **612 · `escalationWindowMs` stood here and is GONE** (HO-088 §3.1) — with the deadline it
   * resolved, the sweep that read it and the timer that armed the look. ⚑ A parent that will not
   * answer passes the question up now, which is `611`'s verb and an ACT.
   *
   * ⚑ **616 · and `proposalBoundMs` stood beside it and went the same way** (HO-093 §2). ⚠️ **The
   * class holds no window at all now** — see {@link RuntimeHostDeps} for the three, together, and
   * for the one sentence that is true of all of them.
   */

  /**
   * ⛔ **608 · `whatBecameOfTheQuestion` stood here and is GONE with the wait** (HO-084 §4).
   *
   * ⚑ **`591` added it for one caller**: {@link askTheParent} read the routing row AFTER its race
   * so a model was told which of three silences it had met — the bound, an interruption or a
   * withdrawal — instead of being handed a bare `null`. ⛔ **There is no race now.** The rows are
   * written and the call returns in the same synchronous stretch, so the read could only ever have
   * answered `open`, and a field that can carry one value is a field that measures nothing
   * (`a-positive-assertion-must-differ-from-the-default`).
   *
   * ⚠️ **What it taught is kept in {@link RuntimeHost.deliverAnswer}'s neighbourhood rather than
   * here**: a ledger read that can outlive its own store must not throw out of a tool call. ⛔ The
   * gate's third run on `591` reported *`TypeError: The database connection is not open` …
   * `RuntimeHost.askTheParent`* with all 11,596 tests passing, because a released ask read the
   * store after `afterEach` had closed it. ⚑ `608` removed the read rather than the guard around
   * it, and the reason is written down here so the next dispatch to add one knows the hazard.
   */

  /**
   * ⚑ **D-017 · R1 — when this host came up, after the launch's repairs**: a stall from before it is
   * not an in-run one.
   */
  private readonly upSince: number

  private readonly startupRepairs = new Set<string>()
  private startupSteps: Iterator<() => void> | undefined
  private startupStep: (() => void) | undefined
  private startupAdvance: Promise<void> | undefined
  private finishStartup: (() => void) | undefined
  private repairingStartup = false
  private startupBegun = false

  /**
   * ⚑ **D-017 · R1 — the one start {@link ensureRunning} is making for each conversation**, and the
   * conversation it comes up as — ⚑ **R10**: the one that took its place, when it could never be
   * reopened.
   */
  private readonly startsInFlight = new Map<string, Promise<string>>()

  private readonly signInReopens: ReopenQueue
  private readonly signInStops = new Set<HostedSession>()
  private readonly signInRestarts = new WeakSet<HostedSession>()

  /**
   * ⚑ **D-017 · R10 — the conversations that can never be reopened, each with the one that took its
   * place** — read from the old ledgers' `replaced_by` rows at launch, one scan. ⛔ No index and no
   * migration: the ledger is the record, and this is its reading.
   */
  private readonly replacedBy = new Map<string, string>()

  /**
   * ⚑ **D-019 · the conversations whose state may have moved since the last flush** — see
   * {@link stateMayHaveMoved}.
   */
  private readonly statesToAsk = new Set<string>()

  /** ⚑ **D-019 · a flush is already asked for this turn of the loop** ({@link askTheFlush}). */
  private flushAsked = false
  private flushInFlight: Promise<void> | undefined
  private flushAgain = false

  /**
   * ⚑ **D-026 · the files kept since the last flush** — each piece with the ids its commit wrote;
   * see {@link filesWereKept}.
   */
  private readonly filesToSay: { readonly piece: string; readonly resources: readonly string[] }[] =
    []

  /**
   * ⚑ **D-019 · what the windows were last pushed of each conversation** — its state, as JSON, one
   * short string per conversation.
   *
   * ⛔ **A window's list read tells it a word too, so a listing forgets the row's entry**
   * ({@link oneReadPerListing}): a read can catch a state that moves back before the next flush —
   * a start that fails at once — and a push deduped against the word before it would leave that
   * window drawing the passing one. ⚑ So the first word derived after a read, or after a launch, is
   * always pushed; a window that already holds it draws it again.
   */
  private readonly stateSaid = new Map<
    string,
    { readonly key?: string; readonly state: AgentState | null }
  >()

  /**
   * ⚑ **D-019 · the two wait reads a RUNNING conversation's state was last derived from** — its
   * routings and its own questions ({@link ItsLedger}) — so a status, a level, a start or a delivery
   * re-derives it with no ledger read (0.2–0.4 s on an 88k-event ledger).
   *
   * ⚠️ **It departs from {@link oneWaitReadPerAnswer}'s rule — *per answer and never per host* — on
   * purpose, and that rule's own reason is what it answers**: *"a cache that outlived the call would
   * report a task as waiting after the answer had landed"* — and here the landing drops it. ⛔ Every
   * row those reads select that a running conversation's ledger takes passes {@link aRowWasWritten},
   * which forgets the entry the moment it lands; the slot's end forgets it too. ⚑ So what is kept is
   * what a read at that instant would answer, and {@link stateOf} says what `get_agent_status` would.
   */
  private readonly waitAsLastRead = new Map<string, ItsLedger>()

  /**
   * ⚑ **D-036 · the open work a RUNNING conversation gave out, as its state was last derived from
   * it** ({@link oneWorkOutReadPerAnswer}) — {@link waitAsLastRead}'s departure from *per answer*, on
   * the same terms, and kept APART from it because other rows move it: a give, a reply, a take-back
   * or a close in the ledger of the conversation holding the piece ({@link itsGiversWaitMayHaveMoved}),
   * a replacement, a rebuild of that ledger. ⛔ Each forgets this entry the moment it lands, and
   * only this one — so a helper's reply re-reads none of the giver's own ledger, and a row of its own
   * re-reads no helper's. ⚑ The slot's end forgets it too.
   */
  private readonly workOutAsLastRead = new Map<string, readonly PieceRow[]>()

  /**
   * ⚑ **W4.203 · each conversation's newest context reading, as its ledger stood when it was read**
   * ({@link lastContextOf}) — kept against the ledger's next ordinal, so a conversation whose ledger
   * has not moved since is not walked again. ⚑ A rebuilt ledger forgets its entry
   * ({@link rebuildLedger}). ⚠️ One small entry per conversation a read has named.
   */
  private readonly contextAsLastRead = new Map<
    string,
    { readonly through: number; readonly context: LastReported['context'] }
  >()

  /**
   * 🔴 **D-033 · each open piece a conversation holds, as its last read found it drawn**
   * ({@link howItsWorkIsDrawn}) — see {@link sayWhenItsWorkMoved}. ⚑ Taken again as it starts
   * ({@link takeWhatItHolds}), and kept for the app run.
   */
  private readonly heldAsLastRead = new Map<string, ReadonlyMap<string, string>>()

  /**
   * ⚑ **D-019 · whose answer each conversation waits on, as {@link stateOf} last read it**
   * (`askedOf`) — so what moves THAT conversation's name re-asks the ones waiting on it
   * ({@link itsNameMayHaveMoved}, {@link namesMayHaveMoved}). ⛔ **Never an input**: a note of an
   * edge the derivation found.
   */
  private readonly waitsOnTheAnswerOf = new Map<string, string>()

  /**
   * ⚑ **D-036 · whose conversations hold the open work each conversation gave, as {@link stateOf}
   * last read it** (`workIsWith`) — so what moves one's name (its piece, its replacement, the
   * roster), or a rebuild of one's ledger, re-asks the giver ({@link itsNameMayHaveMoved},
   * {@link namesMayHaveMoved}, {@link rebuildLedger}). ⛔ **Never an input**: a note of the edges the
   * derivation found.
   */
  private readonly waitsOnTheWorkOf = new Map<string, readonly string[]>()

  /**
   * ⚑ **F036 · whose questions each conversation owes an answer to, as {@link stateOf} last read
   * it** (`owedTo`) — so a row in one of those askers' ledgers that moves its questions, or what
   * moves an asker's name, re-asks the one that owes ({@link aRowWasWritten},
   * {@link itsNameMayHaveMoved}, {@link namesMayHaveMoved}). ⛔ **Never an input**: a note of the
   * edges the derivation found.
   */
  private readonly owesTheAnswersOf = new Map<string, readonly string[]>()

  /**
   * ⚑ **F036 · the questions a RUNNING conversation owes an answer to, as its last read found them**
   * ({@link oneOwedReadPerAnswer}) — {@link workOutAsLastRead}'s rule: kept while it runs, and
   * forgotten only by a row that moves them ({@link theAnswersItOwesMoved}), so a status, a level or
   * a start reads no asker's ledger. ⛔ F071: incremental, never a scan per flush.
   */
  private readonly owedAsLastRead = new Map<string, readonly OwedQuestion[]>()

  /**
   * ⚑ **F036 · who has routed a question to whom** — each parent, and the conversations whose
   * ledgers hold a routing to it: seeded ONCE, on first need, from the routings' own index
   * ({@link SessionStore.whoRoutedToWhom}), and kept up to date by every routing written since
   * ({@link aRowWasWritten}). ⚑ It only says WHERE to look: what is owed is folded from those
   * askers' own ledgers ({@link oneOwedReadPerAnswer}). ⛔ F071: never a scan per read. `null`
   * until seeded.
   */
  private routedTo: Map<string, Set<string>> | null = null
  /**
   * The listing's version: advanced by every commit a reader can see and by every live fact the
   * listing reads — a state, a slot, what is archived, a provider's limits, the services list — so
   * a composition kept at one version is the answer at that version ({@link theListing}).
   */
  private listingVersion = 0
  private listingKept:
    | {
        readonly at: number
        readonly resumable: ResumableSessionInfo[]
        readonly unresumable: UnresumableSessionInfo[]
        /** Every row was read; a kept listing always was. */
        readonly complete: boolean
      }
    | undefined
  /**
   * The person's queue's version: advanced by every announcement — which a commit holding a row
   * the queue reads makes — and every state move, so an answer kept at one version is the answer at
   * that version ({@link forAPerson}).
   */
  private personsVersion = 0
  /** This run's publisher, said to every window that asks; `n` moves only on a resync. */
  private publicationEpoch: PublicationEpoch = { run: randomUUID(), n: 0 }
  /**
   * The sequence every stamped answer and notice carries. It moves with every version a window
   * reads ({@link moveTheListing}, {@link moveThePersons}), and with nothing else.
   */
  private publicationSeq = 0
  /**
   * The earliest end of a wait on a time an incidents reading depended on. Once the clock passes
   * it, the next ask moves the queue's version and the sequence, so what it composes is newer.
   */
  private nextTimeBoundary = Number.POSITIVE_INFINITY
  /** Stops {@link heardACommit} being called, once this host closes. */
  private stopHearingCommits: () => void = () => undefined

  /**
   * ⚑ **D-019 · the roster as the last roster announcement read it**, first read at launch — what
   * {@link namesMayHaveMoved} compares the next one with, so an announcement that renamed nobody
   * asks nobody again. ⚠️ `null` only when it could not be read: then the next announcement asks
   * every conversation waiting on an answer, ⚑ or on work it gave out (D-036).
   */
  private rosterAsLastAnnounced: readonly AgentIdentity[] | null = null

  /**
   * 🔴 **D-029 · each stopped conversation's wake-up, while it holds jobs** — what its plan lists
   * and asks a start for, and the one timer that starts it in time ({@link armItsWakeUp}). ⚑ Its
   * level is what {@link stateOf} reads for a conversation this app is not running, and what its
   * next life begins from ({@link register}), whoever starts it. ⛔ One per conversation; it belongs
   * to this host and dies with it — what it has already done is kept ({@link scheduleAttemptBook}).
   */
  private readonly wakeUps = new Map<string, WakeUp>()

  /**
   * ⚑ **D-029 · the conversations whose start in flight is a wake-up's**, not a message's — read by
   * {@link startForADelivery}, which replaces for no such start. ⚑ A delivery or a person that
   * joins it takes the mark off.
   */
  private readonly wakingForItsJobs = new Set<string>()

  /**
   * Each conversation's scheduling evidence, built once from its ledger and then handed every row
   * as it is written ({@link aScheduleRowWasKept}) — what its plans are made from. ⛔ At most
   * {@link SCHEDULES_HELD} conversations; one read longest ago goes, and is built again when asked.
   */
  private readonly scheduleEvidence = new Map<string, ScheduleEvidence>()

  /**
   * What this app has already done about each stopped conversation's jobs — the starts it made and
   * the notices it handed over — as kept across a restart
   * ({@link RuntimeHostDeps.scheduleAttempts}).
   */
  private readonly scheduleAttemptBook: ReturnType<typeof createScheduleAttemptsOwner>
  /** How each profile runs its work, as read and settled at the start ({@link takeTheProfileExecution}). */
  private keptProfileExecution: ProfileExecutionRead = {
    readable: true,
    kept: NO_PROFILE_EXECUTION,
  }
  private workerReadings: ReadonlyMap<string, WorkerBindingReading> = new Map()
  private readonly workerTerminals = new Map<string, string | null>()
  private get profileExecution(): ProfileExecutionRead {
    return this.keptProfileExecution
  }
  private set profileExecution(read: ProfileExecutionRead) {
    this.keptProfileExecution = read
    this.refreshWorkerReadings()
  }
  private refreshWorkerReadings(recheck = false): void {
    this.moveTheListing()
    if (recheck) this.workerTerminals.clear()
    const read = this.keptProfileExecution
    if (!read.readable) {
      this.workerTerminals.clear()
      this.workerReadings = new Map()
      return
    }
    // Complete terminal proofs are made at lifecycle updates; listings only read this index.
    const keptBirths = new Set<string>()
    this.workerReadings = indexWorkerReadings(read.kept, new Map(), (birth) => {
      keptBirths.add(birth)
      if (!this.workerTerminals.has(birth)) {
        let terminal: string | null
        try {
          terminal = this.deps.store.workerInItsPlace(birth)
        } catch {
          terminal = null
        }
        this.workerTerminals.set(birth, terminal)
      }
      const terminal = this.workerTerminals.get(birth) ?? null
      // Historical routes can be loaded after the durable terminal proof was first read.
      return terminal !== null && this.workerTerminalAgreesWithRouting(birth, terminal)
        ? terminal
        : null
    })
    for (const birth of this.workerTerminals.keys()) {
      if (!keptBirths.has(birth)) this.workerTerminals.delete(birth)
    }
  }
  private workerFields(conversation: string): { readonly worker?: WorkerBindingReading } {
    const worker = this.workerReadings.get(conversation)
    return worker === undefined || this.profileExecutionConflicts.includes(worker.identity)
      ? {}
      : { worker }
  }
  /** The profiles whose entries could not be settled at the start: their kinds are unknown. */
  private profileExecutionConflicts: readonly string[] = []

  /** The calendar built for the zone last read ({@link itsCalendar}). */
  private calendarRead: {
    readonly zone: LocalZone | null
    readonly calendar: CalendarSource
  } | null = null

  /**
   * 🔴 **The conversations a launch is about to start because the restart stopped their background
   * work** ({@link wakeWhatTheRestartStopped}), or to continue a turn that was cut — at a launch, or
   * once a program that stopped is started again ({@link keepWhatItsProgramCut}). ⚑ While one is
   * here, its givers are told nothing about
   * work it holds ({@link tellIfNobodyHasYet}): its start drives that work, and *"not being worked
   * on"* would be false a moment after it was read. ⚑ It leaves as its start ends, either way, and its
   * givers are asked again.
   */
  private readonly startComingAfterTheRestart = new Set<string>()
  /**
   * 🔴 **F076 — the conversations a refused login has just stopped, whose reopen on the current one
   * is being decided** ({@link reopenOnARenewedSignIn}). ⚑ While one is here, its givers are told
   * nothing about work it holds ({@link tellIfNobodyHasYet}): a reopen that tells it what its turn
   * was for drives that work, and a reopen that cannot is what its givers are told. ⚑ It leaves as
   * the reopen is decided, either way, and its givers are asked again.
   */
  private readonly aReopenIsBeingDecidedFor = new Map<string, number>()

  /** Conversations whose reopen the person's Claude Code renewed the login for, until it launches. */
  private readonly renewedForItsReopen = new Set<string>()
  /** Conversations reopened on a fresh copy of their Codex sign-in, until the reopen is written. */
  private readonly reopenedOnAReplacedCopy = new Set<string>()
  /**
   * ⚑ **F020 — answers on their way to their asker**, keyed by {@link questionKey}: written as the
   * delivery begins and gone once it has decided — held in the asker's mailbox, or sent — so a
   * withdraw in between is told the answer is coming ({@link whereItsAnswerIs}).
   */
  private readonly answersOnTheirWay = new Set<string>()
  private readonly providerLimitFacts = new CurrentProviderLimitFacts()
  private readonly providerLimitLives = new Map<
    string,
    { readonly provider: Provider; readonly life: object }
  >()
  private readonly providerBlockSaid = new Map<string, string>()
  private providerLimitEpoch = 0
  private providerLimitExpiry: ReturnType<typeof setTimeout> | null = null

  /** ⚑ **F074** — the walls as last read for the hold, and when ({@link theResetItWaitsFor}). */
  private wallsForTheHold: {
    readonly at: number
    readonly rows: readonly ProviderLimitSeen[]
  } | null = null
  /** ⚑ **F074** — one timer per provider, set for the reset what is held waits for ({@link goAtTheReset}). */
  private readonly theResets = new Map<
    Provider,
    { readonly at: number; readonly timer: ReturnType<typeof setTimeout> }
  >()
  /**
   * 🔴 **When this app last saw each provider's sign-in change** ({@link aSignInChanged}). ⚑ A limit
   * recorded before it was the sign-in before's, so it holds nothing and is not said
   * (`SessionStore.providerLimitsSeen`). ⚑ W4.172 · kept across a restart (`deps.signInChanges`),
   * and read back at the start of the next run.
   */
  private readonly signInChangedAt = new Map<Provider, number>()
  /**
   * ⚑ **The conversations whose work the launch's sweep left `working` for a job a wake-up would
   * start them for** ({@link whoAWakeUpWillStartForAJob}). ⚑ Should that wake-up be dropped — its
   * conversation can never be reopened — the sweep's row is written after all
   * ({@link stallWhatItsJobWouldHaveDriven}), so no work reads `working` with nothing to drive it.
   */
  private readonly notStalledAtTheLaunch = new Set<string>()
  /**
   * ⚑ The one line those starts wait in — one at a time ({@link RESTART_WAKE_GAP_MS}) — and the
   * starts for scheduled jobs with them ({@link itsTimeCame}).
   */
  private restartWakes: Promise<void> = Promise.resolve()
  private workReconciler: WorkReconciler | undefined
  private initialReconciliation: Promise<void> | undefined
  private reconciliationTimer: ReturnType<typeof setInterval> | undefined
  private windowCheckpointTimer: ReturnType<typeof setTimeout> | undefined
  /** When the last start in that line ended, on a clock that is never set. */
  private lastPacedStart = Number.NEGATIVE_INFINITY
  /**
   * 🔴 **The turns cut while they ran, and what was done about each**
   * ({@link RuntimeHostDeps.turnsTheAppCut}): read as the host starts, written before each step.
   */
  private cutsKept: KeptCuts = NO_CUTS_KEPT
  private cutsAreReadable = true
  /** ⚑ The cuts this launch checked and kept to continue: no other is acted on. */
  private readonly cutsThisLaunchContinues = new Set<string>()
  /** ⚑ Each life's account, once asked: its identity, or `null` when it cannot be told. */
  private readonly itsIdentity = new WeakMap<HostedSession, Promise<string | null>>()
  /** ⚑ …and once answered, for a reader that cannot wait. */
  private readonly identityKnown = new WeakMap<HostedSession, string | null>()
  private readonly limitAccountLives = new Map<string, Map<number, string | null>>()
  /** ⚑ The lives this app started only to continue a cut turn, once their words were held. */
  private readonly cutStartedTheLife = new WeakSet<HostedSession>()
  /** ⚑ Each life's own `launched` row, as it was recorded: what binds its account to its turns. */
  private readonly lifeLaunched = new WeakMap<
    HostedSession,
    { readonly generation: number; readonly launched: number }
  >()
  /** ⚑ The lives a turn has gone in: a continuation is never sent after newer work. */
  private readonly aTurnWentIn = new WeakSet<HostedSession>()
  /**
   * ⚑ **The conversations whose first words wait for their continuation's account check**, so the
   * continuation and what else was held go as one turn. ⛔ A person's own words never wait for it.
   */
  private readonly cutHoldsTheFirstBatch = new Set<string>()
  /** ⚑ The life each continuation was confirmed on: its words are sent in that life only. */
  private readonly continuationLife = new Map<string, HostedSession>()
  /** {@link RuntimeHostDeps.aProgramStartsAgainAfterMs}. */
  private readonly aProgramStartsAgainAfterMs: number
  /** {@link RuntimeHostDeps.limitWakesApartMs}. */
  private readonly limitWakesApartMs: number
  /** ⚑ Each provider's line of limit continuations, and when its last one went. */
  private readonly limitLines = new Map<Provider, Promise<void>>()
  private readonly lastLimitWake = new Map<Provider, number>()
  /** ⚑ The limits' cuts already in their provider's line. */
  private readonly limitWakesPlanned = new Set<string>()
  /** ⚑ The window that watched a conversation when its program stopped: its restart goes onto it. */
  private readonly watchingTheCut = new Map<string, RuntimeEventSink>()
  /** ⚑ The lives whose event stream broke under this app: their fatal is not their program's. */
  private readonly itsStreamBroke = new WeakSet<HostedSession>()
  /**
   * ⚑ The conversations this launch's restart sweep spared for a continuation: one not continued
   * has that work stalled then ({@link stallWhatACutLeft}).
   */
  private readonly sparedAtTheLaunch = new Map<string, string>()
  /** How long a woken life's account is waited for ({@link ACCOUNT_WAIT_MS}). */
  private readonly accountWaitMs: number
  /**
   * ⚑ The words about its jobs held for each stopped conversation's next start, as they are kept
   * once a start sends them ({@link theWordsAboutItsJobsWereSent}) — whoever makes it, and whether
   * or not this app makes one.
   */
  private readonly wordsHeld = new Map<string, readonly ToldNotice[]>()
  /**
   * ⚑ **The windows that have a conversation open while nothing runs it**, by conversation and then
   * by window ({@link look}): a row this app writes into a ledger nothing runs is shown to them as
   * it is written ({@link writeWhileNothingRunsIt}). ⚑ A window leaves it when it stops looking
   * ({@link stopLooking}) and when it goes or reloads ({@link closeSessionsForOwner}); one that has
   * gone is also dropped as it is next passed over.
   */
  private readonly lookingAtItsRecord = new Map<string, Map<string, OneLook>>()
  /**
   * ⚑ For each start this app reserved and has not seen register, what was kept before it
   * ({@link reserveItsStart}).
   */
  private readonly startsReserved = new Map<string, ScheduleStartReservation>()
  /** ⚑ The wake-ups whose time came, waiting their turn in that line ({@link itsTimeCame}). */
  private readonly wakeUpsDue = new Map<string, WakeUp>()
  /** Whether a turn in that line is taken for them ({@link takeATurnInTheLine}). */
  private aWakeUpHoldsATurn = false
  private scheduleStartsClosed = false
  private scheduleReservationCompletions = Promise.resolve()
  /**
   * ⚑ **The conversations this app stopped to reopen on the current sign-in, until a start answers**
   * ({@link reopenForWhatWaits}) — kept here, by id, because the start that follows may be any
   * door's: the one for what it held, or a delivery's that got there first. ⚑ That start's
   * `reopened` row says why ({@link ReopenedEvent.because}), and so does the conversation that
   * takes its place; ⛔ a stop no start follows lets it go ({@link startForWhatItHeld}).
   */
  private readonly reopeningForWhatWaited = new Set<string>()
  /**
   * The conversations this app stopped to reopen for the tools a person approved
   * ({@link reopenWhenItsToolsMoved}), until the start for what they held answers.
   */
  private readonly reopeningForApprovedTools = new Set<string>()
  private readonly mcpServerRequests: McpServerRequests

  /**
   * ⚑ **D-017 · R5 — the conversations {@link startForADelivery} is reopening with no window**, read
   * by {@link reserve} into {@link SessionSlot.aDeliveryStartedItWithNoWindow}.
   */
  private readonly startingForADeliveryWithNoWindow = new Set<string>()

  /** Delivery reopens wait out the previous provider launch. */
  private readonly startingForADelivery = new Set<string>()

  /**
   * ⚑ **W4.175 — the piece {@link giveWork} starts a new conversation from**, read by {@link reserve}
   * into {@link SessionSlot.startedFrom} — up and lowered with the create's synchronous stretch, as
   * the field above is.
   */
  private reservingAStartFrom: string | null = null

  /**
   * ⚑ **D-017 · R1 — the deliveries waiting on a conversation's start, in the order they arrived**:
   * the tail of each conversation's chain ({@link afterWhatArrivedFirst}). Gone once the chain drains.
   */
  private readonly arrivals = new Map<string, Promise<void>>()

  /**
   * ⚑ **Card 584 · replies being handed to the giver that waits on their piece**, counted by giver and
   * piece ({@link whileTheReplyIsOnItsWay}): until one settles, the end of that wait is the reply's
   * to tell, not a reminder's.
   */
  private readonly repliesOnTheirWay = new Map<string, number>()

  /**
   * ⚑ **D-017 · R1 — conversations whose givers were told nothing because a delivery waiting in
   * {@link arrivals} could drive their work** ({@link aDeliveryIsAboutToDriveIt}) — which piece it
   * drives is known only once it lands (D-016 · commit 6): asked again once that chain drains
   * ({@link afterWhatArrivedFirst}), so a delivery that did not land, or drove other work, costs the
   * giver nothing it is owed.
   */
  private readonly askAgainOnceItArrived = new Set<string>()

  /**
   * ⚑ **D-017 — the words each conversation's provider failed with, in its latest life**: the first
   * fatal `error` it delivered, kept past the teardown that follows (the slot goes with it) and
   * dropped when it registers again. ⚑ Read where a person is told their first message did not go
   * because the conversation stopped under it ({@link sendTheFirstMessage}), so they read the
   * failure's own words rather than the door's *unknown session* about the slot it took away.
   */
  private readonly providerFailedWith = new Map<string, string>()

  /**
   * ⚑ **D-017 · R3 — messages a stop took out of a conversation's mailbox, in order**, waiting for
   * its next start ({@link handOnWhatItHeld}); that start puts them back first ({@link reopenSession}).
   */
  private readonly heldAtAStop = new Map<string, QueuedMessage[]>()
  /**
   * Card 613 — a send a stop caught before it reached the provider, waiting for the start it
   * causes: that start holds what waited for it ({@link putBackWhatWaitedForThisStart}) until the
   * caught send is handed over or refused, so the person's order is kept.
   */
  private readonly caughtSendsAwaitingAStart = new Map<string, Set<CaughtSendHold>>()
  // The provider accepted these mailbox entries, but their ledger write exhausted retries.
  private readonly acceptedWithoutReceipt = new Map<string, Set<string>>()

  /** Services to look at, once this stretch has run, for whether they are free for their next piece. */
  private readonly servicesToAdvance = new Set<string>()

  /** Services being started for the brief held for them. */
  private readonly servicesStarting = new Set<string>()

  /**
   * Services a write they needed could not make: a brief held for one, or that brief's ending. For
   * the rest of this run nothing is handed to them, so no failed write is tried again and again.
   */
  private readonly servicesHeldBack = new Set<string>()

  /** The piece each service's cut turn was on, as this launch found it: what a continuation goes on. */
  private readonly piecesTheCutsWereOn = new Map<string, string>()

  /** Services' lives asked to stop, by how many of those stops are still on their way. */
  private readonly stopsOnTheirWay = new Map<HostedSession, number>()

  /** Services whose next piece's pair is being read: nothing is placed for them meanwhile. */
  private readonly servicesReadingAPair = new Set<string>()

  /**
   * The pair read for a service's next piece: used only by the life it was read for, and only while
   * that piece is still next. `failed` says why it could not be read.
   */
  private readonly pairsReadForTheHead = new Map<
    string,
    { piece: string; life: HostedSession } & ({ pair: ModelAndEffort } | { failed: string })
  >()

  /**
   * ⚑ **D-017 · R6 — the questions this app asked that were answered in this run and whose decision
   * row has not landed yet**, keyed by asker and request id, with how they ended. ⛔ A decision for
   * an asker that is still starting waits for its registration ({@link writeIntoItsLedger}), and
   * until it lands the fold still reads the question open — so a second answer would be admitted.
   * Gone once the row is down.
   */
  private readonly answeredInThisRun = new Map<string, 'answered' | 'rejected'>()

  get themes(): RuntimeHostDeps['themes'] {
    return this.deps.themes
  }

  private readonly personsQuestions: PersonsQuestions
  /** Live hosts share the supplied writer's identity, independent of the scoped window view. */
  private readonly ledgerIdentity: object
  private readonly windowReading = openWindowReads({
    windowReader: () => this.deps.windowReader,
    windowWriterStamp: () => this.deps.windowWriterStamp,
    limitsWriterStamp: () => this.deps.limitsWriterStamp,
    checkCommitted: () => this.deps.store.checkCommitted(),
    closed: () => this.launches.closed,
    now: () => this.now(),
    publicationEpoch: () => this.publicationEpoch,
    publicationSeq: () => this.publicationSeq,
    keepWindowFoldCheckpoint: (madeBy, rows, seenAt) =>
      this.windowCheckpoint.keep(madeBy, rows, seenAt),
  })
  /** The window reader's folds, kept as an awaited command; the store is read when used. */
  private readonly windowCheckpoint: WindowCheckpoint = asyncWindowCheckpoint(() => this.deps.store)
  private readonly windowRoutingReads = this.windowReading.routing
  private readonly windowIncidentReads = this.windowReading.incidents
  private readonly windowReads = this.windowReading.cache

  private readonly locationAccess: LocationAccess
  private readonly workReads: WorkReads
  private readonly giveWorkRunner: GiveWork
  private readonly schedulePlanning: SchedulePlanning
  private readonly conversationInspection: ConversationInspection
  private readonly agentNotes: AgentNotes
  private readonly workspaceAnswers: WorkspaceAnswers
  /** The awaited write commands a Move and a reply are recorded through (card 327). */
  private readonly workReplies: WorkReplies
  private readonly keptResources: KeptResources
  /** The awaited command this app's own ledger rows are written through (card 327 W7). */
  private readonly ledgerAppends: LedgerAppends
  private readonly workRecords: WorkRecords = sqliteWorkRecords(() => this.deps.store)
  private readonly movedRequests: MovedRequests

  constructor(private readonly deps: RuntimeHostDeps) {
    this.ledgerIdentity = deps.store
    this.deps = {
      ...deps,
      store: this.windowRoutingReads.store(this.windowIncidentReads.store(deps.store)),
    }
    this.libraryImport = new LibraryImport(this.deps, {
      slots: () => this.slots,
      startupRepairs: () => this.startupRepairs,
      archived: () => this.archived,
      recordedTitle: (recordId) => {
        const identity = this.readConversationIdentity(recordId)
        return identity && !identity.profileFallback ? identity.title : null
      },
      workRunningElsewhere: () => workRunningElsewhere(this),
      runningStateOf: (sessionId) => this.runningStateOf(sessionId),
      theWorldMoved: (what) => this.theWorldMoved(what),
      whileBuilding: (sessionId, run) => this.whileBuilding(sessionId, run),
      howAFailureReads: (error, readsTranscripts) => this.howAFailureReads(error, readsTranscripts),
      settleBeforeUse: (owner) => this.settleBeforeUse(owner),
      status: (sessionId) => this.status(sessionId),
      providerHomeFor: (session) => this.providerHomeFor(session),
      now: () => this.now(),
    })
    this.agentNotes = createSqliteAgentNotes(this.deps.store)
    this.workReplies = sqliteWorkReplies(this.deps.store)
    this.keptResources = sqliteKeptResources(this.deps.store)
    this.ledgerAppends = sqliteLedgerAppends(this.deps.store)
    this.mcpServerRequests = new McpServerRequests(this.deps, {
      slotOf: (sessionId) => this.slots.get(sessionId),
      runningAs: (sessionId) => this.runningAs(sessionId),
      heldBy: (conversation) => this.heldBy(conversation),
      publishOurs: (session, event) => this.publishOurs(session, event),
      theWorldMoved: (what) => this.theWorldMoved(what),
      theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
      showTheWindowsLookingAt: (sessionId, message) =>
        this.showTheWindowsLookingAt(sessionId, message),
      stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
      emitOurs: (session, message) => this.emitOurs(session, message),
      holdUntilItStarts: (sessionId, text, facts, kind, kept) =>
        this.holdUntilItStarts(sessionId, text, facts, kind, kept),
      keptStopped: (sessionId) => this.keptStopped(sessionId),
      runsNow: (sessionId) => this.runsNow(sessionId),
      ensureRunning: (sessionId, window) => this.ensureRunning(sessionId, window),
      reopenForItsTools: (conversation, told) => this.reopenForItsTools(conversation, told),
      now: () => this.now(),
    })
    this.conversationInspection = new ConversationInspection(this.deps, {
      providerHomeFor: (row) => this.providerHomeFor(row),
      liveSessionForHistory: (id) => this.slots.get(id)?.session,
      freshWindowQuery: (query, compose, signal) => this.windowReads.query(query, compose, signal),
      slotOf: (sessionId) => this.slots.get(sessionId),
      assertMayControl: (slot, by) => this.assertMayControl(slot, by),
    })
    this.scheduleAttemptBook = createScheduleAttemptsOwner(deps.scheduleAttempts)
    this.workspaceAnswers = new WorkspaceAnswers({
      checkCommitted: () => this.deps.store.checkCommitted(),
      overtaken: () => this.windowReads.overtaken,
      personsVersion: () => this.personsVersion,
      listingVersion: () => this.listingVersion,
    })
    this.schedulePlanning = new SchedulePlanning(this.deps, {
      itsCalendar: () => this.itsCalendar(),
      itsEvidence: (conversation) => this.itsEvidence(conversation),
      itsAttempts: (conversation) => this.scheduleAttemptBook.of(conversation),
      settleNotices: (conversation, notices, now) =>
        void this.keepItsAttempts(
          conversation,
          this.scheduleAttemptBook.settleNotices(conversation, notices, now),
        ),
      forgetJobs: (conversation, named, now) =>
        void this.keepItsAttempts(
          conversation,
          this.scheduleAttemptBook.forgetJobs(conversation, named, now),
        ),
      hasKeptAttempts: (conversation) =>
        this.scheduleAttemptBook.keptFor(conversation) !== undefined,
      hasSlot: (id) => this.slots.has(id),
      startReservedFor: (id) => this.startsReserved.get(id)?.before,
    })
    this.giveWorkRunner = new GiveWork({
      store: () => this.deps.store,
      resourcesRoot: () => this.deps.resourcesRoot?.(),
      modelCatalogues: () => this.modelCatalogues,
      runningAs: (sessionId) => this.runningAs(sessionId),
      heldBy: (conversation) => this.heldBy(conversation),
      theTurnDrives: (conversation) => {
        const session = this.slots.get(conversation)?.session ?? null
        return session !== null && session.turnOpened ? session.itsTurnDrives : null
      },
      theServiceAtAGive: (profile) => this.theServiceAtAGive(profile),
      theServiceStartAGiveMeets: (input) => this.theServiceStartAGiveMeets(input),
      itsProvider: (profileSlug) => this.itsProvider(profileSlug),
      checkCwd: (path) => this.checkCwd(path),
      addressOf: (conversation) => canonicalAddressOf(this.deps.store, conversation),
      resolveConversationAddress: (address) => resolveConversationAddress(address, this.deps.store),
      isAConversation: (conversation) =>
        this.slots.has(conversation) || this.deps.store.recordedOne(conversation) !== null,
      profileOf: (conversation) =>
        this.profileOf(conversation) ?? this.slots.get(conversation)?.profileId ?? null,
      theProviderOfConversation: (conversation) => this.theProviderOfConversation(conversation),
      thePairItRunsOn: (conversation) => this.thePairItRunsOn(conversation),
      switchedFor: (conversation, choice) => this.switchedFor(conversation, choice),
      switchedBack: (conversation, wrote, was) => this.switchedBack(conversation, wrote, was),
      keptFor: (conversation, spelled) => this.keepFilesForSend(conversation, spelled),
      theBriefTo: (conversation, giving, by, onRecorded, deliver) =>
        this.theBriefTo(conversation, giving, by, onRecorded, deliver),
      queueTheBrief: (to, brief, by, giving, onAStop) =>
        this.queueAs(to, brief, by, [], 'work', { giving }, null, 'as-it-finds-it', onAStop),
      theServiceConversation: (profileId, conversation, provider) => {
        let service: string
        if (conversation !== null) service = conversation
        else if (provider === null) throw new Error(`${profileId} has no provider`)
        else service = this.recordTheServiceConversation(profileId, provider, null, false)
        return this.startupRepairs.has(service)
          ? this.settleBeforeUse(service).then(() => service)
          : service
      },
      acceptAtTheService: (service, giving, pairAsked) =>
        this.acceptAtTheService(service, giving, newQueuedMessageId(), pairAsked),
      whenItsActivePieceStalled: (service) => this.whenItsActivePieceStalled(service),
      queuedAhead: (piece, owner) => this.queuedAhead(piece, owner),
      stallsIn: (conversation, giver, stalledWhenRecorded) =>
        this.stallsIn(conversation, giver, stalledWhenRecorded),
      whatAGrantReaches: (conversation) => this.whatAGrantReaches(conversation),
      whatItRunsOnNow: (conversation, judged, how, from, named) =>
        this.whatItRunsOnNow(conversation, judged, how, from, named),
      startFromAGive: (start, startsOn, giving) => {
        this.reservingAStartFrom = giving.parent
        const starting = this.createSession(
          {
            provider: start.provider,
            ...(start.cwd === null ? {} : { cwd: start.cwd }),
            approvalMode: start.approvalMode,
            profileId: start.profileId,
            ...(startsOn === null ? {} : { model: startsOn.model }),
            ...(startsOn?.effort == null ? {} : { reasoningEffort: startsOn.effort }),
          },
          null,
          null,
          start,
          giving,
        )
        this.reservingAStartFrom = null
        return starting
      },
      firstBriefWasDelivered: (to, piece) => this.aRecordedBriefWasDelivered(to, piece),
      cannotRunAfterGive: (error) => {
        console.warn('give_work: the start did not happen', error)
        return this.sendFailedAfterRecording(error)
      },
    })
    this.workReads = new WorkReads({
      currentStore: () => this.deps.store,
      idsForTurnRead: (id) => this.theIdsItStandsFor(id),
      isPersonsConversation: (id) =>
        this.theParentInItsPlace(id) === null && !this.itIsAService(id),
      waitForTurnRead: (unread, ledger, workOut) =>
        this.oneWaitReadPerAnswer(unread, ledger, workOut),
      queueForTurnRead: (row, bounded) => this.withItsPlaceInTheQueue(row, bounded),
      conversationLine: (id) => this.nameByItsWork(id),
      whatToCallTheConversation: (id) => this.whatToCallTheConversation(id),
      store: this.deps.store,
      oneWaitReadPerAnswer: (unread) => this.oneWaitReadPerAnswer(unread),
      theIdsItStandsFor: (sessionId) => this.theIdsItStandsFor(sessionId),
      withItsPlaceInTheQueue: (row) => this.withItsPlaceInTheQueue(row),
      pieceNamed: (spelled) => this.pieceNamed(spelled),
      ofOneIdentity: (one, other) => this.ofOneIdentity(one, other),
      theExchangeShownWith: (piece) => this.theExchangeShownWith(piece),
      taskRecordExchange: (piece) =>
        this.ownsTheExchangeShownWith(piece)
          ? this.deps.store.lastExchangeForTaskRecord(piece.owner)
          : { exchange: { received: null, answer: null }, revision: '' },
      spawnEdge: (conversation) => this.spawnEdge(conversation),
      runningStateOf: (sessionId) => this.runningStateOf(sessionId),
      markedForAPerson: (edges) => this.markedForAPerson(edges),
      lastReportedOf: (conversations) => this.lastReportedOf(conversations),
    })
    this.locationAccess = new LocationAccess(
      this.deps,
      (sessionId) => this.slots.get(sessionId)?.session,
      (row) => this.providerHomeFor(row),
    )
    this.signInReopens = new ReopenQueue(deps.mainThreadWork)
    if (deps.mainThreadWork !== undefined) {
      this.deliver = this.timedMethod('runtime provider event delivery', this.deliver)
      this.emit = this.timedMethod('runtime conversation event send', this.emit)
      this.publishStateIfChanged = this.timedMethod(
        'runtime liveness build and send',
        this.publishStateIfChanged,
      )
      this.sayWhatMoved = this.timedMethod('runtime state flush', this.sayWhatMoved)
      this.statesThatMoved = this.timedMethod('runtime state building', this.statesThatMoved)
      this.whatWasKept = this.timedMethod('runtime kept-file building', this.whatWasKept)
      this.noteASignInChange = this.timedMethod('runtime sign-in change', this.noteASignInChange)
      this.aReopenIsDecided = this.timedMethod(
        'runtime sign-in reopen completion',
        this.aReopenIsDecided,
      )
      this.reopenForWhatWaits = this.timedMethod(
        'runtime sign-in reopen scheduling',
        this.reopenForWhatWaits,
      )
      this.providersMoved = this.timedMethod(
        'runtime provider change delivery',
        this.providersMoved,
      )
      this.whatWaitedForTheSignInBeforeGoes = this.timedMethod(
        'runtime sign-in held-work release',
        this.whatWaitedForTheSignInBeforeGoes,
      )
      this.recordMemoryNotes = this.timedMethod('runtime memory-note scan', this.recordMemoryNotes)
    }

    this.archived = deps.archived ?? archivedInMemory()
    this.movedRequests = sqliteMovedRequests(this.deps.store, this.archived)
    this.workSearch = new WorkSearch(this.deps, this.launches, this.archived)
    this.personsQuestions = new PersonsQuestions({
      store: this.deps.store,
      shown: (walk, conversationOf) => this.shown(walk, conversationOf),
      oneNamingPerAnswer: () => this.oneNamingPerAnswer(),
      onePieceReadPerAnswer: () => this.onePieceReadPerAnswer(),
      oneWorkReadPerAnswer: (pieces) => this.oneWorkReadPerAnswer(pieces),
      oneQuestionReadPerAnswer: () => this.oneQuestionReadPerAnswer(),
      cardIdentity: (askedBy) => {
        const slot = this.slots.get(askedBy)
        if (slot === undefined || slot.ownerId !== null || slot.session === null) return null
        return { provider: slot.session.provider, profileId: slot.session.profileId }
      },
    })
    this.closeDrainTimeoutMs = deps.closeDrainTimeoutMs ?? DEFAULT_CLOSE_DRAIN_TIMEOUT_MS
    this.interruptWaitMs = deps.interruptWaitMs ?? DEFAULT_INTERRUPT_WAIT_MS
    this.launchTimeouts = providerRecord((provider) => {
      const defaults = providerDefinitions[provider].launch
      return {
        fresh: deps.launchTimeoutMs ?? defaults.freshTimeoutMs,
        resume: deps.resumeTimeouts?.[provider] ?? deps.launchTimeoutMs ?? defaults.resumeTimeoutMs,
      }
    })
    this.reopenLeadsGraceMs = deps.reopenLeadsGraceMs ?? DEFAULT_REOPEN_LEADS_GRACE_MS
    this.recordStartAttempt = deps.recordStartAttempt
    this.monotonicNow = deps.monotonicNow ?? (() => performance.now())
    this.deliveryWaitMs = deps.deliveryWaitMs ?? DEFAULT_DELIVERY_WAIT_MS
    this.commandListWaitMs = deps.commandListWaitMs ?? DEFAULT_COMMAND_LIST_WAIT_MS
    this.afterALimitResetsMs = deps.afterALimitResetsMs ?? AFTER_THE_RESET_MS
    this.lookAtTheLimitAgainMs = deps.lookAtTheLimitAgainMs ?? LOOK_AT_THE_LIMIT_AGAIN_MS
    this.conversationIdle = new ConversationIdle(
      {
        closed: () => this.launches.closed,
        isStillIdle: (conversation) => this.idleEnoughToStop(conversation),
        close: (conversation) => this.close(conversation, THE_APP_ITSELF),
        errorMessage,
      },
      deps.idleStopAfterMs,
    )
    this.startGapMs = deps.startGapMs ?? RESTART_WAKE_GAP_MS
    this.aProgramStartsAgainAfterMs =
      deps.aProgramStartsAgainAfterMs ?? A_PROGRAM_IS_STARTED_AGAIN_AFTER_MS
    this.limitWakesApartMs = deps.limitWakesApartMs ?? LIMIT_WAKES_APART_MS
    this.accountWaitMs = deps.accountWaitMs ?? ACCOUNT_WAIT_MS
    this.now = deps.now ?? Date.now
    this.keptFiles = new KeptFiles(
      this.deps,
      {
        theIdsItStandsFor: (id) => this.theIdsItStandsFor(id),
        pieceNamed: (spelled) => this.pieceNamed(spelled),
        keptFileOf,
        now: () => this.now(),
        isClosed: () => this.launches.closed,
        theWorldMoved: (kind) => this.theWorldMoved(kind),
        handBackTheMainProcess,
      },
      { keepResources: (resources, at) => this.keptResources.keepResources(resources, at) },
    )
    this.modelCatalogues = new ModelCatalogues(
      this.deps.store,
      (provider) => this.profiles(provider),
      (provider, profileId) => this.askProviderForModels(provider, profileId),
      () => this.launches.closed,
      (conversation) => this.theProviderOfConversation(conversation),
      () => this.now(),
      () => this.theWorldMoved('agents'),
      errorMessage,
    )
    deps.limitsReader?.observeReads({
      before: () => ({
        epoch: this.providerLimitEpoch,
        stamp: deps.limitsWriterStamp?.() ?? null,
      }),
      completed: (input, result, token) => this.acceptWorkerProviderLimits(input, result, token),
      scopeChanged: (change) => {
        if (change.why === 'unavailable') return
        this.providerLimitFacts.retireHistory()
        this.publishProviderLimitFactsSoon()
      },
    })
    // ⚑ **F096 — the readings a run before this one kept** ({@link RuntimeHostDeps.usageKept}).
    this.takeTheKeptUsage()
    // …and what it had already done about each stopped conversation's scheduled jobs.
    this.takeTheKeptAttempts()
    // …and how each profile runs its work.
    this.takeTheProfileExecution()
    // …and the turns cut while they ran, with what was done about each.
    this.takeTheKeptCuts()
    this.takeTheKnownAccount()
    // 🔴 **W4.172 · the sign-in changes a run before this one saw** — every life of this run starts
    // on the current sign-in, so none could report them again ({@link aSignInChanged}). ⛔ A moment
    // still ahead of this clock is set aside, said, and dropped from the file: it would set aside
    // every limit reached until then, the new sign-in's own among them.
    try {
      const now = this.now()
      let setAside = false
      for (const [provider, at] of deps.signInChanges?.read() ?? []) {
        if (at > now) {
          console.warn(
            `runtime host set aside the ${provider} sign-in change kept for ${new Date(at).toISOString()}, which is still ahead of this clock`,
          )
          setAside = true
          continue
        }
        this.signInChangedAt.set(provider, at)
      }
      if (setAside) {
        try {
          deps.signInChanges?.write(this.signInChangedAt)
        } catch (error) {
          console.warn(`runtime host could not keep the sign-in changes: ${errorMessage(error)}`)
        }
      }
    } catch (error) {
      console.warn(`runtime host could not read the sign-in changes kept: ${errorMessage(error)}`)
    }
    // 🔴 **FOUR windows were resolved here and there are NONE left** (398 §6, narrowed by 400).
    //
    // ⛔ **The guard every one of them passed through was `positiveWindow`**, for one reason: a
    // zero or negative window is not a shorter deadline, it is a deadline that has always passed
    // — a guard widened for a test's convenience, failing OPEN while reading as though it were
    // tightened.
    //
    //  1. ⚠️ **the silence window a working child was measured against** — `398` resolved it here
    //     and HO-018 §2.2 withdrew the criterion it served; nothing durable is written against
    //     `liveness.windowMs` any more, so it is the header's number again.
    //  2. ⛔ **`askBoundMs`** — `437`'s wait on an answer, gone with `608`'s hold (HO-084 §4).
    //  3. ⛔ **`escalationWindowMs`** — `612`, HO-088 §3.1: a parent that will not answer passes
    //     the question up, which is an ACT rather than a deadline.
    //  4. ⛔ **`proposalBoundMs`** — `616`, HO-093 §2: a proposal ends when it is decided or
    //     withdrawn, never on a clock.
    //
    // ⚑ **Four withdrawals, one shape** — a clock deciding that somebody failed to answer — and
    // the PO has now ruled against it for a child, for a parent, for a person and for a model.
    // ⚠️ **`a-number-can-survive-the-death-of-its-derivation` is the defect this project keeps by
    // name**, and the reason each removal took its number with it rather than leaving it at a
    // floor nobody reads.
    // ⛔ **Before the repair, because the repair is about to ask who else is alive** (198). Joining
    // first also means the ordering is a line rather than a rule: there is no window in which this
    // host exists, holds work, and is invisible to a host constructed beside it.
    //
    // ⚠️ **And the host never leaves.** The leave `joinLiveHosts` hands back is deliberately dropped
    // — see `live-hosts.ts` for the measurement that removed the call that used to be in
    // `closeAll()`: it could not be shown to do anything, and where it COULD have done something it
    // would have done the wrong thing.
    joinLiveHosts(this)
    // ⛔ **"Nobody is running this" is not "I am not the one running this"** (198, from 194 H1 and
    // 191 H6). Both repairs below rest on *at construction nothing is running* — an assumption
    // about the PROCESS, which `session-store.ts` has recorded as an assumption since 074 and which
    // a second host in one process makes false. This is that sentence's guard, and it holds
    // whatever the single-instance lock is doing: the lock removes the second APP, not the second
    // host. See `live-hosts.ts` for why the answer is read off living objects and not off a durable
    // claim that can outlive its owner.
    const elsewhere = workRunningElsewhere(this)
    // ⚑ **The moment this launch began**, before any repair writes a row: what a restart stopped is
    // timed by the ledger as it stood then ({@link wakeWhatTheRestartStopped}).
    const launchedAt = this.now()
    if (elsewhere.size > 0) {
      console.info(
        `runtime host: ${elsewhere.size} session(s) are being run by another live host in this ` +
          `process and are left exactly as they are`,
      )
    }
    // Read crash evidence before any repair closes its turn.
    const leftRunning = this.whatACrashLeftRunning(elsewhere)
    let orphans = 0
    let stranded = 0
    const quitClosed = this.deps.store.whatTheQuitClosed()
    const stillOpen = new Set([...elsewhere, ...quitClosed])
    const listening = this.deps.statesMoved !== undefined
    let quitBackground: readonly string[] | null = null
    if (listening) {
      try {
        // A life a crash ended is read as one the newest quit closed (card 790).
        const notBefore = launchedAt - RESTART_STOPPED_WITHIN_MS
        quitBackground = [
          ...this.deps.store.whatTheNewestQuitClosed(notBefore),
          ...this.deps.store.whatTheCrashLeftOpen(notBefore, elsewhere),
        ]
      } catch (error) {
        console.warn(
          `runtime host could not read what the restart stopped in the background: ${errorMessage(error)}`,
        )
      }
    }
    const messagesSkipped = rowsUnreadOnce()
    const askedSkipped = rowsUnreadOnce()
    const undrivenSkipped = rowsUnreadOnce()
    let waiting = 0
    let asked = 0
    let undriven = 0
    const levels: Array<ScheduleLevelsAtTheLaunch[number]> = []
    const diedInTheBackground = new Set<string>()
    const stoppedBackground: Array<
      ReturnType<SessionStore['backgroundTheRestartStopped']>[number]
    > = []
    const continuing = new Set<string>()
    const runningNow = (): Set<string> => new Set([...elsewhere, ...workRunningElsewhere(this)])
    const openNow = (): Set<string> => new Set([...stillOpen, ...runningNow()])
    const repairTime = (): number => (deps.deferStartupUntilFirstList ? launchedAt : this.now())
    const woken = new Set<string>()
    const readSchedulesAndCuts = (): void => {
      const scheduled = listening ? this.theScheduleLevelsAtTheLaunch() : null
      if (scheduled !== null) levels.push(...scheduled)
      for (const one of this.whoAWakeUpWillStartForAJob(runningNow(), scheduled)) {
        woken.add(one)
        this.notStalledAtTheLaunch.add(one)
      }
      if (listening) {
        for (const one of this.theCutsToContinue(leftRunning, launchedAt)) continuing.add(one)
      }
    }
    const repairWork = (owners?: ReadonlySet<string>): void => {
      undriven += this.deps.store.settleRestartedWork(
        repairTime(),
        runningNow(),
        undrivenSkipped,
        woken,
        diedInTheBackground,
        continuing,
        owners,
      )
    }
    const captureBackground = (owners?: ReadonlySet<string>): void => {
      if (listening && quitBackground !== null) {
        try {
          stoppedBackground.push(
            ...this.deps.store.backgroundTheRestartStopped(
              [...diedInTheBackground],
              launchedAt,
              launchedAt - RESTART_STOPPED_WITHIN_MS,
              owners,
              quitBackground,
            ),
          )
        } catch (error) {
          console.warn(
            `runtime host could not read what the restart stopped in the background: ${errorMessage(error)}`,
          )
        }
      }
    }
    const repair = (): void => {
      orphans += this.deps.store.clearOrphanBuilds(runningNow())
      stranded += this.deps.store.settleOrphanRuns(repairTime(), runningNow())
      waiting += this.deps.store.settleStrandedMessages(repairTime(), openNow(), messagesSkipped)
      asked += this.deps.store.settleStrandedRequests(repairTime(), openNow(), askedSkipped)
      readSchedulesAndCuts()
      repairWork()
      captureBackground()
    }
    const sayRepairs = (): void => {
      if (orphans > 0)
        console.info(
          `derived generations: cleared ${orphans} rebuild marker(s) left by a previous run`,
        )
      if (stranded > 0) console.info(`sessions: settled ${stranded} left mid-run by a previous run`)
      sayTheSweep(
        waiting,
        messagesSkipped,
        `messages: settled ${waiting} left waiting to be sent by a previous run`,
      )
      sayTheSweep(
        asked,
        askedSkipped,
        `questions: settled ${asked} left waiting for an answer by a previous run`,
      )
      sayTheSweep(
        undriven,
        undrivenSkipped,
        `pieces: ${undriven} conversation(s) held work a previous run did not finish`,
      )
    }
    if (deps.deferStartupUntilFirstList) {
      const owners = new Set([
        ...this.deps.store.startupRepairOwners(),
        ...Object.keys(this.cutsKept.cuts),
      ])
      for (const owner of owners) this.startupRepairs.add(owner)
      this.startupSteps = (function* (host: RuntimeHost): Generator<() => void> {
        let selected: readonly string[] = []
        for (const phase of ['builds', 'runs'] as const) {
          yield () => {
            selected = host.deps.store.startupRepairOwners(phase).filter((one) => owners.has(one))
          }
          for (const owner of selected) {
            yield () => {
              const one = new Set([owner])
              if (phase === 'builds')
                orphans += host.deps.store.clearOrphanBuilds(runningNow(), one)
              else stranded += host.deps.store.settleOrphanRuns(repairTime(), runningNow(), one)
            }
          }
        }
        const open = openNow()
        const messages = host.deps.store.settleStrandedMessagesInSteps(
          repairTime(),
          open,
          messagesSkipped,
          owners,
        )
        let message = messages.next()
        while (!message.done) {
          const apply = message.value
          yield () => {
            open.clear()
            for (const owner of openNow()) open.add(owner)
            apply()
          }
          message = messages.next()
        }
        waiting += message.value
        yield () => {
          selected = host.deps.store
            .startupRepairOwners('requests')
            .filter((one) => owners.has(one))
        }
        for (const owner of selected) {
          yield () => {
            asked += host.deps.store.settleStrandedRequests(
              repairTime(),
              openNow(),
              askedSkipped,
              new Set([owner]),
            )
          }
        }
        yield readSchedulesAndCuts
        yield () => {
          selected = host.deps.store.startupRepairOwners('work').filter((one) => owners.has(one))
        }
        for (const owner of new Set([...selected, ...owners])) {
          yield () => {
            const one = new Set([owner])
            repairWork(one)
            captureBackground(one)
            host.startupRepairs.delete(owner)
          }
        }
        yield () => {
          const order = new Map(
            [...new Set([...(quitBackground ?? []), ...diedInTheBackground])].map(
              (owner, index) => [owner, index],
            ),
          )
          stoppedBackground.sort((a, b) => order.get(a.conversation)! - order.get(b.conversation)!)
        }
      })(this)
    } else {
      repair()
      sayRepairs()
    }
    this.upSince = this.now()
    // ⚑ **D-017 · R10 — which conversations were replaced**, so a message to one goes on to the one
    // that took its place. ⚠️ One bad row never stops the app (R8): an unreadable one is skipped.
    try {
      for (const one of this.deps.store.replacements()) this.replacedBy.set(one.replaced, one.by)
      this.refreshWorkerReadings()
    } catch (error) {
      console.warn(
        `runtime host could not read which conversations were replaced: ${errorMessage(error)}`,
      )
    }
    // ⚑ **D-019 · the names every state from here on is derived with**, so the first roster
    // announcement asks again only the conversations it renamed someone for
    // ({@link namesMayHaveMoved}). ⛔ Nobody listening, nothing read.
    if (listening) {
      try {
        this.rosterAsLastAnnounced = this.deps.store.agentIdentities()
      } catch (error) {
        console.warn(`runtime host could not read who its agents are: ${errorMessage(error)}`)
      }
    }
    const activateAfterRepairs = (): void => {
      const foreign = new Set([...elsewhere, ...workRunningElsewhere(this)])
      const running = new Set([...foreign, ...this.slots.keys()])
      if (listening) {
        this.armTheWakeUpsTheLedgerHolds(running, levels)
        this.wakeWhatTheRestartStopped(stoppedBackground, foreign)
        this.continueTheCutTurns(
          deps.deferStartupUntilFirstList
            ? new Set([...continuing].filter((one) => this.aCutToContinue(one)))
            : continuing,
          foreign,
        )
      }
      this.wakeForBriefsTheQuitLeft(quitClosed, running)
      try {
        for (const one of this.deps.store.servicesBorn()) {
          if (running.has(one.conversation)) continue
          this.aServiceMayTakeItsNext(one.conversation)
          this.startForWhatWaits(one.conversation)
        }
      } catch (error) {
        console.warn(
          `runtime host could not read which conversations serve: ${errorMessage(error)}`,
        )
      }
    }
    this.workReconciler = new WorkReconciler({
      holders: () => this.deps.store.reconciliationOwners(true),
      providerFailures: (holders) => this.reconcileProviderFailureNotices(holders),
      ...(deps.windowReader === undefined
        ? {}
        : {
            prepareHolders: () => this.prepareReconciliationOwners(),
            preparePieces: (holders: ReadonlySet<string>) =>
              this.prepareReconciliationPieces(holders),
          }),
      pieces: (holders) => this.reconciliationPiecesForHolders(holders),
      receiptsFor: (pieces) => this.reconciliationReceiptsFor(pieces),
      receipts: (piece) => {
        const work = this.deps.store.workById(piece)
        return work === null ? [] : this.deps.store.reconciliationReceipts(work.owner, piece)
      },
      keep: (owner, event) => this.keepReconciliation(owner, event),
      progress: (receipt) =>
        this.deps.store.reconciliationDelivery(receipt.target!, receipt.messageId!),
      deliver: (piece, receipt) => this.deliverReconciliation(piece, receipt),
      id: () => randomUUID(),
      now: () => this.now(),
    })
    const reconcileAfterRepairs = (): void => {
      void (deps.afterFirstWindowLoad ?? Promise.resolve()).then(() => {
        if (this.launches.closed) return
        this.reconciliationTimer = setInterval(() => this.reconcileWork(), WORK_RECONCILIATION_MS)
        this.reconciliationTimer.unref?.()
        this.keepTheWindowCheckpointNowAndThen()
        this.initialReconciliation = new Promise<void>((resolve) => setImmediate(resolve))
          .then(() => {
            this.reconcileWork()
            return this.workReconciler?.currentPass()
          })
          .then(() => undefined)
          .catch((error) =>
            console.warn(
              `runtime host could not finish initial reconciliation: ${errorMessage(error)}`,
            ),
          )
          .finally(() => {
            this.initialReconciliation = undefined
          })
      })
    }
    if (deps.deferStartupUntilFirstList) {
      this.finishStartup = () => {
        sayRepairs()
        activateAfterRepairs()
        reconcileAfterRepairs()
      }
    } else {
      activateAfterRepairs()
      reconcileAfterRepairs()
    }
    this.stopHearingCommits = this.deps.store.onCommitted((change) => this.heardACommit(change))
  }

  /**
   * The first full list has been served, so the deferred startup can begin. It waits for the
   * answer, not for a paint: a hidden page never paints, and the work below must not wait for
   * someone to look at the window.
   */
  private beginTheDeferredStartup(): void {
    if (this.startupBegun || this.launches.closed) return
    this.startupBegun = true
    void this.finishTheDeferredStartup()
  }

  private async finishTheDeferredStartup(): Promise<void> {
    try {
      while (this.startupSteps !== undefined && !this.launches.closed) {
        await this.advanceStartup()
      }
      if (this.launches.closed) return
      const finish = this.finishStartup
      this.finishStartup = undefined
      finish?.()
    } catch (error) {
      console.error(`startup repairs did not finish: ${errorMessage(error)}`)
    }
  }

  /** One pending step is retained if it throws; no transaction crosses the yield. */
  private advanceStartup(): Promise<void> {
    if (this.startupAdvance !== undefined) return this.startupAdvance
    const advance = new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          for (let count = 0; count < 25 && !this.launches.closed; count += 1) {
            if (this.startupStep === undefined) {
              let next: IteratorResult<() => void> | undefined
              try {
                next = this.startupSteps?.next()
              } catch (error) {
                this.startupStep = () => {
                  throw error
                }
                throw error
              }
              if (next === undefined || next.done) {
                this.startupSteps = undefined
                break
              }
              this.startupStep = next.value
            }
            this.repairingStartup = true
            try {
              this.startupStep()
              this.startupStep = undefined
            } finally {
              this.repairingStartup = false
            }
          }
          resolve()
        } catch (error) {
          reject(error)
        }
      })
    })
    this.startupAdvance = advance
    const clear = (): void => {
      if (this.startupAdvance === advance) this.startupAdvance = undefined
    }
    void advance.then(clear, clear)
    return advance
  }

  /** Foreground use advances the canonical prefix through this owner's repair. */
  private async settleBeforeUse(owner: string): Promise<void> {
    if (!this.startupRepairs.has(owner)) return
    while (this.startupRepairs.has(owner) && !this.launches.closed) {
      await this.advanceStartup()
    }
    if (this.launches.closed) {
      throw new SessionUnavailable(
        'shutting-down',
        `BroCrew shut down before ${owner} was repaired`,
      )
    }
  }

  /**
   * 🔴 **The stopped conversations a wake-up will start for a job still ahead** — what
   * {@link armTheWakeUpsTheLedgerHolds} will arm, asked before the restart sweep so the work those
   * jobs drive is not called stalled ({@link SessionStore.settleRestartedWork}). ⚑ A conversation
   * whose start has a notice to hand over is not here: a job of its passed or went while it was
   * stopped, so its work stalls, and the words say what it waited on. ⛔ None when nothing is
   * listening, as no wake-up is armed then. ⛔ **It never throws** — a launch follows.
   */
  private whoAWakeUpWillStartForAJob(
    elsewhere: ReadonlySet<string>,
    levels: ScheduleLevelsAtTheLaunch | null,
  ): ReadonlySet<string> {
    const woken = new Set<string>()
    if (levels === null) return woken
    try {
      const now = this.now()
      for (const { conversation, level } of levels) {
        if (elsewhere.has(conversation)) continue
        // ⚑ {@link armItsWakeUp}'s own rule: no wake-up for one this app cannot start.
        if (this.aStoppedConversation(conversation) === null) continue
        const planned = this.planItsWake(conversation, now, level)
        if (planned === null) continue
        if (planned.startAt !== null && planned.plan.notices.length === 0) {
          woken.add(conversation)
        }
      }
    } catch (error) {
      console.warn(`runtime host could not read which jobs it will wake: ${errorMessage(error)}`)
    }
    return woken
  }

  /**
   * 🔴 **Start each conversation whose background work the restart stopped, and tell it what
   * stopped** — the way {@link armTheWakeUpsTheLedgerHolds} starts one whose job came due across it.
   *
   * ⚑ **Who**: each conversation the newest quit closed while its provider listed background work
   * running, and each a crash killed holding work that waited on some (`died`, from the sweep) —
   * {@link SessionStore.backgroundTheRestartStopped}. ⚑ **What it is told**, held for that start
   * ({@link holdUntilItStarts}): {@link backgroundTheRestartStoppedText}. Its turn drives the work it
   * holds, so its givers are not involved ({@link startComingAfterTheRestart}).
   *
   * ⚑ **A busy restart is paced**: one start at a time, each {@link RESTART_WAKE_GAP_MS} after the
   * last one ended — five of them reach their providers over about half a minute, never at once.
   *
   * ⛔ Not one another host runs, nor one that cannot be started. ⛔ **It never throws** — the launch
   * calls it.
   */
  private wakeWhatTheRestartStopped(
    found: ReturnType<SessionStore['backgroundTheRestartStopped']>,
    elsewhere: ReadonlySet<string>,
  ): void {
    const now = this.now()
    for (const { conversation, stopped, endedAt } of found) {
      try {
        if (
          elsewhere.has(conversation) ||
          (!this.runsOrStartsHere(conversation) && this.startable(conversation) === null)
        )
          continue
        if (this.archived.has(conversation)) continue
        // ⚑ **Told once, however many launches find it**: words an earlier launch held, whose
        // start never came, go — these take their place.
        this.letGoOfItsMissedJobs(
          conversation,
          NEWER_WORDS_ABOUT_WHAT_THE_RESTART_STOPPED,
          'background-work-a-restart-stopped',
        )
        if (
          this.aCutToContinue(conversation) &&
          this.cutsKept.cuts[conversation]?.kind !== 'limit'
        ) {
          this.cutHoldsTheFirstBatch.add(conversation)
        }
        this.holdUntilItStarts(
          conversation,
          backgroundTheRestartStoppedText(stopped, endedAt, now),
          { appNotice: 'background-work-a-restart-stopped' },
        )
        this.startComingAfterTheRestart.add(conversation)
        this.restartWakes = this.restartWakes.then(() => this.wakeForStoppedWork(conversation))
      } catch (error) {
        this.releaseTheFirstBatch(conversation)
        console.warn(
          `runtime host could not plan ${conversation}'s start after the restart: ${errorMessage(error)}`,
        )
      }
    }
  }

  /**
   * ⚑ **The launch's own restart row, written late** — for work the sweep left `working` because a
   * wake-up would start its owner for a job, when that wake-up is dropped
   * ({@link notStalledAtTheLaunch}). ⚑ Its givers are asked, and the words say what it waited on.
   * ⛔ Only once, and only for a conversation the launch left so. ⛔ **It never throws.**
   */
  private stallWhatItsJobWouldHaveDriven(conversation: string): void {
    if (!this.notStalledAtTheLaunch.delete(conversation)) return
    try {
      const held = this.deps.store
        .piecesOwnedBy(conversation)
        .filter((piece) => piece.state === 'working' && piece.inTheBackground !== undefined)
        .map((piece) => piece.piece)
      // ⚠️ Written by the store, which is the one writer of that row: the conversation is not
      // running — its start just failed — so no ordinal of a live ledger can collide.
      if (held.length === 0 || this.slots.has(conversation)) return
      this.deps.store.restartedWorkLate(conversation, held, this.now())
      this.tellWhoeverGaveTheWork(conversation)
    } catch (error) {
      console.warn(
        `runtime host could not say what ${conversation}'s dropped wake-up leaves undriven: ${errorMessage(error)}`,
      )
    }
  }

  /** ⚑ One start from {@link wakeWhatTheRestartStopped}'s line. ⛔ It never rejects. */
  private async wakeForStoppedWork(conversation: string): Promise<void> {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.startGapMs)
      timer.unref?.()
    })
    // Deleted while it waited its turn: its plan went with it, and nobody is left to tell.
    if (!this.startComingAfterTheRestart.has(conversation)) return
    // ⚑ A limit's cut waits for its reset, whatever starts the conversation meanwhile; words that
    // start a turn before it end it, as newer work.
    const itsCut = this.aCutToContinue(conversation) ? this.cutsKept.cuts[conversation] : undefined
    try {
      if (this.launches.closed) return
      // Archived, or being set aside, while it waited its turn: it stays stopped, and a turn of it
      // the restart cut is not continued.
      const aCutGoesNow = itsCut !== undefined && itsCut.kind !== 'limit'
      if (this.keptStopped(conversation)) {
        if (aCutGoesNow) this.notContinued(conversation, 'kept-stopped')
        return
      }
      console.info(
        `runtime host: starting ${conversation} — the restart stopped its background work`,
      )
      // ⚑ **A turn of it the restart cut is continued on this same start** ({@link
      // continueOnItsLife}).
      const andItsCut = aCutGoesNow && this.theCutsStartBegins(conversation)
      const owned = !this.runsOrStartsHere(conversation)
      await this.ensureRunning(conversation, null)
      if (andItsCut && itsCut !== undefined) {
        await this.continueOnItsLife(conversation, owned, itsCut.noticeId)
      }
    } catch (error) {
      // ⚑ A cut turn it was to continue is not continued.
      this.releaseTheFirstBatch(conversation)
      const record = this.cutsKept.cuts[conversation]
      if (record?.state === 'starting' && record.noticeId === itsCut?.noticeId) {
        this.notContinued(
          conversation,
          this.keptStopped(conversation) ? 'kept-stopped' : 'start-failed',
        )
      }
      // Refused because it is archived, or being archived or deleted: no failure. An archived
      // conversation keeps the words it held for its next start.
      if (this.keptStopped(conversation)) return
      console.warn(
        `runtime host could not start ${conversation} after the restart stopped its background work: ${errorMessage(error)}`,
      )
      // ⚑ The words it held go with the start that failed: a conversation started later, or one in
      // its place, must not read about work it never ran.
      this.letGoOfItsMissedJobs(
        conversation,
        ITS_START_AFTER_THE_RESTART_FAILED,
        'background-work-a-restart-stopped',
      )
    } finally {
      this.releaseTheFirstBatch(conversation)
      // ⚑ Its givers are told nothing if its turn is driving their work, and the truth — what
      // stopped, and the restart — if it could not be started.
      this.aPacedStartEnded(conversation, itsCut?.noticeId)
    }
  }

  // ─────────────── the turns cut by this app's quit, a crash, a program stopping or a usage limit ───

  /** What was kept of the turns this app cut, taken as the host starts. ⛔ It never throws. */
  private takeTheKeptCuts(): void {
    const kept = this.deps.turnsTheAppCut
    if (kept === undefined) return
    try {
      this.cutsKept = withoutOldCuts(kept.read(), this.now())
      this.cutsAreReadable = true
    } catch (error) {
      this.cutsAreReadable = false
      console.warn(`runtime host could not read the turns it cut: ${errorMessage(error)}`)
    }
  }

  /**
   * ⚑ Keep `next` as what is known of the turns this app cut — before the step it names is taken.
   * Answers whether it was written: a step whose record could not be written is not taken.
   * ⛔ It never throws.
   */
  private keepTheCuts(next: KeptCuts): boolean {
    const kept = this.deps.turnsTheAppCut
    if (kept === undefined) return false
    try {
      kept.write(next)
      this.cutsKept = next
      return true
    } catch (error) {
      console.warn(`runtime host could not keep the turns it cut: ${errorMessage(error)}`)
      return false
    }
  }

  /** ⚑ A cut's record, moved on to `state` and kept. Answers whether it was written. */
  private moveTheCut(conversation: string, state: CutState): boolean {
    const record = this.cutsKept.cuts[conversation]
    if (record === undefined) return false
    return this.keepTheCuts({
      ...this.cutsKept,
      cuts: { ...this.cutsKept.cuts, [conversation]: { ...record, state, at: this.now() } },
    })
  }

  /** ⚑ Whether this launch is to continue a cut turn of the conversation, and has not yet. */
  private aCutToContinue(conversation: string): boolean {
    return (
      this.cutsThisLaunchContinues.has(conversation) &&
      this.cutsKept.cuts[conversation]?.state === 'pending'
    )
  }

  /** What a crash left running ({@link SessionStore.whatACrashLeftRunning}). ⛔ It never throws. */
  private whatACrashLeftRunning(elsewhere: ReadonlySet<string>): readonly LeftRunning[] {
    if (this.deps.turnsTheAppCut === undefined) return []
    try {
      return this.deps.store.whatACrashLeftRunning(elsewhere)
    } catch (error) {
      console.warn(`runtime host could not read what a crash left running: ${errorMessage(error)}`)
      return []
    }
  }

  /**
   * 🔴 **What the quit is about to cut, kept before it cuts it** — each conversation it closes whose
   * turn is running and waits on nobody: that turn's row, the account its life runs on, and the
   * quit's moment. Kept with the open list before any teardown wait. A quit cut short still
   * preserves these conversations. It never throws: nothing stops a quit.
   */
  private keepTheTurnsTheQuitCuts(closing: readonly HostedSession[]): void {
    if (this.deps.turnsTheAppCut === undefined) return
    try {
      const now = this.now()
      const cuts: Record<string, CutRecord> = { ...this.cutsKept.cuts }
      let found = false
      for (const session of closing) {
        if (session.handle.status() !== 'working' || session.stopStillAsked !== null) continue
        const turn = this.deps.store.theOpenTurn(session.id)
        if (turn === null || turn.blocked) continue
        const asItStands = this.deps.store.howATurnEnded(session.id, turn.id)
        cuts[session.id] = {
          turn: turn.id,
          generation: turn.generation,
          kind: 'quit',
          cutAt: now,
          inARow: continuationsInARow(cuts[session.id], asItStands?.aContinuation === true),
          provider: session.provider,
          profile: session.profileId,
          expected: this.identityKnown.get(session) ?? null,
          noticeId: newNoticeId(),
          aPersonStartedIt: session.aPersonsWordsOpenedIt,
          state: 'pending',
          at: now,
        }
        found = true
      }
      if (found) this.keepTheCuts({ ...this.cutsKept, cuts })
    } catch (error) {
      console.warn(`runtime host could not keep the turns its quit cuts: ${errorMessage(error)}`)
    }
  }

  /**
   * 🔴 **The cut turns this launch continues** — asked before the restart sweep, so the work their
   * continued turns drive is not called stalled ({@link SessionStore.settleRestartedWork}).
   *
   * ⚑ **An earlier run's steps are never taken again**: a start kept as begun is not made again, and
   * words kept as held are read in the ledger — sent, or never held, or neither, which is never
   * sent again either.
   *
   * ⚑ **Who**: a turn the newest quit kept as cut, one a crash left open and not waiting on a
   * person (read before the repair: {@link whatACrashLeftRunning}), and one an earlier run kept as
   * cut by its program stopping or a usage limit, whose continuation had not begun. Each is read
   * again here: its own row must still say what cut it ({@link theTurnWasCut}), with no stop asked
   * in it, and it must not be the third cut after {@link AUTOMATIC_CONTINUATIONS_IN_A_ROW}
   * continuations in a row; it must be at most
   * {@link A_CUT_TURN_IS_CONTINUED_WITHIN_MS} old — a limit's counted from its reset — with the
   * account its life ran on known.
   * ⚑ A crash's moment is the conversation's last recorded activity: a crash leaves none of its own.
   *
   * ⛔ **Nothing is continued when what is decided cannot be kept.** ⛔ **It never throws.**
   */
  private theCutsToContinue(
    leftRunning: readonly LeftRunning[],
    launchedAt: number,
    owners?: ReadonlySet<string>,
  ): Set<string> {
    const continuing = new Set<string>()
    if (this.deps.turnsTheAppCut === undefined) return continuing
    try {
      const now = this.now()
      const cuts: Record<string, CutRecord> = { ...this.cutsKept.cuts }
      const piecesOn = new Map<string, string>()
      const end = (conversation: string, why: NotContinuedBecause): void => {
        const record = cuts[conversation]
        if (record !== undefined) cuts[conversation] = { ...record, state: { ended: why }, at: now }
      }
      for (const [conversation, record] of Object.entries(cuts)) {
        if (owners !== undefined && !owners.has(conversation)) continue
        if (record.state === 'starting') end(conversation, 'start-uncertain')
        else if (record.state === 'queued') {
          const became = this.deps.store.whatBecameOfAMessage(conversation, record.noticeId)
          if (became === 'sent') cuts[conversation] = { ...record, state: 'sent', at: now }
          else end(conversation, became === 'absent' ? 'never-queued' : 'handover-uncertain')
        }
      }
      for (const left of leftRunning) {
        if (owners !== undefined && !owners.has(left.sessionId)) continue
        if (left.turn === null) continue
        const blocked = left.turn.blocked || left.status === 'waiting_permission'
        // A quit that kept this turn and then died before closing it: it stands, unless the turn
        // has since come to wait on a person.
        if (cuts[left.sessionId]?.turn === left.turn.id) {
          if (blocked) end(left.sessionId, 'blocked')
          continue
        }
        const recorded = this.deps.store.find(left.sessionId)
        if (recorded === null) continue
        const life = this.cutsKept.lives[left.sessionId]
        const asItStands = this.deps.store.howATurnEnded(left.sessionId, left.turn.id)
        cuts[left.sessionId] = {
          turn: left.turn.id,
          generation: left.turn.generation,
          kind: 'crash',
          cutAt: left.lastAt ?? left.turn.openedAt,
          inARow: continuationsInARow(cuts[left.sessionId], asItStands?.aContinuation === true),
          provider: recorded.provider,
          profile: recorded.profileId ?? DEFAULT_PROFILE_ID,
          // ⚑ Only the account of the life the ledger shows opened this turn.
          expected:
            life !== undefined &&
            this.deps.store.aLifeOpenedTheTurn(left.sessionId, left.turn.id, life)
              ? life.identity
              : null,
          noticeId: newNoticeId(),
          aPersonStartedIt: false,
          state: blocked ? { ended: 'blocked' } : 'pending',
          at: now,
        }
      }
      for (const [conversation, record] of Object.entries(cuts)) {
        if (owners !== undefined && !owners.has(conversation)) continue
        if (record.state !== 'pending') continue
        // ⚑ A limit's is as old as its reset, which may still be ahead.
        const since = record.kind === 'limit' ? (record.resetsAt ?? record.cutAt) : record.cutAt
        if (launchedAt - since > A_CUT_TURN_IS_CONTINUED_WITHIN_MS) {
          end(conversation, 'too-old')
          continue
        }
        const turn = this.deps.store.howATurnEnded(conversation, record.turn)
        if (turn === null || !theTurnWasCut(record.kind, turn, record.generation)) {
          end(conversation, 'not-cut')
          continue
        }
        // A turn has gone in since: a continuation of the cut one would come after newer work.
        if (this.deps.store.theNewestTurn(conversation) !== record.turn) {
          end(conversation, 'overtaken')
          continue
        }
        if ((record.inARow ?? 0) >= AUTOMATIC_CONTINUATIONS_IN_A_ROW) {
          end(conversation, 'continued-twice')
          continue
        }
        if (record.expected === null) {
          end(conversation, 'account-not-known')
          continue
        }
        // ⚑ A service goes on only with the piece it was on, which this launch keeps: with none, or
        // with one that can't be told, or a cut turn whose words named other work, beside it or
        // not, it has nothing of its own to go on with. ⚑ Words that can't be read leave no piece
        // to be told: the queue's fold reads every turn's row from a service's first give on.
        const service = this.theServicesPieceToGoOnWith(conversation, turn.piecesItNamed)
        if (service === false) {
          end(conversation, 'a-service')
          continue
        }
        if (service !== null) piecesOn.set(conversation, service)
        cuts[conversation] = { ...record, aPersonStartedIt: turn.aPersonStartedIt }
        continuing.add(conversation)
      }
      if (!this.keepTheCuts({ ...this.cutsKept, cuts })) return new Set()
      for (const conversation of continuing) {
        this.cutsThisLaunchContinues.add(conversation)
        const spared = cuts[conversation]?.noticeId
        if (spared !== undefined) this.sparedAtTheLaunch.set(conversation, spared)
      }
      for (const [conversation, piece] of piecesOn)
        this.piecesTheCutsWereOn.set(conversation, piece)
    } catch (error) {
      console.warn(`runtime host could not read the turns it cut: ${errorMessage(error)}`)
      return new Set()
    }
    return continuing
  }

  /**
   * 🔴 **Each cut turn this launch continues, in the one line the restart's starts wait in** —
   * {@link AT_ONCE_START_GAPS} gaps after the start before it (about 20 s), a person's own
   * conversations first, then the newest cut. ⚑ One whose background work the restart also stopped
   * is started once, by that wake, and continued on that life ({@link wakeForStoppedWork}). ⚑ A
   * limit's waits for its reset instead, in its provider's line ({@link wakeTheLimitsCuts}).
   * ⚑ While it waits, its givers are told nothing ({@link startComingAfterTheRestart}).
   * ⛔ **It never throws** — the launch calls it.
   */
  private continueTheCutTurns(
    continuing: ReadonlySet<string>,
    elsewhere: ReadonlySet<string>,
  ): void {
    const order = [...continuing]
      .flatMap((conversation) => {
        const record = this.cutsKept.cuts[conversation]
        return record === undefined ? [] : [{ conversation, record }]
      })
      .sort(
        (a, b) =>
          Number(b.record.aPersonStartedIt) - Number(a.record.aPersonStartedIt) ||
          b.record.cutAt - a.record.cutAt,
      )
    const limits = new Set<Provider>()
    for (const { conversation, record } of order) {
      try {
        if (elsewhere.has(conversation)) this.notContinued(conversation, 'elsewhere')
        else if (!this.runsOrStartsHere(conversation) && this.startable(conversation) === null) {
          this.notContinued(conversation, 'not-startable')
        } else if (this.archived.has(conversation) || this.keptStopped(conversation)) {
          this.notContinued(conversation, 'kept-stopped')
        } else if (record.kind === 'limit') {
          // ⚑ A limit's waits for its reset, in its provider's own line.
          limits.add(record.provider)
        } else if (!this.startComingAfterTheRestart.has(conversation)) {
          this.startComingAfterTheRestart.add(conversation)
          const { noticeId } = record
          this.restartWakes = this.restartWakes.then(() =>
            this.wakeInRestartOrder(conversation, noticeId),
          )
        }
      } catch (error) {
        console.warn(
          `runtime host could not plan the continuation of ${conversation}'s cut turn: ${errorMessage(error)}`,
        )
      }
    }
    for (const provider of limits) this.wakeTheLimitsCuts(provider)
  }

  private wakeForBriefsTheQuitLeft(
    quitClosed: readonly string[],
    running: ReadonlySet<string>,
  ): void {
    for (const conversation of quitClosed) {
      if (running.has(conversation) || this.startComingAfterTheRestart.has(conversation)) continue
      try {
        if (!this.hasABriefToWakeFor(conversation)) continue
        this.startComingAfterTheRestart.add(conversation)
        this.restartWakes = this.restartWakes.then(() => this.wakeInRestartOrder(conversation))
      } catch (error) {
        console.warn(
          `runtime host could not read what the quit left for ${conversation}: ${errorMessage(error)}`,
        )
      }
    }
  }

  private hasABriefToWakeFor(conversation: string): boolean {
    if (this.keptStopped(conversation) || this.aCutToContinue(conversation)) return false
    const waiting = this.deps.store
      .messagesWaitingIn(conversation)
      .filter((row) => row.kind === 'work' && row.piece !== undefined && isRunnableHeldMessage(row))
    if (waiting.length === 0 || this.startable(conversation) === null) return false
    const service = this.theServiceOf(conversation)
    if (service === 'unknown') return false
    const piece = service === null ? null : this.thePieceItIsOn(conversation)
    if (service !== null && (piece === null || this.deps.profileExecution?.owned !== true))
      return false
    // An opening brief still held here has no confirmed handoff. Its existing recovery path
    // tells the giver and leaves the original record for a deliberate retry.
    const openingBrief = this.originalBriefForItsStart(conversation)?.messageId
    return waiting.some(
      (row) =>
        row.messageId !== openingBrief &&
        (piece === null || row.piece === piece.piece) &&
        this.whyItNoLongerGoes(conversation, this.rebuiltFromItsRow(row)) === null,
    )
  }

  /** One start for a cut or a brief in the restart line, paced with the other automatic starts. */
  private async wakeInRestartOrder(conversation: string, noticeId?: string): Promise<void> {
    const wait = this.lastPacedStart + AT_ONCE_START_GAPS * this.startGapMs - performance.now()
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait)
        timer.unref?.()
      })
    }
    // Deleted while it waited its turn: its plan went with it.
    if (!this.startComingAfterTheRestart.has(conversation)) return
    try {
      if (noticeId !== undefined) {
        if (this.cutsKept.cuts[conversation]?.noticeId === noticeId) {
          await this.startForTheCut(conversation, noticeId)
        }
      } else if (
        !this.launches.closed &&
        !workRunningElsewhere(this).has(conversation) &&
        this.deps.store.whatTheQuitClosed().includes(conversation) &&
        this.hasABriefToWakeFor(conversation)
      ) {
        await this.ensureRunning(conversation, null)
      }
    } catch (error) {
      console.warn(
        `runtime host could not start ${conversation} for its held brief: ${errorMessage(error)}`,
      )
    } finally {
      this.aPacedStartEnded(conversation, noticeId)
    }
  }

  /**
   * 🔴 **A cut turn's start**: this app's own when nothing runs the conversation — kept as begun
   * first, so no later launch makes it again, with its first words held for the account check — or
   * the life a person, a delivery or a job started first. ⛔ It never rejects.
   */
  private async startForTheCut(conversation: string, noticeId: string): Promise<void> {
    const watching = this.watchingTheCut.get(conversation)
    this.watchingTheCut.delete(conversation)
    if (!this.aCutToContinue(conversation)) return
    if (this.cutsKept.cuts[conversation]?.noticeId !== noticeId) return
    try {
      if (this.launches.closed) return
      if (this.keptStopped(conversation)) {
        this.notContinued(conversation, 'kept-stopped')
        return
      }
      const record = this.cutsKept.cuts[conversation]
      if (record !== undefined && !this.theCutStillStands(conversation, record)) {
        this.notContinued(conversation, 'not-cut')
        return
      }
      // A turn went in while it waited its turn: nothing to start it for.
      if (this.deps.store.theNewestTurn(conversation) !== this.cutsKept.cuts[conversation]?.turn) {
        this.notContinued(conversation, 'overtaken')
        return
      }
      let owned = false
      // ⚑ A life still on its way out is not one that runs it: this start waits it out
      // ({@link ensureRunning}). A start someone else began is ridden.
      const slot = this.slots.get(conversation)
      if (!this.runsOrStartsHere(conversation)) {
        if (!this.theCutsStartBegins(conversation)) return
        owned = true
        console.info(`runtime host: starting ${conversation} — its turn was cut`)
        // ⚑ Onto the window that watched it when its program stopped, while that window is still
        // there.
        await this.ensureRunning(conversation, watching?.alive === true ? watching : null)
      } else {
        await this.startsInFlight.get(conversation)?.catch(() => undefined)
        if (slot !== undefined && slot.session === null && !onItsWayOut(slot)) await slot.arrived
      }
      await this.continueOnItsLife(conversation, owned, noticeId)
    } catch (error) {
      this.releaseTheFirstBatch(conversation)
      if (this.cutsKept.cuts[conversation]?.noticeId !== noticeId) return
      if (this.keptStopped(conversation)) this.notContinued(conversation, 'kept-stopped')
      else {
        console.warn(
          `runtime host could not start ${conversation} to continue its cut turn: ${errorMessage(error)}`,
        )
        this.notContinued(conversation, 'start-failed')
      }
    }
  }

  private readonly cutTurnContinuations = new CutTurnContinuations(() => this.deps, {
    aTurnWentIn: () => this.aTurnWentIn,
    arrivals: () => this.arrivals,
    continuationLife: () => this.continuationLife,
    cutHoldsTheFirstBatch: () => this.cutHoldsTheFirstBatch,
    cutStartedTheLife: () => this.cutStartedTheLife,
    cutsThisLaunchContinues: () => this.cutsThisLaunchContinues,
    identityKnown: () => this.identityKnown,
    launches: () => this.launches,
    notStalledAtTheLaunch: () => this.notStalledAtTheLaunch,
    piecesTheCutsWereOn: () => this.piecesTheCutsWereOn,
    slots: () => this.slots,
    sparedAtTheLaunch: () => this.sparedAtTheLaunch,
    watchingTheCut: () => this.watchingTheCut,
    cutsKept: () => this.cutsKept,
    signInChangedAt: () => this.signInChangedAt,
    close: (sessionId, by) => this.close(sessionId, by),
    flushQueued: (session) => this.flushQueued(session),
    goAtTheReset: (provider, until) => this.goAtTheReset(provider, until),
    holdUntilItStarts: (sessionId, text, facts, kind, kept, id, left) =>
      this.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left),
    identityOf: (session) => this.identityOf(session),
    keepTheCuts: (next) => this.keepTheCuts(next),
    keptStopped: (sessionId) => this.keptStopped(sessionId),
    limitAccountSnapshot: () => this.limitAccountSnapshot(),
    moveTheCut: (conversation, state) => this.moveTheCut(conversation, state),
    now: () => this.now(),
    publishOurs: (session, event) => this.publishOurs(session, event),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    somethingIsOnItsWayTo: (session) => this.somethingIsOnItsWayTo(session),
    stillOnThePieceItWasCutOn: (conversation) => this.stillOnThePieceItWasCutOn(conversation),
    takeQueued: (session, queued) => this.takeQueued(session, queued),
    tellWhoeverGaveTheWork: (holder) => this.tellWhoeverGaveTheWork(holder),
    thePieceItIsOn: (service) => this.thePieceItIsOn(service),
    theResetItWaitsFor: (provider, account) => this.theResetItWaitsFor(provider, account),
    theServiceOf: (conversation, rootlessReading) =>
      this.theServiceOf(conversation, rootlessReading),
  })

  private continueOnItsLife(conversation: string, owned: boolean, noticeId: string): Promise<void> {
    return this.cutTurnContinuations.continueOnItsLife(conversation, owned, noticeId)
  }

  private releaseTheFirstBatch(conversation: string): void {
    return this.cutTurnContinuations.releaseTheFirstBatch(conversation)
  }

  private notContinued(conversation: string, why: NotContinuedBecause): void {
    return this.cutTurnContinuations.notContinued(conversation, why)
  }

  private aProgramsWakeComes(conversation: string, noticeId: string | undefined): boolean {
    return this.cutTurnContinuations.aProgramsWakeComes(conversation, noticeId)
  }

  /** ⚑ Kept as starting first, so no later launch makes it again; its first words wait. */
  private theCutsStartBegins(conversation: string): boolean {
    if (!this.moveTheCut(conversation, 'starting')) {
      this.notContinued(conversation, 'start-failed')
      return false
    }
    this.cutHoldsTheFirstBatch.add(conversation)
    return true
  }

  /** ⚑ A start in the restart line ended; a program's newer cut asks its givers at its own wake. */
  private aPacedStartEnded(conversation: string, noticeId: string | undefined): void {
    this.lastPacedStart = performance.now()
    if (this.aProgramsWakeComes(conversation, noticeId)) return
    this.startComingAfterTheRestart.delete(conversation)
    this.askItsGiversAgain(conversation)
  }

  /** ⚑ Its givers are asked again, after a wake's start. ⛔ It never throws. */
  private askItsGiversAgain(conversation: string): void {
    try {
      this.tellWhoeverGaveTheWork(conversation)
    } catch (error) {
      console.warn(
        `runtime host could not ask who gave ${conversation} its work: ${errorMessage(error)}`,
      )
    }
  }

  private stallWhatACutLeft(conversation: string): void {
    return this.cutTurnContinuations.stallWhatACutLeft(conversation)
  }

  private theContinuationWasSent(session: HostedSession, noticeId: string): void {
    return this.cutTurnContinuations.theContinuationWasSent(session, noticeId)
  }

  private aLimitMayStillHold(
    provider: Provider,
    account: string | null = null,
    captured?: LedgerWalk<ProviderLimitSeen>,
  ): boolean {
    return this.cutTurnContinuations.aLimitMayStillHold(provider, account, captured)
  }

  private theCutHasAged(record: CutRecord): boolean {
    return this.cutTurnContinuations.theCutHasAged(record)
  }

  private letGoOfAContinuationNotForThisLife(session: HostedSession): void {
    return this.cutTurnContinuations.letGoOfAContinuationNotForThisLife(session)
  }

  private aContinuationLetGo(
    conversation: string,
    noticeId: string,
    why: NotContinuedBecause,
  ): void {
    return this.cutTurnContinuations.aContinuationLetGo(conversation, noticeId, why)
  }

  private theOpenTurnOf(session: HostedSession): OpenTurn | null {
    return this.cutTurnContinuations.theOpenTurnOf(session)
  }

  private theServicesPieceToGoOnWith(
    conversation: string,
    piecesItNamed: readonly string[],
  ): string | false | null {
    return this.cutTurnContinuations.theServicesPieceToGoOnWith(conversation, piecesItNamed)
  }

  /**
   * 🔴 **The provider's program stopped while a turn of this conversation ran** — its process exited
   * or its stream broke, so the conversation is ending `errored`. Asked at the fatal error, before
   * the turn's own ending is written, so its givers are told nothing while the start comes
   * ({@link startComingAfterTheRestart}). The cut is kept first; after
   * {@link A_PROGRAM_IS_STARTED_AGAIN_AFTER_MS} it is started once, in the restart line, and
   * continued on that life ({@link wakeForACutTurn}). ⛔ Not a turn a stop was asked of, one waiting
   * on a card, one a close or the quit ends, an archived conversation's, or the third cut after
   * {@link AUTOMATIC_CONTINUATIONS_IN_A_ROW} continuations in a row. ⛔ It never throws.
   */
  private keepWhatItsProgramCut(session: HostedSession): void {
    if (this.deps.turnsTheAppCut === undefined || this.launches.closed) return
    const conversation = session.id
    try {
      const slot = this.slots.get(conversation)
      if (slot === undefined || slot.session !== session || onItsWayOut(slot)) return
      if (session.stopStillAsked !== null || session.diedOnAStaleSignIn === true) return
      if (this.keptStopped(conversation)) return
      const turn = this.theOpenTurnOf(session)
      if (turn === null) return
      const asItStands = this.deps.store.howATurnEnded(conversation, turn.id)
      if (asItStands === null || asItStands.stopAsked) return
      const service = this.theServicesPieceToGoOnWith(conversation, asItStands.piecesItNamed)
      const expected = this.identityKnown.get(session) ?? null
      const inARow = continuationsInARow(this.cutsKept.cuts[conversation], asItStands.aContinuation)
      const why: NotContinuedBecause | null = turn.blocked
        ? 'blocked'
        : inARow >= AUTOMATIC_CONTINUATIONS_IN_A_ROW
          ? 'continued-twice'
          : service === false
            ? 'a-service'
            : expected === null
              ? 'account-not-known'
              : null
      const now = this.now()
      const record: CutRecord = {
        turn: turn.id,
        generation: turn.generation,
        kind: 'program',
        cutAt: now,
        inARow,
        provider: session.provider,
        profile: session.profileId,
        expected,
        noticeId: newNoticeId(),
        aPersonStartedIt: asItStands.aPersonStartedIt,
        state: why === null ? 'pending' : { ended: why },
        at: now,
      }
      if (
        !this.keepTheCuts({
          ...this.cutsKept,
          cuts: { ...this.cutsKept.cuts, [conversation]: record },
        })
      ) {
        return
      }
      if (why !== null) {
        console.info(`runtime host: ${conversation}'s cut turn is not continued (${why})`)
        return
      }
      this.cutsThisLaunchContinues.add(conversation)
      if (typeof service === 'string') this.piecesTheCutsWereOn.set(conversation, service)
      this.startComingAfterTheRestart.add(conversation)
      // ⚑ Where its restart is delivered: onto the window that watched it stop, or no window.
      const watching = session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
      if (watching === null) this.watchingTheCut.delete(conversation)
      else this.watchingTheCut.set(conversation, watching)
      const timer = setTimeout(() => {
        this.restartWakes = this.restartWakes.then(() =>
          this.wakeInRestartOrder(conversation, record.noticeId),
        )
      }, this.aProgramStartsAgainAfterMs)
      timer.unref?.()
    } catch (error) {
      console.warn(
        `runtime host could not keep ${conversation}'s turn its program cut: ${errorMessage(error)}`,
      )
    }
  }

  private keepWhatALimitCut(session: HostedSession, turn: OpenTurn, limit: TurnLimit): void {
    return this.cutTurnContinuations.keepWhatALimitCut(session, turn, limit)
  }

  private aPersonEndedItsWait(conversation: string): void {
    return this.cutTurnContinuations.aPersonEndedItsWait(conversation)
  }

  private theLimitsCutsOf(provider: Provider): readonly string[] {
    return this.cutTurnContinuations.theLimitsCutsOf(provider)
  }

  /**
   * 🔴 **At a usage limit's reset, the turns it cut are continued**: each once the reset its own
   * turn named has passed and no limit of that provider still stands, in the provider's own line,
   * {@link limitWakesApartMs} apart ({@link wakeForALimitsCut}). ⚑ A limit that still stands — the
   * reset moved on, or another window holds — re-arms the reset timer for the soonest reset, and a cut
   * whose wait would pass {@link A_LIMIT_IS_WAITED_FOR_AT_MOST_MS} from its cut is not continued.
   * ⛔ It never throws.
   */
  private wakeTheLimitsCuts(provider: Provider): void {
    try {
      if (this.launches.closed) return
      const waiting = this.theLimitsCutsOf(provider)
      if (waiting.length === 0) return
      const now = this.now()
      let walk: LedgerWalk<ProviderLimitSeen> | undefined
      try {
        const epoch = this.providerLimitEpoch
        walk = this.deps.store.providerLimitsSeen(
          now,
          this.signInChangedAt,
          this.limitAccountSnapshot(),
        )
        this.wallsForTheHold = { at: now, rows: walk.rows }
        this.prepareProviderLimitFacts(walk, now, epoch)
      } catch (error) {
        this.wallsForTheHold = null
        this.invalidateProviderLimitFacts()
        console.warn(`runtime host could not read the providers' limits: ${errorMessage(error)}`)
      }
      let soonest: number | null = null
      const due: string[] = []
      for (const conversation of waiting) {
        const record = this.cutsKept.cuts[conversation]
        if (record === undefined) continue
        const mayStillHold =
          walk === undefined || this.aLimitMayStillHold(provider, record.expected, walk)
        // ⚑ Not before the reset its own turn named, nor while a limit of its provider stands — which
        // may be another sign-in's, so it only delays — and never past a day from its cut.
        const reset = this.theResetALimitsCutWaitsFor(provider, record, walk !== undefined)
        if (now - record.cutAt > A_LIMIT_IS_WAITED_FOR_AT_MOST_MS) {
          this.notContinued(conversation, 'reset-too-far')
        } else if (reset > now || mayStillHold) {
          const at = reset > now ? reset : now + this.lookAtTheLimitAgainMs
          soonest = soonest === null ? at : Math.min(soonest, at)
        } else due.push(conversation)
      }
      if (soonest !== null) this.goAtTheReset(provider, soonest)
      for (const conversation of due) {
        if (this.limitWakesPlanned.has(conversation)) continue
        const noticeId = this.cutsKept.cuts[conversation]?.noticeId
        if (noticeId === undefined) continue
        this.limitWakesPlanned.add(conversation)
        const line = this.limitLines.get(provider) ?? Promise.resolve()
        this.limitLines.set(
          provider,
          line.then(() => this.wakeForALimitsCut(provider, conversation, noticeId)),
        )
      }
    } catch (error) {
      console.warn(
        `runtime host could not continue the turns ${provider}'s usage limit cut: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * 🔴 **747 · the moment a limit's cut is continued at, from the walls: the later of its own turn's
   * reset and the latest reset of a limit that still stands** ({@link theResetItWaitsFor}). ⚑ The wake
   * acts at this, and a person's recovery line names it, so the two cannot differ. `0`: neither
   * names one.
   */
  private theResetALimitsCutWaitsFor(
    provider: Provider,
    record: CutRecord,
    readTheWalls = true,
  ): number {
    const standing = readTheWalls ? this.theResetItWaitsFor(provider, record.expected) : null
    return Math.max(record.resetsAt ?? 0, standing ?? 0)
  }

  /**
   * ⚑ One limit's continuation, from {@link wakeTheLimitsCuts}' line, only for the cut it was planned
   * for. ⛔ It never rejects.
   */
  private async wakeForALimitsCut(
    provider: Provider,
    conversation: string,
    noticeId: string,
  ): Promise<void> {
    const last = this.lastLimitWake.get(provider)
    const wait = last === undefined ? 0 : last + this.limitWakesApartMs - performance.now()
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait)
        timer.unref?.()
      })
    }
    this.limitWakesPlanned.delete(conversation)
    const record = this.cutsKept.cuts[conversation]
    if (record?.kind !== 'limit' || record.noticeId !== noticeId) {
      // A newer cut of it is planned on its own.
      if (record?.kind === 'limit') this.wakeTheLimitsCuts(provider)
      return
    }
    if (!this.aCutToContinue(conversation) || this.launches.closed) return
    try {
      // ⚑ Its wait in the line may have taken it past the longest it is waited for.
      if (this.theCutHasAged(record)) {
        this.notContinued(conversation, 'reset-too-far')
        return
      }
      // A limit that stands again waits again, for its own reset.
      if (
        this.aLimitMayStillHold(provider, record.expected) ||
        (record.resetsAt ?? 0) > this.now()
      ) {
        this.wakeTheLimitsCuts(provider)
        return
      }
      await this.startForTheCut(conversation, noticeId)
      // ⚑ The next waits only after one whose words were held or sent.
      const after = this.cutsKept.cuts[conversation]
      if (after?.noticeId === noticeId && (after.state === 'queued' || after.state === 'sent')) {
        this.lastLimitWake.set(provider, performance.now())
      }
    } catch (error) {
      console.warn(
        `runtime host could not continue ${conversation}'s turn its usage limit cut: ${errorMessage(error)}`,
      )
    } finally {
      this.askItsGiversAgain(conversation)
    }
  }

  /**
   * ⚑ **Whether what cut this turn still reads as its record says**, asked before a program's or a
   * limit's cut is started: a program's turn ended in this app's word, or unseen, and a limit's
   * named a limit; neither was asked to stop, nor refused a login or a bill.
   */
  private theCutStillStands(conversation: string, record: CutRecord): boolean {
    if (record.kind !== 'program' && record.kind !== 'limit') return true
    const turn = this.deps.store.howATurnEnded(conversation, record.turn)
    return turn !== null && theTurnWasCut(record.kind, turn, record.generation)
  }

  /** The account a life runs on ({@link learnItsIdentity}), asked once a life. */
  private identityOf(session: HostedSession): Promise<string | null> {
    let asked = this.itsIdentity.get(session)
    if (asked === undefined) {
      asked = this.learnItsIdentity(session)
      this.itsIdentity.set(session, asked)
    }
    return asked
  }

  /**
   * The confirmed account a life runs on: an existing account record or a native account ID.
   * Kept for the next launch if a crash cuts this life; null when not known within accountWaitMs.
   */
  private async learnItsIdentity(session: HostedSession): Promise<string | null> {
    let identity: string | null
    try {
      const policy = providerAuthPolicies[session.provider].identity
      const until = policy.waitsForAccount ? performance.now() + this.accountWaitMs : 0
      let fact = policy.launch(session.handle)
      while (fact === undefined && performance.now() < until) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, ACCOUNT_LOOK_EVERY_MS)
          timer.unref?.()
        })
        fact = policy.launch(session.handle)
      }
      identity = this.identityFromFacts(session.provider, fact)
    } catch (error) {
      console.warn(`runtime host could not tell ${session.id}'s account: ${errorMessage(error)}`)
      identity = null
    }
    this.identityKnown.set(session, identity)
    this.recordLimitAccount(session)
    if (identity !== null) this.keepItsLife(session, identity)
    return identity
  }

  /** Identity encodings already kept on disk remain the host's responsibility. */
  private identityFromFacts(provider: Provider, fact: IdentityFact | undefined): string | null {
    if (fact == null) return null
    if (fact.kind === 'account') {
      const known = this.accountRecordFor(fact.account)
      return known === null ? null : limitIdentity(provider, 'account', known.id)
    }
    return limitIdentity(provider, 'sign-in', fact.tag)
  }

  private accountRecordFor(said: { email: string; organization?: string }): KnownAccount | null {
    return this.usageReadings.accountRecordFor(said)
  }

  /** ⚑ What was kept of deleted conversations' cuts and lives, let go. ⛔ It never throws. */
  private forgetTheirCuts(gone: ReadonlySet<string>): void {
    for (const id of gone) this.limitAccountLives.delete(id)
    const left = <T>(rows: Readonly<Record<string, T>>): Record<string, T> =>
      Object.fromEntries(Object.entries(rows).filter(([id]) => !gone.has(id)))
    const cuts = left(this.cutsKept.cuts)
    const lives = left(this.cutsKept.lives)
    if (
      Object.keys(cuts).length === Object.keys(this.cutsKept.cuts).length &&
      Object.keys(lives).length === Object.keys(this.cutsKept.lives).length
    ) {
      return
    }
    const next = { ...this.cutsKept, cuts, lives }
    if (!this.keepTheCuts(next)) this.cutsKept = next
  }

  /**
   * ⚑ **A life's own `launched` row, noted once, as it is recorded** — the first such row of the life,
   * and never one written after it. Its account, if already known, is kept with it now.
   * ⛔ It never throws: a life whose row cannot be placed keeps no account.
   */
  private noteItsLaunchedRow(session: HostedSession, ordinal: number): void {
    if (this.deps.turnsTheAppCut === undefined || this.lifeLaunched.has(session)) return
    try {
      const generation = this.deps.store.theActiveGeneration(session.id)
      this.lifeLaunched.set(session, { generation, launched: ordinal })
    } catch (error) {
      console.warn(`runtime host could not place ${session.id}'s launch: ${errorMessage(error)}`)
      return
    }
    const identity = this.identityKnown.get(session)
    if (identity !== undefined && identity !== null) this.keepItsLife(session, identity)
  }

  /** ⚑ The account a conversation's latest life runs on, kept once known. ⛔ It never throws. */
  private keepItsLife(session: HostedSession, identity: string): void {
    // ⚑ Only the conversation's current life: an earlier one's late answer is not this one's.
    const slot = this.slots.get(session.id)
    if (slot === undefined || slot.session !== session || onItsWayOut(slot)) return
    // ⚑ A life whose own `launched` row is not known keeps no account: no crash can be bound to it.
    const begins = this.lifeLaunched.get(session)
    if (begins === undefined) return
    const was = this.cutsKept.lives[session.id]
    if (
      was?.generation === begins.generation &&
      was.launched === begins.launched &&
      was.identity === identity
    ) {
      return
    }
    this.keepTheCuts({
      ...this.cutsKept,
      lives: {
        ...this.cutsKept.lives,
        [session.id]: { since: session.lifeSince, identity, ...begins },
      },
    })
  }

  /**
   * Every session id this host is running or rebuilding right now — the directory's one question.
   * See {@link LiveHost.workInFlight}.
   *
   * {@link slots} keys rather than {@link sessionIds}: that getter deliberately filters to sessions
   * with a handle to drive, and a RESERVED session whose provider has not arrived is exactly the
   * one a second host's repair must not walk over.
   *
   * 🔴 **And the retained LAUNCH tail, which is the half no slot can name** (265 §3, from 259 lens B
   * finding 3). A stop that timed out deletes the slot and hands the launch its own termination
   * promise, so from that moment this host advertised no work for a session whose provider it could
   * not confirm had died. `reserve` asks two questions about a resume — *"is another host running
   * it"*, answered from here, and *"has our own registry let it go"*, answered from
   * {@link LaunchRegistry.refuse} — and only the second could see that state, while only the first
   * crosses hosts. So host B passed both and started a second provider onto one native transcript.
   *
   * ⚠️ **The consequence reaches the startup repair too, and in the right direction.**
   * `clearOrphanBuilds` and `settleOrphanRuns` exclude what another host holds; a session whose
   * process is still being waited for is exactly a row a new host must not settle as orphaned.
   */
  workInFlight(): Iterable<string> {
    // ⚠️ **Deduplicated, because the three sources overlap by design.** A live session holds a slot
    // AND a launch, so the raw concatenation names it twice — harmless for the one caller that
    // builds a `Set` out of it, and a trap for the next one that does not.
    return [
      ...new Set([...this.slots.keys(), ...this.building.keys(), ...this.launches.subjects()]),
    ]
  }

  /**
   * The ledger this host writes to — see {@link LiveHost.ledger}. Identity only, which is what the
   * `object` return type says: nothing outside this class may read the store through here.
   */
  get ledger(): object {
    return this.ledgerIdentity
  }

  /**
   * Run a derive with this session counted as building for its whole duration — the `building`
   * marker's live half.
   *
   * Wrapped around the CALL and not around the marker, deliberately: the marker is written inside
   * `deriveLedger` and cleared by promotion or by a stop, and a second host's repair can
   * land in either of the gaps around those writes. What has to be true is that this host says it
   * is building from before the marker exists until after it is gone.
   */
  private async whileBuilding<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
    this.building.set(sessionId, (this.building.get(sessionId) ?? 0) + 1)
    try {
      return await run()
    } finally {
      const left = (this.building.get(sessionId) ?? 1) - 1
      if (left > 0) this.building.set(sessionId, left)
      else this.building.delete(sessionId)
    }
  }

  /**
   * The ids of every REGISTERED session, in creation order.
   *
   * ⚠️ Registered, not reserved: a session whose provider is still starting is owned by the host
   * (062) but has no handle to drive, so it is deliberately not offered here. Shutdown walks
   * {@link slots} instead, which is the point of the distinction — every caller of this one wants
   * a session it can talk to.
   */
  get sessionIds(): string[] {
    return [...this.slots.values()].filter((slot) => slot.session !== null).map((slot) => slot.id)
  }

  private readonly launching = new Launching(() => this.deps, {
    homeLaunches: () => this.homeLaunches,
    launches: () => this.launches,
    slots: () => this.slots,
    owedAsLastRead: () => this.owedAsLastRead,
    waitAsLastRead: () => this.waitAsLastRead,
    workOutAsLastRead: () => this.workOutAsLastRead,
    startingForADeliveryWithNoWindow: () => this.startingForADeliveryWithNoWindow,
    workRunningElsewhere: () => workRunningElsewhere(this),
    close: (sessionId, by) => this.close(sessionId, by),
    finalize: (session, ending) => this.finalize(session, ending),
    monotonicNow: () => this.monotonicNow(),
    now: () => this.now(),
    rejectedConnectionTermination: (error, launch) =>
      this.rejectedConnectionTermination(error, launch),
    rememberHomeLaunch: (provider, profileId, launch) =>
      this.rememberHomeLaunch(provider, profileId, launch),
    startedAfterARefusedCopy: (provider, profileId, launch, stillWanted) =>
      this.startedAfterARefusedCopy(provider, profileId, launch, stillWanted),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    terminationOf: (handle, teardown, launch) => this.terminationOf(handle, teardown, launch),
    theWorldMoved: (what) => this.theWorldMoved(what),
    reservingAStartFrom: () => this.reservingAStartFrom,
    closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
    launchTimeouts: () => this.launchTimeouts,
    recordStartAttempt: () => this.recordStartAttempt,
    settledWithin: (promise, ms) => settledWithin(promise, ms),
  })

  private reserve(
    id: string,
    /**
     * ⛔ **One argument, because two adjacent `string | null`s are a swap waiting to happen** (340).
     * They are also the two halves of one decision — who this session is FOR and who may drive it —
     * and every caller answers both or neither.
     */
    held: {
      readonly ownerId: string | null
      /**
       * 🔴 **Whether the owner above is a surface with a person behind it** (349).
       *
       * ⛔ **In this bag and not a fourth positional argument, for the reason the bag exists**: it
       * is the second half of one answer, and a caller that could give the id without the fact
       * would be a caller that had never decided. See {@link SessionSlot.ownerIsAPerson}.
       */
      readonly ownerIsAPerson: boolean
      readonly commandedBy: string | null
      readonly spawnedBy: string | null
      readonly provider?: Provider
      /**
       * 🔴 **Which identity this slot is going to BE, known before the provider arrives** (347).
       *
       * ⛔ **This is what closes 341's named race.** `give_work`'s lookup —
       * {@link GiveFacts.helperAs} (D-016) — reads it, so a launch in flight into an identity is
       * found, and two gives issued in the same tick find one conversation rather than starting two.
       *
       * ⚠️ **`null` is reachable and means "not known here"**, not "no profile": a resumed row that
       * was adopted from a provider home carries no profile id, and inventing one would be worse
       * than admitting the gap. Such a slot simply does not answer the lookup.
       */
      readonly profileId: string | null
      /**
       * 🔴 **Did an AGENT ask for this conversation?** (661, from `656` F2) — the half of
       * {@link SessionSlot.bornWithoutASurface} a reservation cannot see in its own `ownerId`.
       *
       * ⛔ **A durable fact, answered the same on every life.** A create answers it from the spawn
       * token it was handed; a resume answers it from the provenance row `341` writes in the same
       * transaction as the conversation — so a window that reopens an agent's child after a quit
       * gets the same answer the spawn did, and the child is still one a departing window RELEASES.
       */
      readonly anAgentAskedForIt: boolean
    },
    launchKey: string | null,
  ): SessionSlot {
    return this.launching.reserve(id, held, launchKey)
  }

  private cleanUpAFailedStart(slot: SessionSlot): Promise<void> {
    return this.launching.cleanUpAFailedStart(slot)
  }

  /**
   * 🔴 **Say that a population a window LISTS has moved** (534) — one of the two pushes this host
   * makes that are not about a conversation somebody is watching, and the one that carries no answer
   * (D-019's, {@link sayWhatMoved}, carries one).
   *
   * ## ⛔ What the category IS, so a future writer is not guessing (standing rule 20)
   *
   * 🔴 **637 · the list below is now FOUR answers, and the fourth is why.** ⛔ The three named
   * readings are all about CONVERSATIONS AS ROWS; {@link RuntimeHost.forestReading} is about
   * conversations as rows AND the work each one holds, so a durable WORK write moves it.
   *
   * ⛔ **`637` adds the READING and deliberately adds NO call site**, because `638` is the dispatch
   * that owns the write half and it landed a THIRD SUBJECT — `work`, at thirteen sites — rather
   * than widening `conversations`. ⚑ **That shape is better and it is the one that should land**:
   * a window that draws work re-reads on `work` alone instead of on every conversation-lifecycle
   * event. 🔴 Two mechanisms for one fact is `HO-095` §4, so this dispatch backed its own four
   * sites out rather than arriving beside them.
   *
   * ⚠️ **What `637` leaves here is the TEST a future writer applies**, which the three-answer
   * version got wrong in the direction standing rule 20 exists to catch: a `work_given` changes
   * none of the first three and does change the fourth.
   *
   * ⚠️ **A write belongs here when it changes what one of these FOUR answers**:
   * {@link RuntimeHost.resumableSessions}, {@link RuntimeHost.unresumableSessions},
   * {@link RuntimeHost.agentIdentities} and {@link RuntimeHost.forestReading}.
   * ⛔ **Not *"a write to the session table"*, and not *"a slot
   * mutation"*** — a reservation mutates the slot map and changes none of the three, because the
   * row is not written yet (`509` measured exactly that: a launch held at the provider's door is on
   * none of the lists that carry `running`).
   *
   * ⚑ **Over-announcing is free and correct; under-announcing is the defect.** The message carries
   * no state, so a window that re-reads and finds nothing changed has spent one call; a window that
   * is never told stays wrong until a person navigates. ⛔ **So nothing here asks whether the answer
   * REALLY moved** — that question is a second derivation of the answer, and the first one is the
   * read the window is about to make anyway.
   *
   * ## ⚠️ It swallows a throw, and that is not laziness
   *
   * ⛔ **This is called from inside a teardown, from inside a claim and from inside a launch.** A
   * dep that throws — a window destroyed between the guard and the send — must not be able to
   * strand a session, abort a close or lose a launch. ⚑ The composition root guards each window on
   * its own for the same reason `announceClosing` does; this is the belt behind it.
   */
  private theWorldMoved(what: RuntimeChangeMessage['what']): void {
    if (what !== 'starred-conversations') {
      this.linkAnswers.invalidate()
      this.moveTheListing()
      this.moveThePersons()
    }
    // ⚑ **D-019 · the roster names whoever a question waits on** (*waiting on an answer from Ada*) —
    // ⚑ and D-036 whoever holds work given out (*waiting on <name>*) — asked here, where every
    // roster change is announced, rather than at each of its sites.
    if (what === 'agents') this.namesMayHaveMoved()
    try {
      this.deps.announce?.(
        what === 'persons' || what === 'conversations'
          ? { what, published: { epoch: this.publicationEpoch, seq: this.publicationSeq } }
          : { what },
      )
    } catch (error) {
      console.warn(`runtime host could not announce that ${what} moved: ${errorMessage(error)}`)
    }
  }

  /**
   * 🔴 **541 · only the PUBLICATION of this conversation's state is asked for** — the path
   * {@link stateMayHaveMoved} ends in, without what it does first (the listing, the persons, the idle
   * countdown, the service's next piece). ⚑ A reply's text edge changes what the state says and
   * nothing a lifecycle reads, so it must not be one more wake for them. A host without a state
   * listener skips it.
   */
  private theStateWasAskedFor(conversation: string): void {
    if (this.deps.statesMoved === undefined) return
    this.statesToAsk.add(conversation)
    this.askTheFlush()
  }

  /**
   * 🔴 **D-019 · a fact this conversation's one state is read from may have moved** — noted, and
   * asked once the loop has finished what it is doing ({@link sayWhatMoved}).
   *
   * ⚑ **One flush per turn of the loop, armed by a mark and never by a clock**: a burst of provider
   * events is delivered in one stretch of microtasks, and `setImmediate` runs once after all of
   * them, where a microtask would run between each pair. ⚑ **After the write, always** —
   * {@link theWorldMoved}'s rule — because the flush runs after the synchronous stretch that wrote.
   * A host without a state listener skips state publication.
   *
   * Live eligibility updates the idle countdown before publication can coalesce or wait for a
   * window read. A mark while still eligible leaves the original deadline in place.
   */
  private stateMayHaveMoved(conversation: string): void {
    this.linkAnswers.invalidate()
    this.moveTheListing()
    this.moveThePersons()
    this.aServiceMayTakeItsNext(conversation)
    this.conversationIdle.countTheIdleMinutes(conversation)
    this.theStateWasAskedFor(conversation)
  }

  /**
   * 🔴 **D-026 · R3 — files were kept on this piece, and every window is told**, on
   * `runtime:states`, at the flush this asks for ({@link sayWhatMoved}). ⚑ Called for the files each
   * commit kept ({@link heardACommit}), so a refused call, and a write that failed, tell nobody.
   * ⛔ No dep, no mark ({@link stateMayHaveMoved}'s rule).
   */
  private filesWereKept(piece: string, kept: readonly { readonly resource: string }[]): void {
    if (this.deps.statesMoved === undefined || kept.length === 0) return
    this.filesToSay.push({ piece, resources: kept.map((one) => one.resource) })
    this.askTheFlush()
  }

  /**
   * ⚑ **D-019 · one flush per turn of the loop, armed by a mark** — {@link stateMayHaveMoved}'s or,
   * D-026, {@link filesWereKept}'s.
   */
  private askTheFlush(): void {
    if (this.flushAsked) {
      if (this.flushInFlight !== undefined) this.flushAgain = true
      return
    }
    this.flushAsked = true
    setImmediate(() => {
      this.flushInFlight = Promise.resolve()
        .then(() => this.sayWhatMoved())
        .catch((error: unknown) => {
          console.warn(`runtime host could not flush changed states: ${errorMessage(error)}`)
        })
        .finally(() => {
          this.flushInFlight = undefined
          this.flushAsked = false
          if (this.flushAgain && !this.launches.closed) {
            this.flushAgain = false
            this.askTheFlush()
          }
        })
    })
  }

  /**
   * ⚑ **D-019 · what this conversation is CALLED moved** — its piece, or who stands in its place —
   * so every conversation waiting on its answer says a new name ({@link waitsOnTheAnswerOf}).
   * ⚑ D-036 · and every conversation waiting on work it holds ({@link waitsOnTheWorkOf}).
   */
  private itsNameMayHaveMoved(conversation: string): void {
    for (const [asker, owes] of this.waitsOnTheAnswerOf) {
      if (owes === conversation) this.stateMayHaveMoved(asker)
    }
    for (const [giver, holders] of this.waitsOnTheWorkOf) {
      if (holders.includes(conversation)) this.stateMayHaveMoved(giver)
    }
    // ⚑ **F036 · and every conversation that owes it an answer**, which names it.
    for (const [answerer, askers] of this.owesTheAnswersOf) {
      if (
        askers.some(
          (asker) => asker === conversation || this.theOneInItsPlace(asker) === conversation,
        )
      ) {
        this.stateMayHaveMoved(answerer)
      }
    }
  }

  /**
   * ⚑ **D-019 · the roster was announced: the conversations waiting on an answer from an agent it
   * now calls something else are asked again** ({@link waitsOnTheAnswerOf}) — ⚑ D-036 · and those
   * waiting on work out with one ({@link waitsOnTheWorkOf}) — and only those.
   *
   * ⚑ **Most roster announcements rename nobody** — a start, a model, a capability, a memory — and
   * asking a conversation nothing runs reads its ledger (0.2–0.4 s on an 88k-event one). So each
   * answer-giver, and each holder of work, is named against the roster the last announcement read
   * ({@link rosterAsLastAnnounced}) and against this one, in {@link whoOwesIt}'s own words, and
   * only a name that differs asks the conversations waiting on it.
   *
   * ⛔ **It never throws** — {@link theWorldMoved} runs inside a teardown. ⚑ The roster is kept only
   * once every asker was compared, so a comparison a failed read cut short is made again at the next
   * announcement.
   */
  private namesMayHaveMoved(): void {
    if (this.deps.statesMoved === undefined) return
    try {
      const roster = this.deps.store.agentIdentities()
      const before = this.rosterAsLastAnnounced
      const renamed = (conversation: string): boolean => {
        if (before === null) return true
        const profile = this.profileOf(conversation)
        const called = (names: readonly AgentIdentity[]): string =>
          nameTheConversation(whoseConversationIs(profile, names))
        return called(before) !== called(roster)
      }
      for (const [asker, owes] of this.waitsOnTheAnswerOf) {
        if (renamed(owes)) this.stateMayHaveMoved(asker)
      }
      for (const [giver, holders] of this.waitsOnTheWorkOf) {
        if (holders.some(renamed)) this.stateMayHaveMoved(giver)
      }
      // ⚑ **F036** — and those owing an answer to a conversation it now calls something else.
      for (const [answerer, askers] of this.owesTheAnswersOf) {
        if (askers.some((asker) => renamed(this.theOneInItsPlace(asker)))) {
          this.stateMayHaveMoved(answerer)
        }
      }
      this.rosterAsLastAnnounced = roster
    } catch (error) {
      console.warn(`runtime host could not tell whose name moved: ${errorMessage(error)}`)
    }
  }

  /**
   * Each commit the store records, once, after it commits ({@link SessionStore.onCommitted}): what
   * each row moves ({@link aRowWasWritten}), the files kept on each piece ({@link filesWereKept}),
   * and what a ledger changed as a whole moves ({@link aWholeLedgerChanged}). A rebuild's staged
   * batches move nothing a window reads. ⛔ A resync — another connection committed — forgets every
   * reading kept from the ledgers ({@link everyKeptReadingIsStale}). It never throws.
   */
  private heardACommit(change: Committed): void {
    try {
      if (change.resync) {
        const { run, n } = this.publicationEpoch
        this.publicationEpoch = { run, n: n + 1, reason: 'resync' }
        this.moveTheListing()
        this.everyKeptReadingIsStale()
        return
      }
      // A rebuild's batches change nothing a reader of the active ledger sees.
      const shows = whatACommitShows(change)
      if (shows.seen) this.moveTheListing()
      for (const row of change.rows) this.aRowWasWritten(row.session, row)
      if (
        shows.personsMoved ||
        change.rows.some(
          (row) =>
            MOVES_WHAT_A_PERSON_IS_ASKED.has(row.rowType) &&
            (row.rowType !== 'status' || aWaitReads(row.rowType, row.state)) &&
            (row.rowType !== 'work_reconciliation' || ASKS_A_PERSON_STEPS.has(row.step ?? '')),
        )
      )
        this.theWorldMoved('persons')
      const kept = new Map<string, { resource: string }[]>()
      for (const { piece, resource } of change.kept) {
        const resources = kept.get(piece)
        if (resources === undefined) kept.set(piece, [{ resource }])
        else resources.push({ resource })
      }
      for (const [piece, resources] of kept) this.filesWereKept(piece, resources)
      for (const [session, why] of shows.whole) this.aWholeLedgerChanged(session, why)
    } catch (error) {
      console.warn(`runtime host could not follow a committed change: ${errorMessage(error)}`)
    }
  }

  /**
   * A ledger changed with no row each: an import, a promoted rebuild or a delete — or its listing
   * state moved, as a rebuild begins or fails.
   *
   * ⚑ What it waits on, and what the conversations waiting on it call it, may have moved, and so may
   * the work its givers wait on and the questions others owe it: each is forgotten and asked again.
   * ⚑ An import can also bring a question routed to a conversation no kept edge names, so every
   * running conversation's owed questions are folded again, and the routing map is seeded afresh.
   * A promotion only drops rows this app wrote, and a delete only removes edges: their dependents
   * are asked again, and the deleting door forgets the conversations themselves
   * ({@link forgetTheConversations}).
   */
  private aWholeLedgerChanged(session: string, why: WholeChange): void {
    // A rebuild beginning or failing is announced by the door that runs it.
    if (why === 'listing') return
    if (why !== 'deleted') {
      this.waitAsLastRead.delete(session)
      this.owedAsLastRead.delete(session)
      this.contextAsLastRead.delete(session)
      this.stateMayHaveMoved(session)
    }
    this.itsNameMayHaveMoved(session)
    for (const [giver, holders] of this.waitsOnTheWorkOf) {
      if (holders.includes(session)) this.theWorkItGaveMoved(giver)
    }
    for (const [answerer, askers] of this.owesTheAnswersOf) {
      if (askers.includes(session)) this.theAnswersItOwesMoved(answerer)
    }
    // A rebuilt ledger carries no routing this app wrote, so only an import can add an edge.
    if (why !== 'imported') return
    this.routedTo = null
    for (const [conversation, slot] of this.slots) {
      if (slot.session !== null) this.theAnswersItOwesMoved(conversation)
    }
  }

  /**
   * Another connection committed: nothing kept from the ledgers can be trusted, so every reading is
   * forgotten, every running conversation is asked again, and every population is announced.
   */
  private everyKeptReadingIsStale(): void {
    this.waitAsLastRead.clear()
    this.workOutAsLastRead.clear()
    this.owedAsLastRead.clear()
    this.contextAsLastRead.clear()
    this.heldAsLastRead.clear()
    this.routedTo = null
    for (const [conversation, slot] of this.slots) {
      if (slot.session !== null) this.stateMayHaveMoved(conversation)
    }
    for (const what of RUNTIME_CHANGE_SUBJECTS) this.theWorldMoved(what)
  }

  /**
   * 🔴 **D-019 · a row went into this conversation's ledger: what it can move in the one state.**
   * Called for each row of each commit the store records ({@link heardACommit}), whichever door
   * wrote it, once it is committed. Startup repairs invalidate reads without starting services.
   *
   *  - **a row its wait reads select** ({@link aWaitReads}) — who owes it the next move may have
   *    moved, so what was kept of those reads is forgotten ({@link waitAsLastRead});
   *  - **a live fact** ({@link MOVES_A_LIVE_FACT}) — a status, a level, an ask against its rules;
   *  - ⚑ **F097 · a row that can move whether a piece it holds waits on the person who wrote to it**
   *    ({@link MOVES_A_PIECE_THAT_WAITS_ON_WHO_WROTE});
   *  - **its piece, or its replacement** ({@link MOVES_ITS_NAME}) — the name the conversations
   *    waiting on its answer say, ⚑ and D-036 those waiting on work it holds;
   *  - ⚑ **D-036 · a row that opens or ends a piece another conversation gave it**
   *    ({@link MOVES_ITS_GIVERS_WAIT}) — what that giver waits on; ⚑ and its replacement — the work it
   *    and the one in its place gave out.
   *
   * ⛔ Any other row — the provider's text, tool calls, tokens — marks nothing.
   */
  private aRowWasWritten(conversation: string, event: CommittedRow): void {
    const type = event.rowType
    if (
      !this.repairingStartup &&
      (type === 'work_replied' ||
        type === 'work_closed' ||
        type === 'work_taken_back' ||
        type === 'request_resolved' ||
        type === 'question_withdrawn' ||
        type === 'request_interrupted' ||
        type === 'question_recipient_ended')
    )
      queueMicrotask(() => this.reconcileWork(new Set([conversation])))
    if (!this.repairingStartup && MAY_FREE_A_SERVICE.has(type))
      this.aServiceMayTakeItsNext(conversation)
    // 🔴 **W4.189 · a piece given or ended moves the grants a window is shown**, read again once
    // this stretch is over.
    if (GRANTS_MAY_MOVE.has(type)) {
      const live = this.slots.get(conversation)?.session ?? null
      if (live !== null) {
        live.grants = undefined
        queueMicrotask(() => this.publishStateIfChanged(live))
      }
    }
    if (aWaitReads(type, event.state)) {
      this.waitAsLastRead.delete(conversation)
      this.stateMayHaveMoved(conversation)
      this.aCardMayHaveEnded(conversation)
    } else if (MOVES_A_LIVE_FACT.has(type) || MOVES_A_PIECE_THAT_WAITS_ON_WHO_WROTE.has(type)) {
      this.stateMayHaveMoved(conversation)
    }
    if (MOVES_ITS_NAME.has(type)) this.itsNameMayHaveMoved(conversation)
    // ⚑ **F036 · a question put to another conversation moves what THAT one owes** — routed to it
    // ({@link RequestRoutedEvent.parent}), or, for one already noted as owing, any row that moves
    // this asker's questions: an answer, a decline, a withdrawal, an ending.
    if (type === 'request_routed' && event.parent !== undefined && event.to !== undefined) {
      // ⚑ Kept up to date once seeded; before that, the seed reads this row. ⚑ Only a routing that
      // could be owed — one to a person never is ({@link SessionStore.whoRoutedToWhom}).
      if (this.routedTo !== null && event.to !== 'a-person') {
        const askers = this.routedTo.get(event.parent)
        if (askers === undefined) this.routedTo.set(event.parent, new Set([conversation]))
        else askers.add(conversation)
      }
      // ⚑ Only a question put to it as the parent or by name is owed: a person's is not.
      if (event.to !== 'a-person') this.theAnswersItOwesMoved(this.theOneInItsPlace(event.parent))
    }
    // ⚑ …and its status: a provider's own question is owed only while its asker is parked on it.
    if (aWaitReads(type, event.state) || type === 'status') {
      for (const [answerer, askers] of this.owesTheAnswersOf) {
        if (askers.includes(conversation)) this.theAnswersItOwesMoved(answerer)
      }
    }
    // ⚑ **D-036 · a piece's row moves what its giver waits on** — the giver's own ledger took no
    // row that moves it.
    if (MOVES_ITS_GIVERS_WAIT.has(type) && event.piece !== undefined)
      this.itsGiversWaitMayHaveMoved(event.piece)
    // ⚑ **D-036 · a replacement moves the work each of the two gave out**: the old one's is the new
    // one's now ({@link theIdsItStandsFor}), and the new one derived its first word before it was.
    if (type === 'replaced_by' && event.replacedBy !== undefined) {
      this.refreshWorkerReadings(true)
      this.theWorkItGaveMoved(conversation)
      this.theWorkItGaveMoved(event.replacedBy)
      // ⚑ **F036 · and the questions each of the two owes**, for the same reason.
      this.theAnswersItOwesMoved(conversation)
      this.theAnswersItOwesMoved(event.replacedBy)
    }
  }

  /**
   * ⚑ **F036 · the questions this conversation owes an answer to moved** — what was kept of them
   * goes ({@link owedAsLastRead}), and only that: its own ledger took no row that moves them. It is
   * asked.
   */
  private theAnswersItOwesMoved(conversation: string): void {
    this.owedAsLastRead.delete(conversation)
    this.stateMayHaveMoved(conversation)
  }

  /**
   * ⚑ **D-036 · the giver of this piece may wait on something else now** — the one in its place
   * ({@link theOneInItsPlace}), which counts the work it gave. ⚑ A piece a person gave, and a give
   * whose row never went down, have no giver to ask. ⛔ **It never throws** — {@link aRowWasWritten}
   * runs inside a teardown.
   */
  private itsGiversWaitMayHaveMoved(piece: string): void {
    try {
      const giver = this.deps.store.workById(piece)?.givenBy ?? null
      if (giver !== null) this.theWorkItGaveMoved(this.theOneInItsPlace(giver))
    } catch (error) {
      console.warn(`runtime host could not tell who gave ${piece}: ${errorMessage(error)}`)
    }
  }

  /**
   * ⚑ **D-036 · the work this conversation gave out moved** — what was kept of it goes
   * ({@link workOutAsLastRead}), and only that: its own ledger took no row that moves it. It is
   * asked.
   */
  private theWorkItGaveMoved(conversation: string): void {
    this.workOutAsLastRead.delete(conversation)
    this.stateMayHaveMoved(conversation)
  }

  /**
   * Publish marked states and newly kept files together, only when there is something to say.
   * Read each half independently: a failure must not discard the other. This immediate
   * callback must not escape with an exception, and quit must not read a closing database.
   */
  private async sayWhatMoved(): Promise<void> {
    if (this.launches.closed) return
    // Another connection's commit is heard before what moved is said.
    this.deps.store.checkCommitted()
    const asked = [...this.statesToAsk]
    this.statesToAsk.clear()
    const resourcesByPiece = new Map<string, Set<string>>()
    for (const { piece, resources } of this.filesToSay.splice(0)) {
      let kept = resourcesByPiece.get(piece)
      if (kept === undefined) resourcesByPiece.set(piece, (kept = new Set()))
      for (const resource of resources) kept.add(resource)
    }
    const keptOn = [...resourcesByPiece].map(([piece, resources]) => ({
      piece,
      resources: [...resources],
    }))
    const say = this.deps.statesMoved
    if (say === undefined || this.launches.closed) return
    const publish = (moved: readonly AgentStateMoved[], kept: readonly KeptFile[]): void => {
      if (moved.length === 0 && kept.length === 0) return
      // A push is newer than every answer composed before it, so it moves the sequence once.
      const published = { epoch: this.publicationEpoch, seq: ++this.publicationSeq }
      try {
        say({ moved, kept, published })
      } catch (error) {
        for (const { conversation } of moved) {
          this.stateSaid.delete(conversation)
          this.statesToAsk.add(conversation)
        }
        this.filesToSay.push(...keptOn)
        console.warn(`runtime host could not tell the windows what moved: ${errorMessage(error)}`)
      }
    }
    if (this.deps.windowReader === undefined) {
      publish(this.statesThatMoved(asked), this.whatWasKept(keptOn))
      return
    }
    if (asked.length === 0 && keptOn.length === 0) return
    try {
      if (keptOn.length === 0) {
        await this.readForWindow(() => publish(this.statesThatMoved(asked), []))
        return
      }
      await this.windowReads.query(
        {
          kind: 'publication',
          kept: keptOn.map(({ piece, resources }) => ({ piece, resources: [...resources] })),
        },
        (reading) => {
          if (reading.kind !== 'publication') throw new WindowReadUnavailable()
          const moved =
            reading.states === null
              ? []
              : this.windowRoutingReads.run(reading.states, () => this.statesThatMoved(asked))
          if (reading.states === null) for (const id of asked) this.statesToAsk.add(id)
          this.filesToSay.push(...keptOn.filter(({ piece }) => reading.failedFiles.includes(piece)))
          publish(
            moved,
            reading.files.map((file) => keptFileOf(file, reading.roster)),
          )
        },
      )
    } catch (error) {
      if (this.launches.closed) return
      for (const id of asked) this.statesToAsk.add(id)
      this.filesToSay.push(...keptOn)
      console.warn(`runtime host could not read changed states: ${errorMessage(error)}`)
    }
  }

  /**
   * Recompute marked conversations through stateOf, reusing the running slots' wait
   * and work caches until their inputs are invalidated; stopped conversations read afresh.
   * Invalidation must republish even an equal state to clear the windows' pending UNKNOWN.
   * Unmarked stream frames cause no state read. A failed shared read keeps the marks;
   * a failed conversation read costs only its own state, and retries on a later trigger.
   */
  private statesThatMoved(asked: readonly string[]): readonly AgentStateMoved[] {
    if (asked.length === 0) return []
    let reads: CardReads
    try {
      reads = this.cardReads()
    } catch (error) {
      console.warn(`runtime host could not say what its agents are doing: ${errorMessage(error)}`)
      for (const conversation of asked) this.statesToAsk.add(conversation)
      return []
    }
    const unread = rowsUnreadOnce()
    const read = this.oneLedgerReadPerAnswer(unread)
    const workOut = this.windowRoutingReads.active
      ? this.oneStateWorkOutReadPerAnswer(unread)
      : this.workOutAsKept(this.oneWorkOutReadPerAnswer(unread))
    // ⚑ **F036 · each asker's ledger as this flush reads it**, shared with that asker's own state.
    const snapshotRead = this.windowRoutingReads.active
      ? this.oneStateLedgerReadPerAnswer(unread)
      : undefined
    const owed =
      snapshotRead === undefined
        ? this.owedAsKept(this.oneOwedReadPerAnswer(this.ledgerAsKept(read)))
        : this.oneOwedReadPerAnswer(snapshotRead)
    const moved: AgentStateMoved[] = []
    for (const conversation of asked) {
      try {
        const runs = this.slots.has(conversation)
        const fullLedger =
          snapshotRead === undefined
            ? ((runs ? this.waitAsLastRead.get(conversation) : undefined) ?? read(conversation))
            : undefined
        const ledger = snapshotRead?.(conversation) ?? fullLedger ?? read(conversation)
        if (runs && fullLedger !== undefined) this.waitAsLastRead.set(conversation, fullLedger)
        const state = this.stateOf(conversation, reads, unread, ledger, workOut, owed)
        const limits = this.providerBlockDisclosure(conversation)
        const said = JSON.stringify({ state, ...limits })
        if (this.stateSaid.get(conversation)?.key === said) continue
        this.stateSaid.set(conversation, { key: said, state })
        this.providerBlockSaid.set(conversation, JSON.stringify(limits))
        moved.push({ conversation, state, ...limits })
      } catch (error) {
        this.statesToAsk.add(conversation)
        console.warn(
          `runtime host could not say what ${conversation} is doing: ${errorMessage(error)}`,
        )
      }
    }
    return moved
  }

  /**
   * ⚑ **D-036 · the open work a conversation gave out, as {@link workOutAsLastRead} keeps it while
   * it runs** — else as `read` reads it, kept from then on for one that runs. ⚑ Read only when
   * asked, so a state that needs none of it ({@link whoOwesIt}: one in another's place) reads none.
   */
  private workOutAsKept(read: WorkOutOf): WorkOutOf {
    return (id) => {
      const runs = this.slots.has(id)
      const workOut = (runs ? this.workOutAsLastRead.get(id) : undefined) ?? read(id)
      if (runs) this.workOutAsLastRead.set(id, workOut)
      return workOut
    }
  }

  /**
   * ⚑ **F036 · the questions a conversation owes an answer to, as {@link owedAsLastRead} keeps them
   * while it runs** — else as `read` reads them, kept from then on for one that runs.
   */
  private owedAsKept(read: OwedBy): OwedBy {
    if (this.windowRoutingReads.active) return read
    return (id) => {
      const runs = this.slots.has(id)
      const owed = (runs ? this.owedAsLastRead.get(id) : undefined) ?? read(id)
      if (runs) this.owedAsLastRead.set(id, owed)
      return owed
    }
  }

  /**
   * ⚑ **D-026 · the files kept since the last flush, as the door answers them** — each marked
   * piece's files read with `SessionStore.filesKept`, less those this flush was not told of, and
   * mapped by {@link keptFileOf}: a pushed row IS the door's row.
   *
   * ⛔ **It never throws** ({@link sayWhatMoved}'s rule). A piece that cannot be read costs its own
   * files and no other's, warned — {@link statesThatMoved}'s rule, per piece; the roster every row
   * is named by, when it cannot be read, costs this flush's files. ⚠️ A window's own `filesKept`
   * read finds them once that read succeeds — after a failure that passes, never for a chain this
   * database cannot walk, on which that read throws too. ⚑ None kept, nothing read.
   */
  private whatWasKept(
    keptOn: readonly { readonly piece: string; readonly resources: readonly string[] }[],
  ): readonly KeptFile[] {
    if (keptOn.length === 0) return []
    let roster: readonly AgentIdentity[]
    try {
      roster = this.deps.store.agentIdentities()
    } catch (error) {
      console.warn(`runtime host could not say which files were kept: ${errorMessage(error)}`)
      return []
    }
    return keptOn.flatMap(({ piece, resources }) => {
      try {
        return this.deps.store
          .filesKept({ scope: 'piece', piece })
          .filter((row) => resources.includes(row.resource.resource))
          .map((row) => keptFileOf(row, roster))
      } catch (error) {
        console.warn(
          `runtime host could not say which files were kept on ${piece}: ${errorMessage(error)}`,
        )
        return []
      }
    })
  }

  /**
   * Every conversation's newest schedule level, for the launch; `null`, said once, when it cannot
   * be read — then no wake-up is armed and none is counted on. ⛔ It never throws.
   */
  private theScheduleLevelsAtTheLaunch(): ScheduleLevelsAtTheLaunch | null {
    try {
      return this.deps.store.newestScheduleLevels()
    } catch (error) {
      console.warn(
        `runtime host could not read what its conversations have scheduled: ${errorMessage(error)}`,
      )
      return null
    }
  }

  /**
   * How each profile runs its work, read and settled against the database as the host starts
   * (`reconcileProfileExecution`). ⛔ A file that cannot be read, a missing file while the
   * database holds a service's conversation, or an entry that cannot be settled, leaves those kinds
   * unknown: never read as every profile being normal. ⛔ Settled in the file only by the one app
   * running on this data; another reads it, and an entry the settle would change is unknown to it.
   */
  private takeTheProfileExecution(): void {
    this.workerTerminals.clear()
    const kept = this.deps.profileExecution
    if (kept === undefined) return
    let read: ProfileExecutionRead
    try {
      read = kept.read()
    } catch (error) {
      read = { readable: false, why: errorMessage(error) }
    }
    let settled: Reconciled
    try {
      const servicesBorn = this.deps.store.servicesBorn()
      const workersBorn = this.deps.store.workersBorn()
      read = readAgainstTheDatabase(read, servicesBorn, workersBorn)
      if (!read.readable) {
        this.profileExecution = read
        console.warn(`runtime host could not read how its profiles run their work: ${read.why}`)
        return
      }
      const identities = new Map(this.deps.store.agentIdentities().map((one) => [one.id, one]))
      settled = reconcileProfileExecution(read.kept, {
        identityCreatedAt: (identity) => identities.get(identity)?.createdAt ?? null,
        hasConversation: (conversation) => this.deps.store.recordedOne(conversation) !== null,
        servicesBorn,
        workersBorn,
        assignmentWasAccepted: (worker, assignment) =>
          this.normalAssignmentAccepted(worker.conversation, assignment),
        workerMatches: (fact) => this.workerMatchesItsRow(fact, identities.get(fact.identity)),
        legacyPrimaryMatches: (fact) =>
          fact.number === 1 && this.workerMatchesItsRow(fact, identities.get(fact.identity)),
      })
    } catch (error) {
      this.profileExecution = {
        readable: false,
        why: `it could not be settled (${errorMessage(error)})`,
      }
      console.warn(
        `runtime host could not settle how its profiles run their work: ${errorMessage(error)}`,
      )
      return
    }
    if (!kept.owned) {
      this.profileExecution = read
      this.profileExecutionConflicts = [...new Set([...settled.conflicts, ...settled.moved])]
      this.moveTheListing()
      return
    }
    this.profileExecution = { readable: true, kept: settled.kept }
    this.profileExecutionConflicts = settled.conflicts
    this.moveTheListing()
    if (!settled.changed) return
    try {
      kept.write(settled.kept)
    } catch (error) {
      console.warn(
        `runtime host could not keep how its profiles run their work: ${errorMessage(error)}`,
      )
    }
  }

  private normalAssignmentAccepted(
    conversation: string,
    assignment: NormalWorkerAssignment,
  ): boolean {
    const piece = this.deps.store.workById(assignment.piece)
    return (
      piece !== null &&
      piece.givenBy === assignment.giver &&
      this.deps.store.workerLineage(conversation).includes(piece.owner)
    )
  }

  private workerMatchesItsRow(fact: WorkerBorn, identity: AgentIdentity | undefined): boolean {
    const row = this.deps.store.recordedOne(fact.conversation)
    const parent = this.deps.store.parentOf(fact.conversation)
    return (
      row !== null &&
      row.profileId !== null &&
      parent !== null &&
      identity !== undefined &&
      identity.createdAt === fact.identityCreatedAt &&
      foldProfileName(row.profileId) === identity.slug &&
      this.deps.store.workerGiverContains(fact.giver, parent)
    )
  }

  /**
   * A profile's kind, by its name: `normal` for one with nothing kept, or with no identity, which
   * nothing kept can belong to; `unknown` where what is kept cannot be read or settled.
   */
  profileKindOf(profile: string): ProfileKind | 'unknown' {
    const folded = foldProfileName(profile)
    const identity = this.deps.store.agentIdentities().find((one) => one.slug === folded)
    if (identity === undefined) return this.profileExecution.readable ? 'normal' : 'unknown'
    return kindOf(
      this.profileExecution,
      this.profileExecutionConflicts,
      identity.id,
      identity.createdAt,
    )
  }

  /**
   * The service whose one conversation `conversation` is, made or reserved, by its identity id;
   * `null` for any other conversation. Independent birth evidence without a sound binding
   * still identifies a service, with kind information reported as unknown.
   */
  private theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null {
    const read = this.profileExecution
    if (read.readable) {
      for (const [identity, entry] of Object.entries(read.kept.profiles)) {
        if (entry.serviceConversation === conversation || entry.reserved === conversation) {
          return this.profileExecutionConflicts.includes(identity) ? 'unknown' : identity
        }
      }
    }
    const { store } = this.deps
    const born = rootlessReading?.() ?? isRecordedServiceConversation(store, conversation)
    return born ? 'unknown' : null
  }

  /**
   * Keep one profile's entry, or none (`null`), in this run and in the file. ⛔ With `must`, a
   * write that fails throws and this run keeps what it had; without, it is said, and the next start
   * settles it.
   */
  private keepTheProfileEntry(
    identity: string,
    entry: ProfileExecution | null,
    must: boolean,
  ): void {
    const read = this.profileExecution
    if (!read.readable) throw new Error(`which agents are services can’t be read: ${read.why}`)
    if (this.deps.profileExecution?.owned !== true) throw new Error(NOT_THE_ONLY_APP)
    const profiles = { ...read.kept.profiles }
    if (entry === null) delete profiles[identity]
    else profiles[identity] = entry
    const kept = { ...read.kept, profiles }
    try {
      this.deps.profileExecution?.write(kept)
    } catch (error) {
      if (must) throw error
      console.warn(
        `runtime host could not keep how its profiles run their work: ${errorMessage(error)}`,
      )
    }
    this.profileExecution = { readable: true, kept }
  }

  private readonly serviceConversations = this.makeServiceConversations()

  private makeServiceConversations(): ServiceConversations {
    return new ServiceConversations({
      appendIntoItsLedger: (...args) => this.appendIntoItsLedger(...args),
      arrivals: () => this.arrivals,
      deps: () => this.deps,
      flushQueued: (...args) => this.flushQueued(...args),
      freeForItsNextPiece: (...args) => this.freeForItsNextPiece(...args),
      heldAtAStop: () => this.heldAtAStop,
      itIsAService: (...args) => this.itIsAService(...args),
      itsProvider: (...args) => this.itsProvider(...args),
      keepTheProfileEntry: (...args) => this.keepTheProfileEntry(...args),
      launches: () => this.launches,
      modelCatalogues: () => this.modelCatalogues,
      now: (...args) => this.now(...args),
      originOf: (...args) => this.originOf(...args),
      pairsReadForTheHead: () => this.pairsReadForTheHead,
      profileExecution: () => this.profileExecution,
      profileExecutionConflicts: () => this.profileExecutionConflicts,
      profileOf: () => this.profileOf,
      publishOurs: (...args) => this.publishOurs(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      queuedAtAService: (...args) => this.queuedAtAService(...args),
      recordTheGive: (...args) => this.recordTheGive(...args),
      servicesHeldBack: () => this.servicesHeldBack,
      servicesReadingAPair: () => this.servicesReadingAPair,
      servicesStarting: () => this.servicesStarting,
      servicesToAdvance: () => this.servicesToAdvance,
      settleBeforeUse: (...args) => this.settleBeforeUse(...args),
      slots: () => this.slots,
      startTheServiceFor: (...args) => this.startTheServiceFor(...args),
      startsInFlight: () => this.startsInFlight,
      startupRepairs: () => this.startupRepairs,
      switchedFor: (...args) => this.switchedFor(...args),
      takeQueued: (...args) => this.takeQueued(...args),
      tellWhoeverGaveTheWork: (...args) => this.tellWhoeverGaveTheWork(...args),
      theIdsItStandsFor: (...args) => this.theIdsItStandsFor(...args),
      thePairSetOn: (...args) => this.thePairSetOn(...args),
      theProviderOfConversation: (...args) => this.theProviderOfConversation(...args),
      theSelectedModel: (...args) => this.theSelectedModel(...args),
      theServiceOf: (...args) => this.theServiceOf(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
    })
  }

  private theServiceAgent(
    profile: string,
  ):
    | { readonly is: 'normal' | 'unknown'; readonly why?: string }
    | { readonly is: 'service'; readonly identity: string; readonly conversation: string | null } {
    return this.serviceConversations.theServiceAgent(profile)
  }

  private isAServicesAgent(profile: string): boolean {
    return this.serviceConversations.isAServicesAgent(profile)
  }

  private theServiceAtAGive(profile: string): ServiceAtAGive {
    return this.serviceConversations.theServiceAtAGive(profile)
  }

  private recordTheServiceConversation(
    profile: string,
    provider: Provider,
    asked: AgentModelChoice | null = null,
    withStandingRoot = true,
  ): string {
    return this.serviceConversations.recordTheServiceConversation(
      profile,
      provider,
      asked,
      withStandingRoot,
    )
  }

  private acceptAtTheService(
    service: string,
    giving: ThePieceWrittenDown,
    messageId: string,
    pairAsked: ModelAndEffort | null,
  ): void {
    return this.serviceConversations.acceptAtTheService(service, giving, messageId, pairAsked)
  }

  private aServiceMayTakeItsNext(conversation: string): void {
    return this.serviceConversations.aServiceMayTakeItsNext(conversation)
  }

  private endTheServicesBriefUnsent(conversation: string, messageId: string, why: string): boolean {
    return this.serviceConversations.endTheServicesBriefUnsent(conversation, messageId, why)
  }

  private theServiceStartAGiveMeets(input: unknown): Promise<void> | null {
    return this.serviceConversations.theServiceStartAGiveMeets(input)
  }

  private theQueueOf(
    conversation: string,
  ): { readonly blocking: readonly PieceRow[]; readonly waiting: readonly PieceRow[] } | null {
    return this.serviceConversations.theQueueOf(conversation)
  }

  private itsQueue(conversation: string): { readonly queued?: number | null } {
    return this.serviceConversations.itsQueue(conversation)
  }

  private thePieceItIsOn(service: string): PieceRow | null {
    return this.serviceConversations.thePieceItIsOn(service)
  }

  private thePieceItIsOnFor(service: string, by: Caller): PieceRow | null {
    return this.serviceConversations.thePieceItIsOnFor(service, by)
  }

  private itGaveItToAService(row: WorkRow, by: Caller): boolean {
    return this.serviceConversations.itGaveItToAService(row, by)
  }

  private itsCallerMessagesAService(service: string, by: Caller): boolean {
    return this.serviceConversations.itsCallerMessagesAService(service, by)
  }

  private itWaitsQueuedThere(row: WorkRow): boolean {
    return this.serviceConversations.itWaitsQueuedThere(row)
  }

  /**
   * Whether `conversation`, a service whose cut turn this launch goes on with, is still on the piece
   * that turn was on; `true` for any other conversation.
   */
  private stillOnThePieceItWasCutOn(conversation: string): boolean {
    const piece = this.piecesTheCutsWereOn.get(conversation)
    return piece === undefined || this.thePieceItIsOn(conversation)?.piece === piece
  }

  /**
   * The work that names `conversation`, or none. ⛔ None for a service's, or one that may be: it holds
   * its callers' pieces, so it goes by its agent's name, and no caller reads another's piece in it.
   */
  private workThatNames(conversation: string, unread?: RowsUnread): WorkThatNamesIt | null {
    if (this.theServiceOf(conversation) !== null) return null
    return this.deps.store.workThatNames(conversation, unread)
  }

  /**
   * Start an idle service for held messages on its active piece. A service with no active piece
   * takes its next one from the work queue.
   */
  private startForWhatWaits(service: string): void {
    if (this.startupRepairs.has(service)) {
      void this.settleBeforeUse(service).then(
        () => this.startForWhatWaits(service),
        (error: unknown) => {
          console.warn(`runtime host could not repair ${service}: ${errorMessage(error)}`)
        },
      )
      return
    }
    if (this.deps.profileExecution?.owned !== true) return
    if (this.slots.has(service) || this.startsInFlight.has(service)) return
    if (this.launches.closed || this.keptStopped(service)) return
    // ⚑ A start already coming takes what waits with it: the restart's, a cut turn's, or a wake-up's.
    if (this.startComingAfterTheRestart.has(service) || this.aCutToContinue(service)) return
    if (this.wakeUps.has(service)) return
    try {
      const kind = this.theServiceOf(service)
      if (kind === null || kind === 'unknown') return
      if (this.theQueueOf(service)?.blocking.length !== 1) return
      if (!this.deps.store.messagesWaitingIn(service).some(isRunnableHeldMessage)) return
    } catch (error) {
      console.warn(`runtime host could not read what waits for ${service}: ${errorMessage(error)}`)
      return
    }
    this.ensureRunning(service, null).catch((error: unknown) => {
      console.warn(`runtime host did not start ${service} for what waits: ${errorMessage(error)}`)
    })
  }

  /** Keep the recipient's message and prepare the sender's single receipt. */
  private async keepMessageForTheNextStart(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    onRecipient?: (recipient: string) => void,
  ) {
    const to = this.theOneInItsPlace(sessionId)
    onRecipient?.(to)
    await this.refuseBeforeAStart(to, text, by, attachments, facts.messageAct)
    const from = this.originOf(by)
    const toProfile = from?.who === 'a-caller-with-an-id' ? this.profileOf(to) : null
    const kept = await this.keptUntilItStarts(to, text, facts, kind, { by, says, attachments })
    const noteSending = this.noteTheSending(
      from,
      { id: to },
      says,
      facts.aboutPiece ?? null,
      kept.messageId,
      toProfile,
      text,
      this.theReceiverOf(to, facts),
    )
    return { to, kept, noteSending }
  }

  /**
   * What a sender's receipt says of the conversation its words went to: the act they pair with, the
   * name the sender used, and the name it goes by, when that is short enough.
   */
  private theReceiverOf(
    to: string,
    facts: Pick<TurnFacts, 'messageAct' | 'addressedAs'>,
  ): { readonly messageAct?: string; readonly addressedAs?: string; readonly toLabel?: string } {
    let toLabel: string | undefined
    try {
      const named = this.nameByItsWork(to)
      if (named.length > 0 && named.length <= REPLY_SUMMARY_LIMIT) toLabel = named
    } catch {
      // Delivery does not depend on the optional display name.
    }
    const { messageAct, addressedAs } = facts
    return {
      ...(messageAct === undefined ? {} : { messageAct }),
      ...(addressedAs === undefined || addressedAs.length === 0 || addressedAs.length > 200
        ? {}
        : { addressedAs }),
      ...(toLabel === undefined ? {} : { toLabel }),
    }
  }

  /** Words held for `to`'s next start, answered `queued` once they are kept. */
  private keptUntilItStarts(
    to: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    left?: WordsForTheNextStart,
  ): Promise<Extract<QueueOutcome, { outcome: 'queued' }>> {
    return new Promise<Extract<QueueOutcome, { outcome: 'queued' }>>((kept, failed) => {
      this.holdUntilItStarts(
        to,
        text,
        facts,
        kind,
        (where, id) => {
          if (where === 'nowhere' || id === undefined) {
            failed(new Error('the words could not be kept for its next start'))
          } else kept({ outcome: 'queued', messageId: id })
        },
        undefined,
        left,
      )
    })
  }

  /**
   * Whether `conversation` belongs to a service.
   */
  private itIsAService(conversation: string): boolean {
    return this.theServiceOf(conversation) !== null
  }

  /**
   * Whether `queued`, an agent's words held for `sessionId`, still reach it: `null` for words that
   * are not an agent's held for a service. `outlived` once the piece its sender gave is not the one
   * the service is on, and `unknown` where the service's queue, or the services list naming it,
   * can't be read: such words neither go nor end, and ask no stop. ⚑ A brief reaches it while the
   * piece it gives waits there: no piece holds the service in the tick its brief goes. ⛔ It never
   * throws: a read that fails is `unknown`.
   */
  private theReachOfACallersWords(
    sessionId: string,
    queued: Pick<QueuedMessage, 'origin' | 'piece' | 'rebrief'>,
  ): 'reaches' | 'outlived' | 'unknown' | null {
    const from = queued.origin
    if (from?.who !== 'a-caller-with-an-id') return null
    try {
      const kind = this.theServiceOf(sessionId)
      if (kind === null) return null
      if (kind === 'unknown' && !this.profileExecution.readable) return 'unknown'
      const queue = this.theQueueOf(sessionId)
      if (queue === null) return 'unknown'
      const { piece } = queued
      if (piece !== undefined && queued.rebrief !== true) {
        if (queue.waiting.some((one) => one.piece === piece)) return 'reaches'
      }
      const by = { ownerId: agentCallerId(from.caller) }
      return this.thePieceItIsOnFor(sessionId, by) === null ? 'outlived' : 'reaches'
    } catch (error) {
      console.warn(`runtime host could not read whom ${sessionId} is on: ${errorMessage(error)}`)
      return 'unknown'
    }
  }

  /**
   * Whether a caller's words held for `session`, a service whose queue can't be read, wait for it:
   * only a person's own words go meanwhile.
   */
  private aCallersWordsWaitForItsQueue(session: HostedSession): boolean {
    return session.mailbox.some(
      (queued) => this.theReachOfHeldWords(session.id, queued) === 'unknown',
    )
  }

  private theReachOfHeldWords(sessionId: string, queued: QueuedMessage) {
    return queued.messageAct === undefined ? this.theReachOfACallersWords(sessionId, queued) : null
  }

  /**
   * Whether a running service is free for its next piece: nothing runs, waits or arrives in it, and
   * no stop is on its way to it.
   */
  private freeForItsNextPiece(session: HostedSession): boolean {
    return (
      !this.startsInFlight.has(session.id) &&
      !this.stopsOnTheirWay.has(session) &&
      !this.itStoppedUnder(session) &&
      session.flushing === null &&
      session.handle.status() === 'idle' &&
      !somethingRunnableIsHeld(session) &&
      session.holdingQueue === 0 &&
      !this.arrivals.has(session.id) &&
      !this.somethingIsOnItsWayTo(session) &&
      !somethingRunning(session.background) &&
      !scheduleHeld(session.scheduled)
    )
  }

  /**
   * Start a service that runs nothing, for the brief `messageId` held for it. ⛔ A start that fails
   * ends that brief unsent, so its piece stalls and its giver is told; nothing starts it again.
   */
  private startTheServiceFor(conversation: string, messageId: string): void {
    if (this.servicesStarting.has(conversation)) return
    this.servicesStarting.add(conversation)
    void this.ensureRunning(conversation, null).then(
      () => {
        this.servicesStarting.delete(conversation)
        this.aServiceMayTakeItsNext(conversation)
      },
      (error: unknown) => {
        console.warn(
          `runtime host could not start ${conversation} for its next piece: ${errorMessage(error)}`,
        )
        // ⚑ Cut by this app's quit, the brief stays held for its next start.
        if (this.launches.closed || this.slots.get(conversation)?.session != null) {
          this.servicesStarting.delete(conversation)
          return
        }
        // ⛔ An unsent brief that could not be ended keeps its service from starting again.
        if (!this.endTheServicesBriefUnsent(conversation, messageId, errorMessage(error))) {
          this.servicesHeldBack.add(conversation)
        }
        this.servicesStarting.delete(conversation)
      },
    )
  }

  /**
   * Whether `queued` is a service's brief, going on its own as the one piece it is handed: held
   * under the id its give was recorded with, which only this app sets.
   */
  private aServiceBrief(session: HostedSession, queued: QueuedMessage): boolean {
    if (queued.kind !== 'work' || queued.piece === undefined || queued.rebrief === true) {
      return false
    }
    if (this.theServiceOf(session.id) === null) return false
    return this.deps.store
      .piecesOwnedBy(session.id)
      .some((one) => one.piece === queued.piece && one.messageId === queued.id)
  }

  /**
   * How many open pieces are ahead of `piece` at the service holding it, in the order they were
   * given; `null` for a piece no service holds, or one no longer open.
   */
  private queuedAhead(piece: string, owner: string): number | null {
    if (this.theServiceOf(owner) === null) return null
    const open = this.deps.store
      .piecesOwnedBy(owner, rowsUnreadOnce())
      .filter((one) => TASK_IS_OPEN[one.state])
    const at = open.findIndex((one) => one.piece === piece)
    return at < 0 ? null : at
  }

  /**
   * `row`, with how many pieces are ahead of it when it is queued at a service. ⛔ A queued piece
   * reads as it waits in its service's queue: what that service waits on is its active piece's.
   */
  private withItsPlaceInTheQueue(
    row: PieceRow,
    bounded?: {
      readonly pieces: readonly PieceRow[]
      readonly waits: (id: string) => WhatAConversationIsWaitingOn
    },
  ): PieceRow {
    if (row.messageId === null || row.briefHandedOver === true || !TASK_IS_OPEN[row.state]) {
      return row
    }
    if (this.theServiceOf(row.owner) === null) return row
    const open = bounded?.pieces.filter((one) => TASK_IS_OPEN[one.state])
    const queued =
      bounded === undefined
        ? this.theQueueOf(row.owner)?.waiting.find((one) => one.piece === row.piece)
        : open?.find((one) => one.state === 'waiting' && one.piece === row.piece)
    if (queued === undefined) return row
    const active =
      bounded === undefined
        ? []
        : composeWhatEachPieceIsWaitingOn(
            (open ?? []).filter((one) => one.state !== 'waiting'),
            bounded.waits,
          )
    const stalledAt =
      bounded === undefined
        ? this.whenItsActivePieceStalled(row.owner)
        : active.length === 1 && active[0]?.state === 'stalled'
          ? active[0].stalledAt
          : null
    return {
      ...queued,
      queuedBehind:
        bounded === undefined
          ? (this.queuedAhead(row.piece, row.owner) ?? 0)
          : Math.max(0, open?.findIndex((one) => one.piece === row.piece) ?? 0),
      ...(stalledAt === null ? {} : { queueStalledAt: stalledAt }),
    }
  }

  /**
   * The last exchange said with `piece`: its holder's. ⛔ At a service, only for the piece it is on:
   * for any other, that exchange is another caller's, and nothing of this piece was received.
   */
  private theExchangeShownWith(piece: PieceRow): Exchange {
    return this.ownsTheExchangeShownWith(piece)
      ? this.deps.store.lastExchange(piece.owner)
      : { received: null, answer: null }
  }

  private ownsTheExchangeShownWith(piece: PieceRow): boolean {
    if (this.theServiceOf(piece.owner) === null) return true
    const active = this.theQueueOf(piece.owner)?.blocking
    return active?.length === 1 && active[0]?.piece === piece.piece
  }

  /** When the piece being worked on at `service` stalled, while it stays stalled; else `null`. */
  private whenItsActivePieceStalled(service: string): number | null {
    const unread = rowsUnreadOnce()
    const active = composeWhatEachPieceIsWaitingOn(
      this.deps.store
        .piecesOwnedBy(service, unread)
        .filter((one) => TASK_IS_OPEN[one.state] && one.state !== 'waiting'),
      this.oneWaitReadPerAnswer(unread),
    )
    if (unread.count > 0 || unread.ledgersSkipped > 0 || active.length !== 1) return null
    return active[0]?.state === 'stalled' ? active[0].stalledAt : null
  }

  /** Whether `piece` waits, queued, at a service: its brief has never been handed over. */
  private queuedAtAService(piece: PieceRow): boolean {
    return piece.state === 'waiting' && this.theServiceOf(piece.owner) !== null
  }

  /**
   * A person's delete of `conversation`, the service `identity`'s one: `going` before its records
   * are deleted (a write that fails throws), then `gone` once they are, or `kept` if they are not.
   */
  private theServiceConversationIs(
    identity: string,
    conversation: string,
    now: 'going' | 'gone' | 'kept',
  ): void {
    const read = this.profileExecution
    const entry = read.readable ? read.kept.profiles[identity] : undefined
    if (entry?.serviceConversation !== conversation) {
      if (now === 'going') throw new Error('this is not the conversation kept as the service’s')
      return
    }
    // ⛔ A service whose entry is unsettled, or which is starting another, keeps this one.
    if (
      now === 'going' &&
      (this.profileExecutionConflicts.includes(identity) || entry.reserved !== undefined)
    ) {
      throw new Error('what is kept about this service is unsettled')
    }
    if (now === 'going') {
      this.keepTheProfileEntry(identity, { ...entry, removing: conversation }, true)
    } else if (now === 'gone') {
      const { identityCreatedAt } = entry
      this.keepTheProfileEntry(identity, { kind: 'service', identityCreatedAt }, false)
    } else {
      this.keepTheProfileEntry(identity, entryWithout(entry, 'removing'), false)
    }
  }

  /** Complete pool membership for a physical delete tree, before anything is stopped. */
  private normalPoolsInTree(
    tree: readonly string[],
  ): readonly { identity: string; giver: string }[] {
    const read = this.profileExecution
    if (!read.readable) throw new Error('worker ownership is unreadable')
    const selected = new Set(tree)
    const affected: { identity: string; giver: string }[] = []
    const lineages = new Map<string, readonly string[]>()
    let left = 8192
    const lineage = (id: string): readonly string[] => {
      const known = lineages.get(id)
      if (known !== undefined) return known
      const ids = this.deps.store.workerLineage(id)
      left -= ids.length
      if (left < 0) throw new Error('worker ownership exceeds its reading bound')
      lineages.set(id, ids)
      return ids
    }
    for (const [identity, entry] of Object.entries(read.kept.profiles)) {
      for (const pool of entry.workerPools ?? []) {
        const ids = [...lineage(pool.giver)]
        for (const worker of pool.workers) {
          const { phase: bindingPhase } = worker
          if (
            bindingPhase === 'reserved' &&
            this.deps.store.recordedOne(worker.conversation) === null
          ) {
            if (this.slots.has(worker.conversation) || this.startsInFlight.has(worker.conversation))
              throw new Error('a worker is still starting')
            continue
          }
          ids.push(...lineage(worker.conversation))
        }
        if (!ids.some((id) => selected.has(id))) continue
        if (ids.some((id) => !selected.has(id))) {
          throw new Error(
            'This conversation shares workers with another conversation. Archive it instead.',
          )
        }
        if (this.profileExecutionConflicts.includes(identity) || pool.removing === true) {
          throw new Error('worker ownership is unsettled')
        }
        affected.push({ identity, giver: pool.giver })
      }
    }
    return affected
  }

  /** All affected pools are journalled in one owned-file write before their records can go. */
  private markNormalPoolsRemoving(pools: readonly { identity: string; giver: string }[]): void {
    if (pools.length === 0) return
    const read = this.profileExecution
    if (!read.readable || this.deps.profileExecution?.owned !== true)
      throw new Error('worker ownership cannot be written')
    const profiles = { ...read.kept.profiles }
    for (const { identity, giver } of pools) {
      const entry = profiles[identity]
      if (entry === undefined) throw new Error('worker ownership changed')
      const pool = entry.workerPools?.find((one) => one.giver === giver)
      if (pool === undefined || pool.removing === true) throw new Error('worker ownership changed')
      profiles[identity] = {
        ...entry,
        workerPools: entry.workerPools!.map((one) =>
          one.giver === giver ? { ...one, removing: true } : one,
        ),
      }
    }
    const kept = { ...read.kept, profiles }
    this.deps.profileExecution.write(kept)
    this.profileExecution = { readable: true, kept }
  }

  /**
   * Before an identity's row goes, its kept entry is marked retired, so the entry outlives no
   * identity, even one made again at the same moment. ⛔ Where what is kept can't be read or
   * changed, the identity stays. Answers the entry as it was, or `null` for none.
   */
  private retireTheEntryOf(identity: string): ProfileExecution | null {
    const read = this.profileExecution
    if (!read.readable) {
      console.warn(
        `runtime host did not remove ${identity}, since the services list can’t be read (${read.why})`,
      )
      throw new Error(NOT_REMOVED_UNREADABLE)
    }
    const entry = read.kept.profiles[identity]
    if (entry === undefined) return null
    if (this.deps.profileExecution?.owned !== true) throw new Error(NOT_REMOVED_OPEN_TWICE)
    try {
      this.keepTheProfileEntry(identity, { ...entry, retired: true }, true)
    } catch (error) {
      console.warn(`runtime host did not remove ${identity}: ${errorMessage(error)}`)
      throw new Error(NOT_REMOVED_NOT_SAVED, { cause: error })
    }
    return entry
  }

  /**
   * After a removal: a retired entry goes with its identity, or is as it was if the identity stays.
   */
  private settleTheRetiredEntryOf(identity: string, was: ProfileExecution): void {
    try {
      const stays = this.deps.store.agentIdentities().some((one) => one.id === identity)
      this.keepTheProfileEntry(identity, stays ? was : null, false)
    } catch (error) {
      console.warn(`runtime host could not settle ${identity}’s kept entry: ${errorMessage(error)}`)
    }
  }

  /** What was kept of the starts and notices already made, taken as the host starts. */
  private takeTheKeptAttempts(): void {
    try {
      this.scheduleAttemptBook.hydrate()
    } catch (error) {
      console.warn(
        `runtime host could not read what it had done about scheduled jobs: ${errorMessage(error)}`,
      )
    }
  }

  private async keepItsAttempts(conversation: string, saved: Promise<void>): Promise<void> {
    try {
      await saved
    } catch (error) {
      console.warn(
        `runtime host could not keep what it did about ${conversation}'s jobs: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * **A start this app is about to make by itself, kept as made before it is made** — the starts its
   * plan asks for now and the runs they are for, written to the file first: unkept, a restart could
   * make the same start again. ⛔ It throws when it cannot be kept, and nothing is changed: no
   * start is made then. ⚑ What was kept before is held until the start registers
   * ({@link startsReserved}), so a start that fails puts it back ({@link letGoOfItsReservation}).
   */
  private async reserveItsStart(
    conversation: string,
    planned: PlannedWake,
    now: number,
    reserved?: ScheduleStartReservation,
  ): Promise<ScheduleStartReservation | null> {
    try {
      return await this.scheduleAttemptBook.reserveStart(
        conversation,
        planned.admission,
        planned.runs,
        now,
        reserved,
      )
    } catch (error) {
      throw new Error(
        `what this start is made for cannot be kept, so it is not made: ${errorMessage(error)}`,
        { cause: error },
      )
    }
  }

  /**
   * ⚑ **A start this app reserved was not made**: what was kept before it is put back, so the start
   * is asked for again. ⛔ Written first, and put back in memory only once written: if it cannot
   * be written, the start stays kept as made, in memory as on disk, and no second one is made for
   * it — the safe side; its jobs then wait for a start from elsewhere. ⛔ It never throws.
   */
  private async letGoOfItsReservation(
    conversation: string,
    reserved = this.startsReserved.get(conversation),
  ): Promise<void> {
    if (reserved === undefined) return
    if (this.startsReserved.get(conversation) === reserved) this.startsReserved.delete(conversation)
    try {
      await this.scheduleAttemptBook.releaseStart(conversation, reserved, this.now())
    } catch (error) {
      console.warn(
        `runtime host could not put back the start it reserved for ${conversation}, so it stays ` +
          `kept as made: ${errorMessage(error)}`,
      )
    }
  }

  private get scheduleStartAdmissionClosed(): boolean {
    return this.scheduleStartsClosed || this.launches.closed
  }

  /** Includes decisions made on the write acknowledgement, independent of provider completion. */
  private keepScheduleReservation<T>(result: Promise<T>): Promise<T> {
    this.scheduleReservationCompletions = Promise.allSettled([
      this.scheduleReservationCompletions,
      result,
    ]).then(() => undefined)
    return result
  }

  private async finishScheduleReservations(): Promise<void> {
    await this.scheduleReservationCompletions
    // Registration consumes its reservation. The ones still here never registered a life.
    await Promise.all(
      [...this.startsReserved].map(([id, reservation]) =>
        this.letGoOfItsReservation(id, reservation),
      ),
    )
  }

  /** What was kept of the starts made for conversations that are gone goes with them. */
  private async forgetTheirAttempts(conversations: readonly string[]): Promise<void> {
    try {
      await this.scheduleAttemptBook.forgetConversations(conversations)
    } catch (error) {
      console.warn(
        `runtime host could not forget what it did about deleted conversations' jobs: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * The Mac's calendar as the planner reads one — the zone every time this process says is read in
   * (`local-time.ts`) — built again only when the zone read is another.
   */
  private itsCalendar(): CalendarSource {
    const zone = theZoneReadNow()
    if (this.calendarRead === null || this.calendarRead.zone !== zone) {
      this.calendarRead = { zone, calendar: hostCalendar(zone) }
    }
    return this.calendarRead.calendar
  }

  /**
   * A conversation's scheduling evidence ({@link scheduleEvidence}): built from its ledger the first
   * time it is asked for, and kept in step from then on.
   */
  private itsEvidence(conversation: string): ScheduleEvidence {
    const held = this.scheduleEvidence.get(conversation)
    if (held !== undefined) {
      // Most recently used last, so the cap drops the one unread longest.
      this.scheduleEvidence.delete(conversation)
      this.scheduleEvidence.set(conversation, held)
      return held
    }
    const evidence = new ScheduleEvidence(conversation, () => THE_ONE_CLOCK_ERA)
    const read = this.deps.store.scheduleEvidenceRows(conversation)
    for (const row of read.rows) evidence.add(row)
    const unmarked = this.scheduleAttemptBook.resetUnmarkedAt(conversation)
    if (unmarked !== undefined) evidence.itsProviderWasResetAt(unmarked)
    if (read.cut) {
      evidence.itsHistoryIsCut()
      console.info(
        `runtime host: ${conversation} holds more scheduling history than is read — a job made ` +
          'before the rows read is known only from where it is still listed',
      )
    }
    this.scheduleEvidence.set(conversation, evidence)
    if (this.scheduleEvidence.size > SCHEDULES_HELD) {
      const oldest = this.scheduleEvidence.keys().next().value
      if (oldest !== undefined) this.scheduleEvidence.delete(oldest)
    }
    return evidence
  }

  /**
   * A row was written into a conversation's ledger: its evidence, if one is held, takes it. ⚑ One
   * not held is built from the ledger when it is next asked for, this row included.
   */
  private aScheduleRowWasKept(
    conversation: string,
    ordinal: number,
    event: { readonly type: string },
    at: number,
  ): void {
    const evidence = this.scheduleEvidence.get(conversation)
    if (evidence === undefined || !isScheduleEvidence(event.type, event)) return
    evidence.add({ ordinal, at, rowType: event.type, payload: event })
  }

  private planItsSchedule(conversation: string, now: number): ReceiptSchedulePlan | null {
    return this.schedulePlanning.planItsSchedule(conversation, now)
  }

  private theLevelItPlans(
    conversation: string,
    plan: ReceiptSchedulePlan,
    now: number,
    /**
     * For a stopped conversation, the run each of its repeating jobs is next started for, by job
     * id; `undefined` for one no start is owed for, which then has no time.
     */
    itsRuns: ReadonlyMap<string, number | undefined> = new Map(),
    /** The jobs this app does not start the conversation for, by job id, and why. */
    notStarted: ReadonlyMap<string, NotStartedBecause> = new Map(),
  ): ScheduleLevel {
    return this.schedulePlanning.theLevelItPlans(conversation, plan, now, itsRuns, notStarted)
  }

  private settleWhatItSaw(conversation: string, plan: ReceiptSchedulePlan, now: number): boolean {
    return this.schedulePlanning.settleWhatItSaw(conversation, plan, now)
  }

  private planItsWake(
    conversation: string,
    now: number,
    /** The level it was last known to hold: what is said of its jobs when its plan cannot be. */
    lastKnown: ScheduleLevel | undefined = this.wakeUps.get(conversation)?.level,
  ): PlannedWake | null {
    return this.schedulePlanning.planItsWake(conversation, now, lastKnown)
  }

  private whatItsJobsAreOwed(
    conversation: string,
    plan: ReceiptSchedulePlan,
    now: number,
  ): OwedToItsJobs {
    return this.schedulePlanning.whatItsJobsAreOwed(conversation, plan, now)
  }

  /**
   * 🔴 **D-029 · R1 — the launch's wake-ups**: one for each stopped conversation whose newest level
   * in the ledger holds a job (`SessionStore.newestScheduleLevels`). ⛔ Not one another live host
   * runs. ⚑ A read that fails arms none, and says so; one conversation that cannot be armed costs
   * its own wake-up (R8). ⚠️ Arming one marks nothing: at launch a window's list read derives each
   * state afresh.
   */
  private armTheWakeUpsTheLedgerHolds(
    elsewhere: ReadonlySet<string>,
    levels: ScheduleLevelsAtTheLaunch | null,
  ): void {
    if (levels === null) return
    for (const { conversation } of levels) {
      if (elsewhere.has(conversation)) continue
      try {
        const current = this.deps.store.newestScheduleLevel(conversation)
        if (current === null) continue
        this.armItsWakeUp(
          conversation,
          Promise.resolve(),
          NEWER_WORDS_ABOUT_ITS_JOBS,
          current.level,
          current.notStartedSaid ?? {},
        )
      } catch (error) {
        console.warn(`runtime host could not arm ${conversation}'s wake-up: ${errorMessage(error)}`)
      }
    }
  }

  /**
   * 🔴 **D-031 · the Mac's time zone moved, so every wake-up waiting for a job's time is planned
   * again** — a job's time is placed on the calendar it was made under, and a stopped
   * conversation's next start runs a fresh provider, which reads the zone at that moment. ⛔ **Not
   * one whose start is already owed** — its time come, or its start failed and is tried again: that
   * start is owed in any zone, and plans its jobs again as it begins ({@link judgeItsWakeUpAgain}).
   * ⚑ Each is marked, and every running conversation that holds jobs has them read again on the new
   * calendar, so the time its state says is the new zone's. ⛔ **It never throws** — main's watch on
   * the zone calls it.
   */
  placeTheWakeUpsAgain(): void {
    const now = this.now()
    for (const [conversation, wakeUp] of [...this.wakeUps]) {
      if (wakeUp.failed === 0 && wakeUp.startAt > now) {
        try {
          this.armItsWakeUp(conversation, wakeUp.lastLifeEnded)
        } catch (error) {
          console.warn(
            `runtime host could not arm ${conversation}'s wake-up: ${errorMessage(error)}`,
          )
        }
      }
      this.stateMayHaveMoved(conversation)
    }
    for (const [conversation, slot] of this.slots) {
      const session = slot.session
      if (session === null || session === undefined || !scheduleHeld(session.scheduled)) continue
      // ⚑ A running conversation's jobs are read again on the new calendar, and the level it holds
      // says their new times.
      try {
        const said = this.sayWhatIsScheduled(session, now, null)
        if (said !== null && this.aWindowSeesIt(session)) this.emit(session, said)
      } catch (error) {
        console.warn(
          `runtime host could not read ${conversation}'s jobs in the new zone: ${errorMessage(error)}`,
        )
      }
      this.stateMayHaveMoved(conversation)
    }
  }

  /**
   * 🔴 **D-029 · R1 · R4 — a stop takes its jobs with it, so it arms their wake-up**, from what its
   * ledger holds, to start once its provider has gone ({@link HostedSession.terminated}).
   * ⛔ **No loop**: a start already made for a job is not made again while nothing about the job
   * changed ({@link planItsWake}), so a life woken for its jobs that stops before its provider
   * stated any level is not woken for them again. ⛔ Nor during a quit: the next launch reads the
   * ledger. ⛔ **It never throws** — it runs inside the teardown.
   */
  private armItsWakeUpAtItsStop(session: HostedSession): void {
    if (this.launches.closed) return
    // ⚑ One that holds no job may still have a word owed of one a start did not bring back; one
    // nothing was ever planned for has neither.
    if (!scheduleHeld(session.scheduled) && !this.scheduleEvidence.has(session.id)) return
    try {
      this.armItsWakeUp(
        session.id,
        Promise.resolve(session.terminated),
        undefined,
        session.scheduled,
      )
    } catch (error) {
      console.warn(`runtime host could not arm ${session.id}'s wake-up: ${errorMessage(error)}`)
    }
  }

  /**
   * 🔴 **D-029 · a stopped conversation that holds jobs gets its wake-up** (R1) — at launch
   * ({@link armTheWakeUpsTheLedgerHolds}) and at every stop ({@link armItsWakeUpAtItsStop}); any
   * earlier one goes.
   *
   * ⚑ **Its plan decides it** ({@link planItsWake}), from the receipts of its scheduling calls and
   * the levels its provider stated: the jobs the plan lists are the wake-up's level, and its timer
   * starts it in time for the soonest start the plan asks for — just before a job whose time is
   * known, at once for one whose time is not, and never twice for the same unchanged job.
   * ⚑ **R2 — a job whose time passed, or that went, while it was stopped is told, never fired**:
   * the words are held in its LEDGER first ({@link tellItOfItsJobs}) and it is started at once — a
   * start sends them first. ⚑ **A job this app does not start it for is said, never left silent**:
   * to the conversation, in words held for its next start, which this app does not make for them;
   * and on the job's own row of a level written into its ledger
   * ({@link sayWhatItIsNotStartedFor}).
   *
   * ⛔ **No dep, no wake-up** — D-018's rule for its countdown, one act over: a host nobody listens to
   * starts nothing on its own. ⛔ Nor during a quit, nor for a conversation no delivery can start.
   */
  private armItsWakeUp(
    conversation: string,
    lastLifeEnded: Promise<unknown>,
    /**
     * Why words an earlier arm held about its jobs end as these take their place; the launch's and
     * the archive's say so in their own words.
     */
    earlierWordsEndBecause: string = NEWER_WORDS_ABOUT_ITS_JOBS_NOW,
    /** The level it was last known to hold ({@link planItsWake}). */
    lastKnown: ScheduleLevel | undefined = this.wakeUps.get(conversation)?.level,
    /**
     * What the newest level in its ledger says it is not started for, where that was read
     * ({@link sayWhatItIsNotStartedFor}).
     */
    itsLedgerSays: Readonly<Record<string, NotStartedBecause>> | undefined = undefined,
  ): void {
    this.forgetItsWakeUp(conversation)
    if (this.deps.statesMoved === undefined || this.launches.closed) return
    // An archived conversation's schedule doesn't wake it.
    if (this.keptStopped(conversation)) return
    if (this.startable(conversation) === null) return
    const now = this.now()
    const planned = this.planItsWake(conversation, now, lastKnown)
    if (planned === null) return
    const { plan, admission, runs, words, startAt, level } = planned
    this.tellItOfItsJobs(conversation, words, now, earlierWordsEndBecause)
    // ⚑ Kept as told once a start sends them, whoever makes it; none now leaves what was held.
    if (words.length > 0) {
      this.wordsHeld.set(
        conversation,
        words.map((word) => dealtWith(word, true)),
      )
    }
    this.sayWhatItIsNotStartedFor(conversation, level, now, itsLedgerSays)
    if (startAt === null) return
    const wakeUp: WakeUp = {
      level,
      admission,
      runs,
      holdFor: heldUntil(plan, this.itsCalendar(), now, WAKE_LEAD_MS, WAKE_BRIEF_HOLD_MS),
      startAt,
      forATimeAhead: startAt > now,
      failed: 0,
      waitingForItsKey: null,
      timer: null,
      lastLifeEnded,
    }
    this.wakeUps.set(conversation, wakeUp)
    this.setItsWakeUpTimer(conversation, wakeUp, startAt - now)
  }

  /**
   * ⚑ **D-029 · R2 — what a plan has to tell a conversation of its jobs, held for its next start**
   * ({@link holdUntilItStarts}), one turn from this app ({@link scheduleNoticesText}). ⚑ Words an
   * earlier plan held and no start sent end first, where a reason is given, so it is told once, in
   * words true now. ⚑ Nothing to tell, nothing held, and what was held before stays.
   */
  private tellItOfItsJobs(
    conversation: string,
    words: readonly WordOwed[],
    now: number,
    /** Why the words an earlier plan held end first; `null` leaves them, and these are added. */
    earlierWordsEndBecause: string | null,
  ): void {
    if (words.length === 0) return
    const evidence = this.itsEvidence(conversation)
    const about = words.map((word): NoticeAboutAJob => {
      const prompt =
        word.prompt ?? (word.job === undefined ? undefined : evidence.askedBy(word.job).prompt)
      return { reason: word.reason, dueAt: word.dueAt, ...(prompt === undefined ? {} : { prompt }) }
    })
    const text = scheduleNoticesText(about, now)
    // ⚑ The very words it holds already stay as they are: words no start is made for are owed at
    // every plan until one is, and are held once.
    if (this.holdsTheseWordsOfItsJobs(conversation, text)) return
    if (earlierWordsEndBecause !== null) {
      this.letGoOfItsMissedJobs(conversation, earlierWordsEndBecause)
    }
    this.holdUntilItStarts(conversation, text, { appNotice: 'a-scheduled-job-that-will-not-run' })
  }

  /** Whether exactly these words about its jobs wait for its next start. ⛔ It never throws. */
  private holdsTheseWordsOfItsJobs(conversation: string, text: string): boolean {
    try {
      return this.deps.store
        .messagesWaitingIn(conversation)
        .some(
          (row) =>
            row.authorship.appNotice === 'a-scheduled-job-that-will-not-run' && row.text === text,
        )
    } catch (error) {
      console.warn(
        `runtime host could not read what waited for ${conversation}: ${errorMessage(error)}`,
      )
      return false
    }
  }

  /**
   * 🔴 **D-029 · a stopped conversation's wake-up, planned again as a start begins** — whoever
   * starts it ({@link resumeSession}): its timer may run late (a Mac asleep, a retry, the last life
   * slow to go) and a message or a person may start it first, so a one-shot whose time passed since
   * it was armed is told now, and the level this start is seeded with is the plan's now
   * ({@link register}). ⚑ Answers whether that plan, made now, asks for a start now: a start this
   * app makes by itself goes on only if it does — and is kept as made from this plan
   * ({@link reserveItsStart}) — and anybody else's goes on either way. ⚑ With no
   * wake-up there is nothing to judge, and the answer is yes. ⛔ **It never throws** — a start
   * follows it.
   */
  private judgeItsWakeUpAgain(conversation: string): boolean | Promise<boolean> {
    if (this.scheduleStartAdmissionClosed) return false
    const wakeUp = this.wakeUps.get(conversation)
    if (wakeUp === undefined) return true
    try {
      const now = this.now()
      const planned = this.planItsWake(conversation, now)
      if (planned === null) return false
      // ⚑ Only what this plan adds is told now: what is already held waits for this start.
      const held = this.wordsHeld.get(conversation) ?? []
      const heldIds = new Set(held.map((one) => one.id))
      const fresh = planned.words.filter((one) => !heldIds.has(one.id))
      this.tellItOfItsJobs(conversation, fresh, now, null)
      if (fresh.length > 0) {
        this.wordsHeld.set(conversation, [...held, ...fresh.map((word) => dealtWith(word, true))])
      }
      wakeUp.level = planned.level
      wakeUp.admission = planned.admission
      wakeUp.runs = planned.runs
      wakeUp.holdFor = heldUntil(
        planned.plan,
        this.itsCalendar(),
        now,
        WAKE_LEAD_MS,
        WAKE_BRIEF_HOLD_MS,
      )
      const asksNow = planned.startAt !== null && planned.startAt <= now
      // ⛔ A start of this app's own is made on this plan, so what this plan asks of it is what is
      // kept as made: the reservation is written again from it, and a write that fails is no
      // start (it throws, and the answer is no).
      const reserved = this.startsReserved.get(conversation)
      if (asksNow && reserved !== undefined) {
        return this.keepScheduleReservation(
          this.reserveItsStart(conversation, planned, now, reserved).then(
            async (renewed) => {
              if (renewed === null) return false
              if (
                this.scheduleStartAdmissionClosed ||
                this.wakeUps.get(conversation) !== wakeUp ||
                this.startsReserved.get(conversation) !== reserved
              ) {
                await this.letGoOfItsReservation(conversation, renewed)
                return false
              }
              this.startsReserved.set(conversation, renewed)
              return true
            },
            (error: unknown) => {
              this.warnOfWakeRejudgmentFailure(conversation, error)
              return false
            },
          ),
        )
      }
      return asksNow
    } catch (error) {
      this.warnOfWakeRejudgmentFailure(conversation, error)
      return false
    }
  }

  private warnOfWakeRejudgmentFailure(conversation: string, error: unknown): void {
    console.warn(
      `runtime host could not judge ${conversation}'s wake-up again: ${errorMessage(error)}`,
    )
  }

  /**
   * 🔴 **A start was made for a stopped conversation's jobs: what it was made for is kept**
   * ({@link scheduleAttemptBook}) — the starts its plan asked for whose time had come
   * and the runs of its repeating jobs it was made in time for, so
   * none is made again by a later stop or a restart. ⚑ Whoever made the start: a wake-up's own, or
   * a message's that got there first. ⛔ **Not the words it carries**: those are kept as told once
   * they are sent ({@link theWordsAboutItsJobsWereSent}), so a life that dies before taking them
   * leaves them owed. ⛔ **It never throws** — it runs as a life registers.
   */
  private itsStartWasMade(conversation: string, wakeUp: WakeUp | undefined): void {
    try {
      // ⚑ A start this app made by itself was kept as made before it was made.
      const reserved = this.startsReserved.delete(conversation)
      if (wakeUp === undefined || reserved) return
      const now = this.now()
      void this.keepItsAttempts(
        conversation,
        this.scheduleAttemptBook.recordExternalStart(
          conversation,
          wakeUp.admission,
          wakeUp.runs,
          now,
        ),
      )
    } catch (error) {
      console.warn(
        `runtime host could not note ${conversation}'s start for its jobs: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * 🔴 **This app's words about a conversation's jobs were sent to its provider: they are kept as
   * told** ({@link wordsHeld}), so no later plan owes them again. ⚑ Only here, where the words are
   * taken: a life that dies after it came up and before it took them leaves them owed, and the next
   * launch holds them again. ⚠️ A crash between this send and this write tells them twice, which is
   * the side a word that must not be lost errs on. ⛔ **It never throws** — it runs as a turn begins.
   */
  private async theWordsAboutItsJobsWereSent(conversation: string): Promise<void> {
    try {
      const words = this.wordsHeld.get(conversation) ?? []
      this.wordsHeld.delete(conversation)
      if (words.length === 0) return
      return this.keepItsAttempts(
        conversation,
        this.scheduleAttemptBook.recordTold(conversation, words, this.now()),
      )
    } catch (error) {
      console.warn(
        `runtime host could not note that ${conversation} was told of its jobs: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * ⚑ **D-029 · its timer** — at its start, or after {@link WAKE_CHECK_MS} at the most, when the
   * clock is read again. ⛔ Never the reason this process stays alive ({@link countTheIdleMinutes}'
   * idiom).
   */
  private setItsWakeUpTimer(conversation: string, wakeUp: WakeUp, wait: number): void {
    const timer = setTimeout(
      () => this.itsTimeCame(conversation, wakeUp),
      Math.min(Math.max(wait, 0), WAKE_CHECK_MS),
    )
    if (typeof timer.unref === 'function') timer.unref()
    wakeUp.timer = timer
  }

  /**
   * Whether the newest read of a provider's saved key, in this process, could not read it — the
   * Providers card's own fact ({@link ApiKeys.status}), which opens no key.
   */
  private itsSavedKeyCannotBeRead(provider: Provider): boolean {
    try {
      return this.deps.apiKeys?.status(provider).readState === 'unreadable'
    } catch {
      return false
    }
  }

  /**
   * ⚑ **A wake-up whose start its provider's saved key stopped** waits, with no timer, until that
   * key is saved again or removed ({@link letTheWakeUpsWaitingForItsKeyGo}), or the person starts
   * the conversation themselves, which goes as ever. ⚑ So a key that cannot be read is read once
   * a launch for every start of this app's own, not once a retry for each. ⚑ Nothing new is said:
   * the Providers card already says the key cannot be read.
   */
  private waitForItsKey(
    conversation: string,
    wakeUp: WakeUp,
    provider: Provider,
    error: unknown,
  ): void {
    if (wakeUp.timer !== null) clearTimeout(wakeUp.timer)
    wakeUp.timer = null
    wakeUp.waitingForItsKey = provider
    console.warn(
      `runtime host: ${conversation}'s start for its scheduled jobs waits until its saved ` +
        `${provider} key is saved again or removed` +
        (error === null ? '' : `: ${errorMessage(error)}`),
    )
  }

  /** ⚑ A provider's saved key changed: the wake-ups that waited for it are started as owed. */
  private letTheWakeUpsWaitingForItsKeyGo(provider: Provider): void {
    for (const [conversation, wakeUp] of this.wakeUps) {
      if (wakeUp.waitingForItsKey !== provider) continue
      wakeUp.waitingForItsKey = null
      wakeUp.failed = 0
      wakeUp.startAt = this.now()
      this.setItsWakeUpTimer(conversation, wakeUp, 0)
    }
  }

  /** ⚑ **D-029 · its wake-up goes**, and its timer and its place in the line with it. */
  private forgetItsWakeUp(conversation: string): void {
    const wakeUp = this.wakeUps.get(conversation)
    if (wakeUp === undefined) return
    if (wakeUp.timer !== null) clearTimeout(wakeUp.timer)
    this.wakeUps.delete(conversation)
    if (this.wakeUpsDue.get(conversation) === wakeUp) this.wakeUpsDue.delete(conversation)
  }

  /**
   * ⚑ **A wake-up's timer ran**: not due yet, the clock is read again; due, its start waits its
   * turn ({@link wakeUpsDue}) in the one line every start this app makes by itself waits in
   * ({@link restartWakes}): one at a time, each {@link RESTART_WAKE_GAP_MS} after the one before it
   * ended, so many due together never reach their providers at once. ⛔ It never throws — it runs
   * from a timer.
   */
  private itsTimeCame(conversation: string, wakeUp: WakeUp): void {
    wakeUp.timer = null
    if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) return
    const wait = wakeUp.startAt - this.now()
    if (wait > 0) {
      this.setItsWakeUpTimer(conversation, wakeUp, wait)
      return
    }
    this.wakeUpsDue.set(conversation, wakeUp)
    this.takeATurnInTheLine()
  }

  /** The wake-up due that goes next: one armed for a time ahead first, then the one due soonest. */
  private theNextWakeUpDue(): [string, WakeUp] | undefined {
    return [...this.wakeUpsDue].sort(
      ([, a], [, b]) => Number(b.forATimeAhead) - Number(a.forATimeAhead) || a.startAt - b.startAt,
    )[0]
  }

  /**
   * ⚑ **One turn in the line for the wake-ups due**, taken while any waits and none holds one: at
   * its turn, after the gap, the one that goes is one armed for a time ahead before one due at
   * once — a run is kept on time though a launch made many starts due — and then the one due
   * soonest. ⚑ Starts due at once are spaced wider ({@link AT_ONCE_START_GAPS}): a launch can owe
   * one to every stopped conversation that holds a job. ⛔ It never throws.
   */
  private takeATurnInTheLine(): void {
    if (this.aWakeUpHoldsATurn || this.wakeUpsDue.size === 0) return
    this.aWakeUpHoldsATurn = true
    this.restartWakes = this.restartWakes
      .then(async () => {
        // ⚑ The gap is between starts: the first in the line goes at once. ⚑ One due at once waits
        // out {@link AT_ONCE_START_GAPS} gaps, and is looked at again after each: one armed for a
        // time ahead that came due meanwhile goes before it.
        let next = this.theNextWakeUpDue()
        while (next !== undefined) {
          const gaps = next[1].forATimeAhead ? 1 : AT_ONCE_START_GAPS
          const wait = this.lastPacedStart + gaps * this.startGapMs - performance.now()
          if (wait <= 0) break
          const pause = Math.min(wait, this.startGapMs)
          await new Promise<void>((resolve) => {
            const gap = setTimeout(resolve, pause)
            gap.unref?.()
          })
          next = this.theNextWakeUpDue()
        }
        if (next === undefined) return
        const [conversation, wakeUp] = next
        this.wakeUpsDue.delete(conversation)
        if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) return
        await this.wakeItUp(conversation, wakeUp)
        this.lastPacedStart = performance.now()
      })
      .catch((error: unknown) => {
        console.warn(
          `runtime host could not start a conversation for its scheduled jobs: ${errorMessage(error)}`,
        )
      })
      .finally(() => {
        this.aWakeUpHoldsATurn = false
        this.takeATurnInTheLine()
      })
  }

  /**
   * 🔴 **D-029 · a wake-up's turn in the line came: start the conversation, if it still needs it** —
   * through D-017's one start ({@link ensureRunning}), with no message and no window, claimable
   * (R5), on the model as recorded. ⚑ Its provider resumes the session and restores its own jobs.
   *
   *  - ⛔ **its jobs cannot be planned now** — no start is made on what was read before: it counts
   *    as a start that failed, and is tried again;
   *  - ⛔ **the start cannot be kept as made before it is made** ({@link reserveItsStart}) — no
   *    start is made that the next launch could not know of: it counts as a start that failed, and
   *    is tried again; ⚑ and a start that fails after it was kept is put back
   *    ({@link letGoOfItsReservation});
   *  - ⚑ **its plan asks no start any more** — a job cancelled, or its start made, while it waited:
   *    the wake-up goes;
   *  - ⚑ **its plan asks only for a later start** — its timer ran late, and the run it was armed
   *    for has gone: it is armed again, for that start;
   *  - ⚑ **running, or starting** — it holds its own jobs: that start takes the wake-up
   *    ({@link register}) and its stop arms the next; looked at again, in case that start fails;
   *  - ⛔ **replaced, or no longer one a delivery can start** — the wake-up goes;
   *  - ⚠️ **its last life's provider not gone** — waited for as long as a close drains, and no longer:
   *    a start it still refuses fails, and is tried again;
   *  - ⚠️ **a start that fails** — {@link itsStartFailed}.
   *
   * ⛔ **It never throws** — it runs from the line. ⛔ A wake-up a later arm or a start replaced says
   * nothing, and neither does any once a quit has begun.
   */
  private async wakeItUp(conversation: string, wakeUp: WakeUp): Promise<void> {
    if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) return
    try {
      if (this.slots.has(conversation) || this.startsInFlight.has(conversation)) {
        this.setItsWakeUpTimer(conversation, wakeUp, WAKE_CHECK_MS)
        return
      }
      const startable = this.startable(conversation)
      if (startable === null) {
        this.forgetItsWakeUp(conversation)
        this.stateMayHaveMoved(conversation)
        return
      }
      // 🔴 **F074 — at its provider's usage limit, the wake-up waits for the reset.**
      const until = this.theResetItWaitsFor(
        startable.provider,
        this.limitAccountOf(conversation, this.now()),
      )
      if (until !== null) {
        this.setItsWakeUpTimer(conversation, wakeUp, until - this.now() + this.afterALimitResetsMs)
        return
      }
      // ⛔ A saved key a start already could not read is not read again for a start of this app's
      // own: it waits for the key to change ({@link waitForItsKey}).
      if (this.itsSavedKeyCannotBeRead(startable.provider)) {
        this.waitForItsKey(conversation, wakeUp, startable.provider, null)
        return
      }
      // ⚠️ The launch registry refuses the id until its last life's provider has gone.
      await settledWithin(wakeUp.lastLifeEnded, this.closeDrainTimeoutMs)
      if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) return
      if (this.slots.has(conversation) || this.startsInFlight.has(conversation)) {
        this.setItsWakeUpTimer(conversation, wakeUp, WAKE_CHECK_MS)
        return
      }
      // ⚑ Planned again now: what it waited for may have been cancelled, or told, meanwhile.
      const now = this.now()
      const planned = this.planItsWake(conversation, now)
      // ⛔ No plan, no start of this app's own: what it was armed for may be gone. Tried again.
      if (planned === null) throw new Error('its scheduled jobs could not be planned')
      if (planned.startAt === null) {
        this.forgetItsWakeUp(conversation)
        this.stateMayHaveMoved(conversation)
        return
      }
      // ⚑ Its timer ran late, and the start its plan asks for now is a later one: armed for that.
      if (planned.startAt > now) {
        this.armItsWakeUp(conversation, wakeUp.lastLifeEnded, undefined, wakeUp.level)
        this.stateMayHaveMoved(conversation)
        return
      }
      wakeUp.admission = planned.admission
      wakeUp.runs = planned.runs
      try {
        const start = await this.keepScheduleReservation(
          this.reserveItsStart(conversation, planned, now).then(async (acquired) => {
            if (acquired === null) return
            let stillOwed: boolean
            try {
              stillOwed =
                !this.scheduleStartAdmissionClosed &&
                this.wakeUps.get(conversation) === wakeUp &&
                !this.keptStopped(conversation) &&
                this.startable(conversation) !== null &&
                !this.startsInFlight.has(conversation)
            } catch (error) {
              await this.letGoOfItsReservation(conversation, acquired)
              throw error
            }
            if (!stillOwed) {
              await this.letGoOfItsReservation(conversation, acquired)
              if (
                !this.scheduleStartAdmissionClosed &&
                this.wakeUps.get(conversation) === wakeUp &&
                !this.keptStopped(conversation)
              )
                this.setItsWakeUpTimer(conversation, wakeUp, WAKE_CHECK_MS)
              return
            }
            this.startsReserved.set(conversation, acquired)
            console.info(`runtime host: starting ${conversation} for its scheduled jobs`)
            this.wakingForItsJobs.add(conversation)
            // Pass the provider promise out without making it part of the reservation completion.
            return { running: this.ensureRunning(conversation, null) }
          }),
        )
        if (start !== undefined) await start.running
      } finally {
        this.wakingForItsJobs.delete(conversation)
      }
    } catch (error) {
      if (!this.scheduleStartAdmissionClosed)
        await this.keepScheduleReservation(this.letGoOfItsReservation(conversation))
      this.itsStartFailed(conversation, wakeUp, error)
    }
  }

  /**
   * 🔴 **D-029 · a wake-up's start failed** — R1's *started in time* still holds, so the word and the
   * timer stay together:
   *
   *  - **it can never be reopened** — the wake-up goes, and so do the words it held
   *    ({@link letGoOfItsMissedJobs});
   *  - ⚑ **nothing scheduled is left** — the wake-up goes: what it was told waits in its ledger for
   *    its next start;
   *  - ⛔ **its provider's saved key could not be read** — it waits for that key to change, with no
   *    timer ({@link waitForItsKey});
   *  - ⚑ **otherwise it is tried again**, {@link WAKE_CHECK_MS} on, twice as long after each failure,
   *    up to {@link WAKE_RETRY_MAX_MS}; ⚑ that start judges its jobs again, so one that passed
   *    meanwhile is told, never promised ({@link judgeItsWakeUpAgain}).
   *
   * ⛔ A wake-up a later arm or a start replaced, and any once a quit has begun, is only warned about.
   */
  private itsStartFailed(conversation: string, wakeUp: WakeUp, error: unknown): void {
    if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) {
      console.warn(
        `runtime host could not start ${conversation} for its scheduled jobs: ${errorMessage(error)}`,
      )
      return
    }
    if (itCanNeverBeReopened(error)) {
      console.warn(
        `runtime host: ${conversation} can never be reopened, so nothing starts it for its ` +
          `scheduled jobs: ${errorMessage(error)}`,
      )
      this.forgetItsWakeUp(conversation)
      const missing = theProviderLostIt(error)
      const endedANotice = this.letGoOfItsMissedJobs(
        conversation,
        missing ? IT_COULD_NOT_WAKE : ITS_JOB_MESSAGES_WERE_NOT_DELIVERED,
      )
      if (missing && !endedANotice) this.recordItsMissingSessionWake(conversation)
      this.wordsHeld.delete(conversation)
      this.stallWhatItsJobWouldHaveDriven(conversation)
      this.stateMayHaveMoved(conversation)
      return
    }
    if (!scheduleHeld(wakeUp.level)) {
      console.warn(
        `runtime host could not start ${conversation} to tell it of its scheduled jobs — the ` +
          `words go at its next start: ${errorMessage(error)}`,
      )
      this.forgetItsWakeUp(conversation)
      this.stateMayHaveMoved(conversation)
      return
    }
    // Refused because its saved key can't be used: it waits for the key to be saved again, removed
    // or moved, rather than failing again on a timer.
    const provider = this.startable(conversation)?.provider
    if (provider !== undefined && this.itsSavedKeyCannotBeRead(provider)) {
      this.waitForItsKey(conversation, wakeUp, provider, error)
      return
    }
    wakeUp.failed += 1
    const wait = Math.min(WAKE_CHECK_MS * 2 ** (wakeUp.failed - 1), WAKE_RETRY_MAX_MS)
    wakeUp.startAt = this.now() + wait
    console.warn(
      `runtime host could not start ${conversation} for its scheduled jobs, and tries again in ` +
        `${wait}ms: ${errorMessage(error)}`,
    )
    this.setItsWakeUpTimer(conversation, wakeUp, wait)
  }

  /**
   * ⚑ **D-029 · the words a start would have told it of its jobs, ended** — for a conversation that
   * can never be reopened: no start will send them, and no recorded stand-in scheduled those jobs
   * ({@link handWhatItHeldTo}); and at a launch that tells its jobs
   * again ({@link armItsWakeUp}). ⚑ Each is ended in its ledger, `abandoned`, with the sentence that
   * says why. ⛔ **It never throws** — a warn is the trace, and what it could not read stays held.
   */
  private letGoOfItsMissedJobs(
    conversation: string,
    why: string,
    notice: AppNotice = 'a-scheduled-job-that-will-not-run',
  ): boolean {
    let open: readonly WaitingMessage[]
    try {
      open = this.deps.store.messagesWaitingIn(conversation)
    } catch (error) {
      console.warn(
        `runtime host could not read what waited for ${conversation}: ${errorMessage(error)}`,
      )
      return false
    }
    const ended = new Set<string>()
    for (const row of open) {
      if (row.authorship.appNotice !== notice) continue
      this.appendIntoItsLedger(conversation, {
        type: 'message_unqueued',
        messageId: row.messageId,
        reason: 'abandoned',
        detail: why,
        text: row.text,
        ...row.authorship,
      })
      ended.add(row.messageId)
    }
    if (ended.size === 0) return false
    const left = (this.heldAtAStop.get(conversation) ?? []).filter((one) => !ended.has(one.id))
    if (left.length > 0) this.heldAtAStop.set(conversation, left)
    else this.heldAtAStop.delete(conversation)
    this.theWorldMoved('work')
    return true
  }

  private tellGiverOfItsUnstartedBrief(
    holder: string,
    brief: Pick<WaitingMessage, 'kind' | 'piece' | 'rebrief'>,
    briefId: string,
    failure:
      'missing-session' | 'handoff-unconfirmed' | 'start-unconfirmed' | 'restart-unconfirmed',
  ): void {
    if (this.launches.closed || brief.kind !== 'work' || brief.rebrief === true) return
    const pieceId = brief.piece
    if (pieceId === undefined) return
    const noticeId = `give-start-${briefId}`
    const appNotice = 'a-given-brief-could-not-start'
    try {
      const given = this.deps.store.workById(pieceId)
      if (given === null || given.owner !== holder || given.givenBy === null) return
      const target = this.theOneInItsPlace(given.givenBy)
      const name = this.nameByItsWork(holder)
      const subject = `task ${given.label} in ${name}`
      const unconfirmed = `Startup or brief delivery is still unconfirmed for ${subject}.`
      const text = {
        'missing-session': `Task ${given.label} in ${name} could not start because its provider session file is missing. To continue, give the work to a new conversation and point it at the original record.`,
        'handoff-unconfirmed': `The provider did not confirm receiving the brief for ${subject}. Check that conversation before giving the work again.`,
        'start-unconfirmed': unconfirmed,
        'restart-unconfirmed': `${unconfirmed} The app cannot tell whether the earlier Give result reached you.`,
      }[failure]
      this.holdUntilItStarts(
        target,
        text,
        { appNotice, aboutPiece: { piece: pieceId, label: given.label } },
        'notice',
        (where) => {
          if (where === 'its-ledger')
            void this.wakeReconciliationRecipient(
              target,
              () =>
                this.givenBriefNoticeStillGoes(pieceId, noticeId) &&
                this.deps.store.queuedPromptProgress(target, noticeId, appNotice) === 'pending',
            )
        },
        noticeId,
      )
    } catch (error) {
      console.warn(`runtime host could not tell the giver of ${pieceId}: ${errorMessage(error)}`)
    }
  }

  private givenBriefNoticeStillGoes(pieceId: string, noticeId: string): boolean {
    const given = this.deps.store.workById(pieceId)
    if (given === null) return false
    const piece = this.deps.store.piecesOwnedBy(given.owner).find((one) => one.piece === pieceId)
    return (
      piece !== undefined &&
      TASK_IS_OPEN[piece.state] &&
      piece.messageId !== null &&
      noticeId === `give-start-${piece.messageId}` &&
      !piece.briefHandedOver &&
      piece.statusLine?.waiting !== true
    )
  }

  private recordItsMissingSessionWake(conversation: string): void {
    this.writeWhileNothingRunsIt(conversation, {
      type: 'error',
      message: IT_COULD_NOT_WAKE,
      fatal: false,
    })
  }

  /**
   * 🔴 **D-029 · R4 — a life started from its wake-up's level holds those jobs until its provider
   * states its own** ({@link register}) — and one its provider did not restore never fires, so no
   * turn ends to restate it. ⚑ **So once the time this app reads for the last of them has gone by,
   * and its provider has still stated nothing, the life holds none of them** ({@link heldUntil}),
   * and D-018 may count again. ⚠️ **A rule about how long this app keeps a life up on its own
   * reading, and no proof the jobs are gone**: a job its provider did bring back and has not run
   * yet may be stopped with the life. ⚠️ This writes no row and says nothing of the jobs: the
   * ledger still lists them, and the next stop plans them again. ⚠️ A fired job whose turn is
   * still running loses nothing: that turn's end restates the level. ⛔ Anything its provider
   * said of its jobs since ({@link HostedSession.providerSpokeOfItsJobs}), a life that ended or is
   * on its way out, and a quit end the watch; ⚑ the zone moving does not. ⚑ The clock is read again
   * every {@link WAKE_CHECK_MS} at most.
   */
  private letGoOfJobsItNeverRestored(session: HostedSession, until: number): void {
    const timer = setTimeout(
      () => {
        const slot = this.slots.get(session.id)
        if (this.launches.closed || slot?.session !== session || onItsWayOut(slot)) return
        if (session.providerSpokeOfItsJobs) return
        if (until > this.now()) {
          this.letGoOfJobsItNeverRestored(session, until)
          return
        }
        console.info(
          `runtime host: ${session.id}'s provider has said nothing of the jobs it was started for ` +
            'since they were due — it holds none of them now',
        )
        session.scheduled = NOTHING_SCHEDULED
        this.stateMayHaveMoved(session.id)
      },
      Math.min(Math.max(until - this.now(), 0), WAKE_CHECK_MS),
    )
    // ⛔ Never the reason this process stays alive ({@link countTheIdleMinutes}' idiom).
    if (typeof timer.unref === 'function') timer.unref()
  }

  /**
   * 🔴 **A conversation that stopped, or was replaced, moved the work it HOLDS** — announced `work`
   * by its ending (`689`, from `673` F-7) — the turn its stop interrupted and a handover it cut — and
   * by its replacement (`replaced_by`, D-017 · R10). ⚑ **D-033 · the pump's own read says a turn's
   * move as it lands** ({@link sayWhenItsWorkMoved}), so this may say it again; it stays for what no
   * row of the pump's follows — a stream that failed, a handover a stop cut. ⚑ A start moves no
   * piece (D-016c), so it announces none.
   *
   * ⚑ **Only for a conversation holding OPEN work**: an act that moves no work announces none, and
   * an answered or taken-back piece reads the same whether its owner is running or not. ⛔ A root is
   * not held work here (D-016 · R1): its state is its conversation's, which the window reads anyway.
   *
   * ⚠️ **A read that fails announces anyway** (`673`'s review, round two): over-announcing costs a
   * window one re-read, and a throw would escape a teardown that still has to release its launch
   * (`launches.finish`, the line after it).
   */
  private announceTheWorkItHolds(sessionId: string): void {
    let itHoldsWork = true
    try {
      itHoldsWork = this.deps.store.openPiecesOf(sessionId).length > 0
    } catch (error) {
      console.warn(`runtime host could not read ${sessionId}'s work: ${errorMessage(error)}`)
    }
    if (itHoldsWork) this.theWorldMoved('work')
  }

  private whyNotOurs(slot: SessionSlot): string | null {
    return this.launching.whyNotOurs(slot)
  }

  private handBack(slot: SessionSlot, handle: SessionHandle): Promise<void> {
    return this.launching.handBack(slot, handle)
  }

  private awaitLaunch(
    slot: SessionSlot,
    opening: { readonly provider: Provider; readonly kind: 'fresh' | 'resume' },
    launch: (startPhases: StartPhaseSink) => Promise<SessionHandle>,
  ): Promise<SessionHandle> {
    return this.launching.awaitLaunch(slot, opening, launch)
  }

  cancelLaunch(launchKey: string, ownerId: string): Promise<boolean> {
    return this.launching.cancelLaunch(launchKey, ownerId)
  }

  /**
   * Start a session and forward its events to the supplied sink.
   * Resolve cwd before provisioning the home and checking auth, so a rejected path
   * cannot leave a new home or profile behind. Reserve the id before starting work
   * so quit and window closure own the pending launch; register only after start resolves.
   */
  async createSession(
    input: CreateSessionInput,
    /**
     * A null sink reserves no window owner and sends through NO_SURFACE. Events still
     * reach the ledger, and claimSession can attach a window later.
     */
    sink: RuntimeEventSink | null,
    /**
     * Persist a caller identity, never the per-command THE_APP_ITSELF authority.
     * Null gives no agent command authority; a window already owns its session.
     * This parameter has no wire door.
     */
    commandedBy: CallerIdentity | null = null,
    /**
     * A spawn carries the token minted by the admission rails. Its brand is private,
     * and the token is also checked at runtime. It already names the commanding caller,
     * so commandedBy must be null when a spawn is supplied.
     */
    spawn: AdmittedSpawn | null = null,
    firstGive?: ThePieceWrittenDown,
  ): Promise<CreatedSession> {
    // ⛔ A service has one conversation, and no start makes another.
    if (this.isAServicesAgent(input.profileId ?? DEFAULT_PROFILE_ID)) {
      throw new Error(NOT_STARTED_A_SERVICE)
    }
    if (spawn !== null && commandedBy !== null) {
      throw new Error('a spawn carries its own commanding caller; do not pass a second one')
    }
    // One source for the answer, never two — see the parameter above.
    const commander = spawn === null ? commandedBy : spawn.commandedBy
    const id = this.deps.newSessionId()
    const recordingGive = firstGive !== undefined && spawn !== null
    if (recordingGive) {
      const cwd = this.deps.resolveCwd(spawn.profileId, input.cwd)
      const conversation: NewSessionRecord = {
        id,
        provider: input.provider,
        profileId: spawn.profileId,
        cwd,
        approvalMode: spawn.approvalMode,
        ...(spawn.parentSessionId === null ? {} : { parentSessionId: spawn.parentSessionId }),
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(input.reasoningEffort === undefined ? {} : { reasoningEffort: input.reasoningEffort }),
      }
      const queued = this.briefForTheNextStart(firstGive, {
        ownerId: agentCallerId(spawn.giverSessionId),
      })
      this.recordTheGive(id, firstGive, queued.messageId, null, { conversation, queued })
      input = { ...input, cwd }
    }
    // Translated on the same rule as the reopen path (100): both refusals land on the same
    // launcher, and only one of them having a sentence a person can read would be an accident of
    // which button was pressed. A fresh id cannot collide in practice — which is exactly why this
    // must not be the one place a raw id could still surface.
    const slot = this.refusalsTranslated(() =>
      this.reserve(
        id,
        {
          ownerId: sink?.ownerId ?? null,
          // ⛔ **`?? false`, and the absence of a sink is the reason rather than a default** (349).
          // 336's door is the `?? null` above: a session created with no surface. There is no
          // surface, so there is nobody behind one, and the answer is the same answer
          // {@link NO_SURFACE} gives. ⚠️ **Never `?? true`, and never omitted**: a spawned
          // conversation is precisely the one an agent would want to answer for itself.
          ownerIsAPerson: sink?.aPersonIsBehindIt ?? false,
          commandedBy: commander?.ownerId ?? null,
          spawnedBy: spawn?.parentSessionId ?? null,
          // ⚑ The token IS the fact here (661): only an admitted spawn carries one.
          anAgentAskedForIt: spawn !== null,
          // ⛔ **Resolved HERE and not in `startSession`, which is what makes it a fact `give_work`'s
          // lookup can see** (347; D-016 · R2). `startSession` resolves the same default a few
          // frames later for the home and the row; doing it once more, synchronously, above the
          // reservation is what lets a second same-tick give find this one already standing.
          // ⚠️ The two must not drift — `startSession` reads the same `input.profileId` and applies
          // the same default, and a census pins that they are spelled the same way.
          profileId: input.profileId ?? DEFAULT_PROFILE_ID,
          provider: input.provider,
        },
        input.launchKey ?? null,
      ),
    )
    if (spawn !== null) {
      await this.saveItsProvider(input.profileId ?? DEFAULT_PROFILE_ID, input.provider)
    }
    try {
      // ⛔ **The substitution is HERE and nowhere below** (336). Every path under this line takes a
      // real {@link RuntimeEventSink} exactly as it did, so *"who owns this"* is decided once, on
      // the line above, and read from the slot forever after. Threading `null` down through
      // `startSession` → `startSessionInProfile` → `register` would put the question at four depths
      // and make three of them able to answer it differently.
      return await this.startSession(slot, input, sink ?? NO_SURFACE, spawn, recordingGive)
    } catch (error) {
      await this.cleanUpAFailedStart(slot)
      if (recordingGive) {
        this.theWorldMoved('conversations')
        this.theWorldMoved('agents')
      }
      throw this.refusalTranslated(this.aRefusalAPersonReads(error, id))
    } finally {
      slot.settle()
    }
  }

  private aRefusalAPersonReads(failed: unknown, id: string, reopening = false): unknown {
    return aRefusalAPersonReads(
      (conversation) => this.addressOf(conversation),
      failed,
      id,
      reopening,
    )
  }

  private aFolderThatIsGoneAsARefusal(error: unknown, cwd: string, id: string): unknown {
    return aFolderThatIsGoneAsARefusal(error, cwd, id)
  }

  private howAFailureReads(error: unknown, readsTranscripts = false): string {
    return howAFailureReads(error, readsTranscripts)
  }

  private readonly agentDirectoryReads = new AgentDirectoryReads(() => this.deps, {
    archived: () => this.archived,
    replacedBy: () => this.replacedBy,
    slots: () => this.slots,
    profileExecution: () => this.profileExecution,
    profileExecutionConflicts: () => this.profileExecutionConflicts,
    calledUnder: (conversation, piece, agent) => this.calledUnder(conversation, piece, agent),
    cardFor: (slot, reads, seeHeldPiece) => this.cardFor(slot, reads, seeHeldPiece),
    cardReads: () => this.cardReads(),
    commandedNow: (target) => this.commandedNow(target),
    itGaveItToAService: (row, by) => this.itGaveItToAService(row, by),
    itsProvider: (profileSlug) => this.itsProvider(profileSlug),
    mayInterrupt: (sessionId) => this.mayInterrupt(sessionId),
    now: () => this.now(),
    profileOf: (conversation) => this.profileOf(conversation),
    providerUsage: () => this.providerUsage(),
    readQuestionFailure: (holder, asker) => this.readQuestionFailure(holder, asker),
    startable: (sessionId) => this.startable(sessionId),
    stoppedCard: (stopped, reads, seeHeldPiece) => this.stoppedCard(stopped, reads, seeHeldPiece),
    stoppedCardFor: (sessionId, _by, _me, seeHeldPiece) =>
      this.stoppedCardFor(sessionId, _by, _me, seeHeldPiece),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    theServiceAgent: (profile) => this.theServiceAgent(profile),
    theServiceOf: (conversation, rootlessReading) =>
      this.theServiceOf(conversation, rootlessReading),
    usageWindowsSeen: () => this.usageWindowsSeen(),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    workThatNames: (conversation, unread) => this.workThatNames(conversation, unread),
  })

  private runningAs(sessionId: string): GivingConversation | null {
    return this.agentDirectoryReads.runningAs(sessionId)
  }

  agentsVisibleTo(_by: Caller, _me: string | null, input: DirectoryPageInput = {}): AgentsListed {
    return this.agentDirectoryReads.agentsVisibleTo(_by, _me, input)
  }

  archivedVisibleTo(
    _by: Caller,
    _me: string | null,
    input: DirectoryPageInput = {},
  ): ArchivedListed {
    return this.agentDirectoryReads.archivedVisibleTo(_by, _me, input)
  }

  whenItWasArchived(id: string): number | null {
    return this.agentDirectoryReads.whenItWasArchived(id)
  }

  whatOpenedItsLastTurn(id: string): {
    readonly took: ReceivedInATurn | null
    readonly readAt: number
  } {
    return this.agentDirectoryReads.whatOpenedItsLastTurn(id)
  }

  agentCard(id: string, by: Caller, me: string | null): AgentCard | null {
    return this.agentDirectoryReads.agentCard(id, by, me)
  }

  agentStatus(id: string, by: Caller, me: string): AgentStatusRead | null {
    return this.agentDirectoryReads.agentStatus(id, by, me)
  }

  withinMessagingReach(sessionId: string, by: Caller, me: string | null = null): boolean {
    return this.agentDirectoryReads.withinMessagingReach(sessionId, by, me)
  }

  messageDestination(address: string): string | null {
    return this.agentDirectoryReads.messageDestination(address)
  }

  questionDestination(address: string): string | null {
    return this.agentDirectoryReads.questionDestination(address)
  }

  theConversationAddressed(
    address: string,
    by: Caller,
    me: string | null,
    reach: TheDoorsReach,
  ): string {
    return this.agentDirectoryReads.theConversationAddressed(address, by, me, reach)
  }

  profilesVisibleTo(after = ''): ProfileReading {
    return this.agentDirectoryReads.profilesVisibleTo(after)
  }

  private profileReport(
    one: Pick<AgentIdentity, 'id' | 'slug' | 'displayName' | 'createdAt'>,
  ): ProfileReport {
    return this.agentDirectoryReads.profileReport(one)
  }

  /** Read an agent’s conversations and work; keep the existing standing-rules check. */
  agentRecord(profile: string, by: Caller, me: string | null): AgentRecordReading {
    // ⚑ **The roster's own row**, so the record and `list_profiles` say one thing of the agent.
    const identity = this.deps.store.agentIdentityOf(profile)
    if (identity === null) return { is: 'no-agent-by-that-name' }
    const agent = this.profileReport(identity)
    // ⚑ **This caller and the conversations it took the place of** — said as `you` (729 · R90).
    const itself = me === null ? [] : this.theIdsItStandsFor(me)
    const unread = rowsUnreadOnce()
    const inReach = this.deps.store.conversationsOf(agent.profile)
    const shown = inReach.slice(0, CONVERSATIONS_ON_A_RECORD)
    // ⚑ **Each conversation's agent named once a record** — a name reads the whole roster.
    const agentsNamed = new Map<string, string>()
    const agentOf = (conversation: string): string => {
      const known = agentsNamed.get(conversation)
      if (known !== undefined) return known
      const name = this.whatToCallTheConversation(conversation)
      agentsNamed.set(conversation, name)
      return name
    }
    const conversations = shown.map((one): ConversationOnARecord => {
      const archivedAt = this.archived.archivedAt(one.conversation)
      return {
        conversation: one.conversation,
        named: this.workThatNames(one.conversation, unread),
        startedBy: this.whoStartedIt(one, itself, agentOf, unread),
        startedAt: one.startedAt,
        lastChangedAt: one.lastActiveAt,
        inItsPlace: this.whoStandsInItsPlace(one.conversation, unread),
        ...(archivedAt === null ? {} : { archivedAt }),
      }
    })
    const held = this.deps.store.newestPiecesHeldIn(
      inReach.map((one) => one.conversation),
      PIECES_ON_A_RECORD,
      unread,
    )
    const pieces = held.rows.map((piece): PieceOnARecord => ({
      held: piece,
      // ⚑ **F033 · its giver by its own piece above this one** — a sentence about one piece.
      givenBy:
        piece.giver === null
          ? { is: 'a-person' }
          : itself.includes(piece.giver)
            ? { is: 'you' }
            : {
                is: 'an-agent',
                conversation: piece.giver,
                called: this.calledUnder(piece.giver, piece.piece, agentOf(piece.giver)).called,
              },
    }))
    const made = this.madeFilesOf(agent.profile, FILES_ON_A_RECORD)
    const line = howTheRulesBegin(
      this.deps.store.configuredLayerFor(agent.profile),
      RULES_BEGIN_CHARS,
    )
    const rules: RulesOnARecord = line === null ? { is: 'none' } : { is: 'they-begin', line }
    return {
      is: 'a-record',
      record: {
        agent,
        rules,
        conversations,
        conversationsNotListed: inReach.length - shown.length,
        pieces,
        // ⚑ Counted off what the read FOUND, so a piece it could not read is never one called older.
        piecesUnread: held.newest - held.rows.length,
        piecesNotListed: held.total - held.newest,
        files: made.made,
        filesNotListed: made.more,
        // ⚑ Last, after every read has met what it met.
        rowsUnread: unread.count,
        ...ledgersSkippedOf(unread.ledgersSkipped),
        readAt: this.now(),
      },
    }
  }

  private whoStandsInItsPlace(
    conversation: string,
    unread: RowsUnread,
  ): ConversationOnARecord['inItsPlace'] {
    return this.agentDirectoryReads.whoStandsInItsPlace(conversation, unread)
  }

  private whoStartedIt(
    one: { readonly conversation: string; readonly parent: string | null },
    itself: readonly string[],
    agentOf: (conversation: string) => string,
    unread: RowsUnread,
  ): WhoStartedIt {
    return this.agentDirectoryReads.whoStartedIt(one, itself, agentOf, unread)
  }

  private theStarterCalled(
    starter: string,
    conversation: string | null,
    startedFrom: string | null,
    /**
     * ⚑ **W4.209 · its agent's name, when the caller has read the roster already** — an agent's
     * card ({@link AgentCard.parentCalled}), of which `list_agents` names many.
     */
    agent: string = this.whatToCallTheConversation(starter),
  ): string {
    return this.agentDirectoryReads.theStarterCalled(starter, conversation, startedFrom, agent)
  }

  private theStarterOnACard(
    starter: string | null,
    conversation: string,
    reads: CardReads,
  ): string | null {
    return this.agentDirectoryReads.theStarterOnACard(starter, conversation, reads)
  }

  // ── the pieces a conversation holds and gave, taking one back, and replies (393, S2 + S3) ───────

  pieceBoard(sessionId: string): PieceBoard {
    return this.workReads.pieceBoard(sessionId)
  }

  pieceRecord(sessionId: string, spelled: string, selection?: TaskRecordSelection): PieceRecord {
    return this.workReads.pieceRecord(sessionId, spelled, selection)
  }

  pieceIdForAddress(spelled: string): string | null {
    return this.pieceNamed(spelled)?.piece ?? null
  }

  listConversationTasks(input: ConversationTasksInput) {
    return listConversationTasks(input, this.deps.store, (id) => this.itIsAService(id))
  }

  readConversationTasks(input: ConversationTaskPageInput) {
    return readConversationTasks(input, this.deps.store)
  }

  readAllConversationTasks(input: AllConversationTasksInput) {
    return readAllConversationTasks(input, this.deps.store)
  }

  /**
   * 🔴 **D-024 · R3 — the files this conversation's profile made** — `list_tasks` with `made`: one
   * indexed read of the newest {@link MADE_FILES_LISTED} and their count, each file's piece by its
   * label and the title it stands under now, read with the files (`SessionStore.madeBy`, D-026): no
   * ledger folded, and each piece's newest line about it found by walking its owner's work rows
   * newest first — ⚠️ all of them for a piece nobody retitled (`SessionStore.filesKept`'s cost).
   *
   * ⚑ **Each is readable by its id from any conversation of the profile**: `read_document` asks
   * nothing about the caller (HO-057), so the list needs no door of its own.
   */
  madeByItsProfile(sessionId: string): MadeByItsProfile {
    const profile = this.profileOf(sessionId)
    if (profile === null) return { is: 'no-profile' }
    return this.madeFilesOf(profile, MADE_FILES_LISTED)
  }

  /**
   * ⚑ **The newest `limit` files a profile's conversations made, and how many more** — `list_tasks
   * {made}`'s read, and ⚑ F009 an agent's record's.
   */
  private madeFilesOf(
    profile: string,
    limit: number,
  ): MadeByItsProfile & { readonly is: 'listed' } {
    const found = this.deps.store.madeBy(profile, limit)
    const made = found.rows.map((one) => ({
      resource: one.resource,
      label: one.label,
      title: one.pieceTitle,
    }))
    return { is: 'listed', made, more: found.total - made.length }
  }

  findKeptFiles(asAgent: string, asked: FindFilesAsked): Promise<FoundFiles> {
    return this.keptFiles.findKeptFiles(asAgent, asked)
  }

  /**
   * 🔴 **Take a piece of work back** (429 as a task, HO-023 §4.3 + §5; one path since D-016).
   *
   * ## ⛔ It closes the piece and touches nothing else it does not have to
   *
   * **`422` §4, honoured line by line:** a take-back *"does **not** delete a session slot … or end
   * provider work by itself."* ⚑ An owner mid-turn on a piece taken back keeps running; what it may
   * no longer do is answer. Stale notices held for its original giver are taken back unread
   * ({@link takeBackWhatALaterFactMadeFalse}).
   *
   * ## ⚠️ The refusals, in the one order they may be asked in
   *
   *  1. **A named child piece** — a structural root has no ending. The person window has its own
   *     admission in {@link aPersonMayTakeItBack}.
   *  2. **already ended** — `answered`, `withdrawn` and `closed` take DIFFERENT words, because they
   *     are different claims about history.
   *  3. **the conversation holding it**, asked as a close asks it ({@link whereItsHolderStands}):
   *     out of reach, still starting, or a message carrying the piece on the wire — the one
   *     refusable condition here that CLEARS.
   *
   * ⛔ **Nothing durable is written above a refusal**, which is `replyToParent`'s ordering.
   *
   * ## 🔴 What it writes, in order
   *
   *  1. **Every held message carrying the piece comes back** — its brief, and any new brief —
   *     from the mailbox, from what a stop handed on ({@link heldAtAStop}), or from a stopped
   *     owner's still-open `message_queued` rows, so no start sends one
   *     ({@link takeBackTheHeldMessages}).
   *  2. **`work_taken_back`, into the OWNER's ledger** ({@link endThePiece}). ⚑ **The owner's
   *     questions about the piece end with it**: the questions fold ends them on this row (591's
   *     repair, folded rather than written — no row of their own), and they are counted before it
   *     is written so the answer can say how many. ⚑ The copies passed up of them end in the same
   *     transaction, each with a row in the ledger that passed it up.
   *  3. **The original giver's stale notices are taken back**, and the window is told work moved.
   *  4. A holder that received its first brief gets a notice with its next input. A tell that fails
   *     is logged and the withdrawal still stands.
   */
  async takeBackPiece(
    input: { readonly piece: string; readonly reason?: string },
    by: Caller,
  ): Promise<TakeBackOutcome> {
    if (this.startupRepairs.size > 0) await this.settlePieceBeforeUse(input.piece)
    const waiting = this.theCopiesATakeBackWaitsFor(input.piece, by)
    if (waiting !== null) await waiting
    const ready = this.aTakeBackReady(input.piece, by)
    if (!ready.ok) return ready.outcome
    const show = this.writeTheTakeBack(ready)
    const tookBackTheMessage = this.afterTheTakeBackIsDown(ready, show, true)
    return this.tellOfTheTakeBack(ready, tookBackTheMessage, input.reason, true)
  }

  /**
   * The starts a take-back of `spelled` by `by` waits out first, for the copies it ends, or `null`
   * when there are none: the take-back then goes on in the same tick, with nothing awaited.
   */
  private theCopiesATakeBackWaitsFor(spelled: string, by: Caller): Promise<void> | null {
    const asking = sessionSpeakingAs(by)
    return this.untilTheCopiesCanBeEnded(
      asking !== null || this.aPersonMayTakeItBack(spelled, by)
        ? this.theNamedChildPiece(spelled)
        : null,
    )
  }

  /**
   * A take-back's refusals, asked in their one order, or what it writes with once none refuses.
   * ⛔ It writes nothing.
   */
  private aTakeBackReady(
    spelled: string,
    by: Caller,
  ): TakeBackReady | { readonly ok: false; readonly outcome: TakeBackRefused } {
    const refused = (outcome: TakeBackRefused) => ({ ok: false as const, outcome })
    const asAgent = sessionSpeakingAs(by)
    const notFound = refused({ ok: false, refused: { rail: 'no-piece-by-that-name' } })
    if (asAgent === null && !this.aPersonMayTakeItBack(spelled, by)) return notFound
    const row = this.pieceNamed(spelled)
    if (row === null) return notFound
    if (row.parent === null) {
      return row.owner === asAgent
        ? refused({ ok: false, refused: { rail: 'that-is-your-own-work', label: row.label } })
        : notFound
    }
    const piece = this.deps.store.piecesOwnedBy(row.owner).find((one) => one.piece === row.piece)
    if (piece === undefined) return notFound
    if (!TASK_IS_OPEN[piece.state]) {
      const gaveIt =
        asAgent !== null &&
        row.givenBy !== null &&
        this.theIdsItStandsFor(asAgent).includes(row.givenBy)
      const ended = this.howThePieceEnded(
        piece,
        asAgent,
        gaveIt || (row.givenBy === null && row.owner === asAgent),
      )
      const readAt = this.now()
      if (piece.state === 'answered') {
        return refused({
          ok: false,
          refused: {
            rail: 'that-piece-was-already-answered',
            ended,
            readAt,
            outcome: piece.outcome,
            resources: piece.resources,
          },
        })
      }
      return refused({
        ok: false,
        refused: {
          rail:
            piece.state === 'closed'
              ? 'that-piece-was-already-closed'
              : 'that-piece-was-already-taken-back',
          ended,
          readAt,
        },
      })
    }
    const queued = this.queuedAtAService(piece)
    const stands = queued
      ? this.whereTheQueuedPieceStands(piece)
      : this.whereItsHolderStands(piece, by, (one) => this.aPersonMayTakeItBack(one, by))
    if (!stands.ok) {
      return stands.because === 'out-of-its-reach'
        ? notFound
        : refused({ ok: false, refused: { rail: stands.because, label: piece.label } })
    }
    const { session } = stands.held
    // ⚑ At a service, the turn working on this piece is asked to stop with it, in the same act: it
    // is read here, before anything is written, and asked once the piece has ended, if that turn
    // still runs.
    const itsTurn = queued ? null : this.theTurnOnThePieceItIsOn(piece, session)
    // ⚑ The copies passed up of its questions, which end with it: read before anything is written.
    const copies = this.theCopiesToEnd(piece.owner, piece.piece)
    if (!copies.ok) {
      return refused({
        ok: false,
        refused: { rail: copies.because, label: piece.label, ...copies.detail },
      })
    }
    // A brief its provider took is delivered, though the receipt of it could not be written.
    const briefNeverDelivered =
      queued || (piece.briefHandedOver !== true && !this.itsBriefWasAccepted(piece))
    // 🔴 **591 · the owner's questions about this piece end with it** — counted from the one
    // derivation that also decides the waits ({@link openQuestionsByWork}), before the row that
    // ends them is written; the questions fold ends them on that row.
    const endedQuestions =
      openQuestionsByWork(
        this.deps.store.routedRequestsOf(piece.owner),
        this.deps.store.questionsRaisedIn(piece.owner),
      ).get(piece.piece)?.length ?? 0
    return {
      ok: true,
      piece,
      by,
      asAgent,
      held: stands.held,
      session,
      queued,
      itsTurn,
      copies: copies.copies,
      briefNeverDelivered,
      endedQuestions,
    }
  }

  /** Whether the provider holding `piece` took its brief, though the receipt of it was not written. */
  private itsBriefWasAccepted(piece: PieceRow): boolean {
    return (
      piece.messageId !== null &&
      this.acceptedWithoutReceipt.get(piece.owner)?.has(piece.messageId) === true
    )
  }

  /**
   * A take-back's rows: `work_taken_back` into the OWNER's ledger ({@link writeThePiecesEnding}),
   * with its copies' endings, in their own transaction or in the caller's. Answers what to show once
   * they are down.
   */
  private writeTheTakeBack(ready: TakeBackReady): () => void {
    const takenBack: WorkTakenBackEvent = {
      type: 'work_taken_back',
      piece: ready.piece.piece,
      by: ready.asAgent,
      ...(ready.asAgent === null && !aPersonTypedIt(ready.by) ? { actor: whoDidIt(ready.by) } : {}),
    }
    return this.writeThePiecesEnding(ready.piece.owner, takenBack, 'work-withdrawn', ready.copies)
  }

  /**
   * Once a take-back's rows are down: shown, then every held message carrying the piece taken back,
   * then its giver's stale notices, when the giver stays, and every window told work moved.
   * Answers whether a held message was taken back.
   */
  private afterTheTakeBackIsDown(
    ready: TakeBackReady,
    show: () => void,
    itsGiverStays: boolean,
  ): boolean {
    const { piece, session } = ready
    show()
    // ⛔ **After `work_taken_back`, never before**, as a close does it: a held brief's `cancelled`
    // ending settles the piece as withdrawn by nobody, and the row written after it is skipped on a
    // piece no longer open. ⚑ Every message still waiting that carries the piece: the brief, and any
    // new brief.
    const tookBackTheMessage = this.takeBackTheHeldMessages(piece, ready.held)
    // Retract the original giver's stale notices only for work a conversation gave.
    if (itsGiverStays && givenByAConversation(piece))
      this.takeBackWhatALaterFactMadeFalse(
        piece,
        aPersonTypedIt(ready.by) ? 'taken-back-by-person' : 'withdrawn',
      )
    // 🔴 **638 · work was TAKEN BACK** — a closing transition.
    this.theWorldMoved('work')
    if (session !== null) this.publishStateIfChanged(session)
    return tookBackTheMessage
  }

  /** What a take-back answers, once the holder, and the giver when it stays, are told. */
  private async tellOfTheTakeBack(
    ready: TakeBackReady,
    tookBackTheMessage: boolean,
    reason: string | undefined,
    itsGiverStays: boolean,
  ): Promise<TakeBackOutcome> {
    const { piece, by, asAgent, briefNeverDelivered } = ready
    const taken = {
      ok: true as const,
      piece: piece.piece,
      label: piece.label,
      owner: piece.owner,
      tookBackTheMessage,
      endedQuestions: ready.endedQuestions,
      atAService: this.itIsAService(piece.owner),
      ...(briefNeverDelivered
        ? { briefNeverDelivered, delivery: 'not-delivered' as const, whyNotTold: QUEUED_NEVER_TOLD }
        : await this.tellItsOwnerItWasTakenBack(piece, asAgent, whoDidIt(by), reason)),
    }
    const notice = aPersonTypedIt(by) ? 'a-piece-a-person-took-back' : 'a-piece-taken-back'
    const theStop = {
      askedItsTurnToStop:
        ready.itsTurn !== null && this.itsNoticeAsksItsTurnToStop(piece, notice, by, ready.itsTurn),
    }
    // The ending stands even if the original giver cannot be told.
    if (itsGiverStays)
      void this.tellItsGiverThePieceEnded(
        piece,
        'took back',
        sessionSpeakingAs(by),
        whoDidIt(by),
        reason,
      )
    return { ...taken, ...theStop }
  }

  /**
   * A person takes back, from the window ({@link takeBackPiece}), a piece of work: the piece and whether its turn was asked to stop, or the
   * rail that refused it.
   */
  async takeBackForAPerson(spelled: string, by: Caller): Promise<WorkTakenBackByAPerson> {
    const taken = await this.takeBackPiece({ piece: spelled }, by)
    if (taken.ok) {
      return {
        ok: true,
        piece: taken.piece,
        label: taken.label,
        askedItsTurnToStop: taken.askedItsTurnToStop,
        ...(taken.briefNeverDelivered === true ? { briefNeverDelivered: true } : {}),
      }
    }
    const { rail } = taken.refused
    if (
      rail === 'that-conversation-has-not-started' ||
      rail === 'that-work-is-being-sent' ||
      rail === 'a-conversation-with-its-questions-is-starting' ||
      rail === 'its-questions-could-not-all-be-read'
    ) {
      return { ok: false, rail }
    }
    return { ok: false, rail: 'not-a-stopped-piece' }
  }

  async closeForAPerson(spelled: string, by: Caller): Promise<WorkClosedByAPerson> {
    if (this.startupRepairs.size > 0) await this.settlePieceBeforeUse(spelled)
    const notStopped = { ok: false, rail: 'not-a-stopped-piece' } as const
    if (!this.aPersonMayCloseIt(spelled)) return notStopped
    const waiting = this.untilTheCopiesCanBeEnded(this.pieceNamed(spelled))
    if (waiting !== null) {
      await waiting
      // ⚑ Asked again: a start that landed meanwhile may have driven it.
      if (!this.aPersonMayCloseIt(spelled)) return notStopped
    }
    const row = this.pieceNamed(spelled)
    if (row === null) return notStopped
    const piece = this.deps.store.piecesOwnedBy(row.owner).find((one) => one.piece === row.piece)
    if (piece === undefined || !TASK_IS_OPEN[piece.state]) return notStopped
    const queued = this.queuedAtAService(piece)
    const stands = queued
      ? this.whereTheQueuedPieceStands(piece)
      : this.whereItsHolderStands(piece, by, (one) => this.aPersonMayCloseIt(one))
    if (!stands.ok) {
      return {
        ok: false,
        rail: stands.because === 'out-of-its-reach' ? 'not-a-stopped-piece' : stands.because,
      }
    }
    const itsTurn = queued ? null : this.theTurnOnThePieceItIsOn(piece, stands.held.session)
    const copies = this.theCopiesToEnd(piece.owner, piece.piece)
    if (!copies.ok) return { ok: false, rail: copies.because }
    const briefNeverDelivered = queued || piece.briefHandedOver !== true
    this.endThePiece(
      piece.owner,
      {
        type: 'work_closed',
        piece: piece.piece,
        by: sessionSpeakingAs(by),
        ...(sessionSpeakingAs(by) === null && !aPersonTypedIt(by) ? { actor: whoDidIt(by) } : {}),
      },
      'work-closed',
      copies.copies,
    )
    // ⛔ After `work_closed`, never before, as a giver's close takes them back.
    this.takeBackTheHeldMessages(piece, stands.held)
    // ⚑ Work a person gave has no giver holding notices about it.
    if (givenByAConversation(piece))
      this.takeBackWhatALaterFactMadeFalse(
        piece,
        aPersonTypedIt(by) ? 'taken-back-by-person' : 'closed',
      )
    this.theWorldMoved('work')
    const live = this.slots.get(piece.owner)?.session ?? null
    if (live !== null) this.publishStateIfChanged(live)
    if (!briefNeverDelivered)
      await this.tellItsOwnerItWasClosed(piece, sessionSpeakingAs(by), whoDidIt(by))
    const askedItsTurnToStop =
      itsTurn !== null &&
      this.itsNoticeAsksItsTurnToStop(
        piece,
        aPersonTypedIt(by) ? 'a-piece-a-person-closed' : 'a-piece-closed',
        by,
        itsTurn,
      )
    // ⚑ Not waited for, as a person's take-back's tell is not: the close stands either way.
    void this.tellItsGiverThePieceEnded(piece, 'closed', sessionSpeakingAs(by), whoDidIt(by))
    return {
      ok: true,
      piece: piece.piece,
      label: piece.label,
      askedItsTurnToStop,
      ...(briefNeverDelivered ? { briefNeverDelivered } : {}),
    }
  }

  private aPersonMayCloseIt(spelled: string): boolean {
    const row = this.pieceNamed(spelled)
    return row !== null && row.parent !== null
  }

  private aPersonMayTakeItBack(spelled: string, by?: Caller): boolean {
    if (by !== undefined && aPersonIsAsking(by)) return this.aPersonMayCloseIt(spelled)
    const row = this.pieceNamed(spelled)
    if (row === null || row.givenBy === null) return false
    if (this.itsHolderStoppedWith(row)) return true
    return this.thePieceAServiceIsOn(row.owner) === row.piece
  }

  private itsHolderStoppedWith(row: Pick<PieceRow, 'owner' | 'piece'>): boolean {
    const held = this.deps.store.piecesOwnedBy(row.owner).find((one) => one.piece === row.piece)
    if (held === undefined) return false
    return this.theWorkThatStopped([held], this.oneWaitReadPerAnswer()).length > 0
  }

  /** The piece `owner`, a service of known kind, is on; `null` for none or any other conversation. */
  private thePieceAServiceIsOn(owner: string): string | null {
    const service = this.theServiceOf(owner)
    if (service === null || service === 'unknown') return null
    return this.thePieceItIsOn(owner)?.piece ?? null
  }

  /** `undefined` for an ordinary agent; `null` when a service has no readable active piece. */
  servicePieceForStatus(owner: string): string | null | undefined {
    if (this.theServiceOf(owner) === null) return undefined
    return this.thePieceAServiceIsOn(owner)
  }

  private markedForAPerson(edges: LedgerWalk<WorkEdge>): LedgerWalk<WorkEdge> {
    return {
      ...edges,
      rows: edges.rows.map((edge) =>
        TASK_IS_OPEN[edge.state] ? { ...edge, aPersonMayTakeItBack: true as const } : edge,
      ),
    }
  }

  /** `endedBy` is the conversation that ended it, or `null` for anyone else, whom `actor` names. */
  private async tellItsGiverThePieceEnded(
    piece: PieceRow,
    act: 'took back' | 'closed',
    endedBy: string | null,
    actor: ActedBy,
    reason?: string,
  ): Promise<void> {
    if (piece.giver === null) return
    const giver = this.theOneInItsPlace(piece.giver)
    if (endedBy === piece.giver || endedBy === giver) return
    const who =
      endedBy === null
        ? actor.who === 'a-person'
          ? 'A person'
          : didIt(actor)
        : this.whatToCallTheConversation(endedBy)
    const text = `${who} ${act} ${pieceLine(piece.label, piece.title)}. It is no longer owed: do not wait for its answer. ${reasonSaid(reason)}`
    const notices =
      endedBy === null
        ? ({
            closed: 'a-piece-it-gave-a-person-closed',
            'took back': 'a-piece-it-gave-a-person-took-back',
          } as const)
        : ({ closed: 'a-piece-it-gave-closed', 'took back': 'a-piece-it-gave-taken-back' } as const)
    const facts = {
      appNotice: notices[act],
      aboutPiece: { piece: piece.piece, label: piece.label },
    } as const
    const told = await this.holdANoticeForItsNextInput(giver, text, facts)
    if (told.delivery === 'not-delivered') {
      console.warn(
        `runtime host could not keep ending notice for ${giver} on ${piece.label}: ${told.whyNotTold}`,
      )
    }
  }

  /**
   * The turn of the service holding `piece` that works on it, read before its ending is written: the
   * life it runs in, and how many of that life's turns had ended. `null` when the service is not on
   * `piece`, runs no turn, and for any other conversation.
   */
  private theTurnOnThePieceItIsOn(
    piece: PieceRow,
    session: HostedSession | null,
  ): TheTurnOnAPiece | null {
    if (session === null || !this.itIsAService(piece.owner)) return null
    if (this.theServiceOf(piece.owner) === 'unknown') return null
    if (this.thePieceItIsOn(piece.owner)?.piece !== piece.piece) return null
    if (!this.itsTurnIsThePieces(session, piece)) return null
    const status = session.handle.status()
    const runs =
      status === 'working' ||
      status === 'waiting_permission' ||
      session.turnOpened ||
      session.flushing !== null ||
      session.handingOver.length > 0
    return runs ? { life: session, turnsEnded: session.turnsEnded } : null
  }

  /**
   * Whether the turn `session` runs may be `piece`'s: its words name that piece alone, or nothing.
   * ⛔ Not a turn with a person's own words in it ({@link aPersonsOwnWords}), which is theirs, nor
   * one whose words name another piece.
   */
  private itsTurnIsThePieces(session: HostedSession, piece: PieceRow): boolean {
    const whose = session.itsTurnIs
    return !whose.aPersons && whose.names.every((one) => one === piece.piece)
  }

  /**
   * Words are handed over to `session`'s provider for a turn `whose` describes. ⚑ When its provider
   * runs no turn as they go, they open the one it runs next; else they are joined to the turn it
   * runs, which either stays that turn, the send refused because it runs one, or takes them in, as a
   * burst its provider began does. ⚑ Words that asked the turn before them to stop name its pieces
   * too. Returns the record it replaced, to put back when nothing could be handed over.
   */
  private aTurnIsHandedOver(
    session: HostedSession,
    whose: WhoseTurnItIs,
    askedForTheStop: boolean,
    /** Whether its provider runs no turn as the words go, asked before the call that hands them over. */
    nothingRuns: boolean = session.handle.status() === 'idle',
  ): WhoseTurnItIs {
    session.personalHandover++
    session.personalWorkTurn = null
    const before = session.itsTurnIs
    const names = [...new Set([...before.names, ...whose.names])]
    session.itsTurnIs = !nothingRuns
      ? { aPersons: before.aPersons || whose.aPersons, names }
      : askedForTheStop
        ? { aPersons: whose.aPersons, names }
        : whose
    return before
  }

  /**
   * The notice of `piece`'s ending, held for the service behind the turn working on it, asks that
   * turn to stop, on the rails a held message's stop has ({@link stopTheTurnItWaitsBehind}): a card
   * a person or another conversation answers holds it; one the caller `by` itself is owed does not.
   * An ending by the holder itself leaves its turn running.
   * Whether it was asked, or had been. ⛔ Only of `itsTurn`, the turn read before the ending: once
   * that turn has ended, the turn running is another's.
   */
  private itsNoticeAsksItsTurnToStop(
    piece: PieceRow,
    notice: AppNotice,
    by: Caller,
    itsTurn: TheTurnOnAPiece,
  ): boolean {
    const session = itsTurn.life
    if (sessionSpeakingAs(by) === piece.owner || this.slots.get(piece.owner)?.session !== session) {
      return false
    }
    if (session.turnsEnded !== itsTurn.turnsEnded || !this.itsTurnIsThePieces(session, piece)) {
      return false
    }
    const held = session.noticesForItsNextInput.find(
      (one) => one.authorship.appNotice === notice && one.drives === piece.piece,
    )
    if (held === undefined) return false
    const asked = this.stopTheTurnItWaitsBehind(session, held, by, true).stop
    if (asked !== 'asked' && asked !== 'already-asked') return false
    // ⚑ Its piece has ended, so the stop is an explicit one, as a person's Stop is: every command
    // that turn started ends.
    session.handle.endEverythingTheTurnStarted?.()
    return true
  }

  /**
   * A service's next piece waits until a stop asked of `session` is answered, or until the bound a
   * stop is waited for passes: a provider that answers a stop late ends whatever turn is open then.
   * ⚑ Claude's own wait for that answer has the same bound, and begins first, as the stop is asked.
   */
  private itsNextPieceWaitsForTheStop(session: HostedSession, stop: Promise<void>): void {
    try {
      if (!this.itIsAService(session.id)) return
    } catch (error) {
      // ⚑ Counted where it can't be told: at any other conversation the count is never read.
      console.warn(
        `runtime host could not ask whether ${session.id} is a service: ${errorMessage(error)}`,
      )
    }
    this.stopsOnTheirWay.set(session, (this.stopsOnTheirWay.get(session) ?? 0) + 1)
    void settledWithin(stop, this.interruptWaitMs).then(() => {
      const left = (this.stopsOnTheirWay.get(session) ?? 1) - 1
      if (left > 0) this.stopsOnTheirWay.set(session, left)
      else this.stopsOnTheirWay.delete(session)
      this.aServiceMayTakeItsNext(session.id)
    })
  }

  private howThePieceEnded(
    piece: PieceRow,
    caller: string | null,
    yoursToRetitle: boolean,
  ): EndedPieceDetail {
    const actor = piece.endedByActor
    const endedBy = caller !== null && actor?.who === 'an-agent' ? actor.agent : piece.endedBy
    return {
      piece: piece.piece,
      label: piece.label,
      state: piece.state,
      ...(piece.endedAt === null ? {} : { at: piece.endedAt }),
      ...(endedBy === null
        ? {}
        : caller !== null && this.theIdsItStandsFor(caller).includes(endedBy)
          ? { endedByYou: true as const }
          : { called: this.whatToCallTheConversation(endedBy) }),
      yoursToRetitle,
      ...(caller === null
        ? {}
        : {
            nextSteps: {
              title: piece.title,
              outcome: piece.outcome,
              actor,
              heldByCaller: piece.owner === caller,
              address:
                yoursToRetitle && piece.owner !== caller ? this.addressOf(piece.owner) : null,
              heldTasks: this.heldTaskLines(
                this.heldBy(caller).filter((task) => task.received),
                3,
              ),
            },
          }),
    }
  }

  /**
   * 🔴 **D-016 · plan ruling 8 — tell the owner its piece was taken back**, and wake it to hear it.
   *
   * The notice names who took the piece back and gives their reason when supplied. Open children
   * stay with the holder.
   *
   * ⛔ **Only to the conversation holding it** ({@link toItsHolderAlone}), and `not-delivered`
   * otherwise. ⚑ **D-022 · R3 — the answer says what reached it**: `sent`, or `held` until its turn
   * ends. ⚠️ A tell that fails is logged and answered `not-delivered`; the take-back stands.
   */
  private async tellItsOwnerItWasTakenBack(
    piece: PieceRow,
    endedBy: string | null,
    actor?: ActedBy,
    reason?: string,
  ): Promise<Told> {
    // ⚑ `null`: a person took it back.
    const text = [
      endedBy === null
        ? `${actor === undefined || actor.who === 'a-person' ? 'A person' : didIt(actor)} took back ${pieceLine(piece.label, piece.title)}. Stop working on it and do not reply_to_parent about it.`
        : `${this.whatToCallTheConversation(endedBy)} took back ${pieceLine(piece.label, piece.title)}. Stop working on it and do not reply_to_parent about it.`,
      reasonSaid(reason),
      ...this.itsOpenPiecesAreStillYours(piece),
    ].join(' ')
    try {
      if (endedBy === null && (actor === undefined || actor.who === 'a-person')) {
        return await this.aNoticeForItsHolder(piece, text, 'a-piece-a-person-took-back')
      }
      return await this.aNoticeForItsHolder(piece, text, 'a-piece-taken-back')
    } catch (error) {
      console.warn(
        `runtime host could not tell ${piece.owner} that ${piece.label} was taken back: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  /**
   * Tell the owner who closed its piece and the reason, if supplied,
   * and wake it to hear it — {@link tellItsOwnerItWasTakenBack}'s shape exactly: an app notice
   * (`a-piece-closed`, `a-piece-a-person-closed`) that says what to stop and what is still its own,
   * only to the conversation holding it ({@link toItsHolderAlone}), answered by what reached it
   * (D-022 · R3), and a tell that fails is logged and answered `not-delivered`; the close stands.
   */
  private async tellItsOwnerItWasClosed(
    piece: PieceRow,
    endedBy: string | null,
    actor?: ActedBy,
    reason?: string,
  ): Promise<Told> {
    const named = pieceLine(piece.label, piece.title)
    const words =
      endedBy === null
        ? `${actor === undefined || actor.who === 'a-person' ? 'A person' : didIt(actor)} closed ${named}: its reply is no longer owed. Stop working on it and do not reply_to_parent about it.`
        : `${this.whatToCallTheConversation(endedBy)}, ${this.nameByItsWork(endedBy)}, closed your task ${named}. ${reasonSaid(reason)} It keeps its outcome; stop work on it.`
    const text = [
      endedBy === null ? `${words} ${reasonSaid(reason)}` : words,
      ...this.itsOpenPiecesAreStillYours(piece),
    ].join(' ')
    try {
      return await this.aNoticeForItsHolder(
        piece,
        text,
        endedBy === null && (actor === undefined || actor.who === 'a-person')
          ? 'a-piece-a-person-closed'
          : 'a-piece-closed',
      )
    } catch (error) {
      console.warn(
        `runtime host could not tell ${piece.owner} that ${piece.label} was closed: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  /**
   * 🔴 **D-016 · R2 — tell the owner its giver added inputs to its piece**, by id and name, so it can
   * read each with `read_document`. ⚑ An app notice (`inputs-added-to-a-piece`), only to the
   * conversation holding it ({@link toItsHolderAlone}), answered by what reached it (D-022 · R3); a
   * tell that fails is logged and answered `not-delivered`, and the files stay kept — the piece's
   * record lists them.
   */
  private async tellItsOwnerOfItsInputs(
    piece: Pick<PieceRow, 'piece' | 'label' | 'owner'> & { readonly title: string | null },
    giver: string,
    inputs: readonly { readonly resource: string; readonly name: string }[],
  ): Promise<Told> {
    const text = `${this.whatToCallTheConversation(giver)} added files to ${pieceLine(piece.label, piece.title)}. ${resourcesSaid('Its new inputs', inputs)}`
    // ⛔ Only to the conversation holding it, never to one that took its place (D-016 · R11). Asked
    // once, here: replacements are read only at startup and only shrink (`replacedBy`), so none
    // can appear while the notice is on its way.
    if (this.theOneInItsPlace(piece.owner) !== piece.owner) return deliveryOf(null)
    const facts = {
      appNotice: 'inputs-added-to-a-piece' as const,
      aboutPiece: { piece: piece.piece, label: piece.label },
    }
    try {
      return deliveryOf(
        await this.queueMessage(piece.owner, text, THE_APP_ITSELF, [], 'notice', facts),
      )
    } catch (error) {
      // ⚑ Card 103 · kept before a start that failed: the holder's next start reads it.
      if (error instanceof AStartAfterItsWordsWereKept)
        return deliveryOf({ outcome: 'queued', messageId: error.messageId })
      console.warn(
        `runtime host could not tell ${piece.owner} of the new inputs of ${piece.label}: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  /**
   * 🔴 **D-016 · R1 — hand the owner a piece's new brief**, in its giver's words — only to the
   * conversation holding it ({@link toItsHolderAlone}), which wakes it (D-017). ⚑ `says` is `null`,
   * as for a give: no `message_sent` receipt; {@link TurnFacts.rebriefing}
   * names the piece, so the owner reads the words as its giver's.
   *
   * 🔴 **703 · a new brief that REACHED its holder makes false what its giver still holds about the
   * work** — *"…is not being worked on"*: the holder is running on it
   * ({@link takeBackWhatALaterFactMadeFalse}, `'rebriefed'`), `message_agent`'s rule for the giver's
   * message about the work. ⛔ **Sent, never held**: a held brief has reached nobody, and the push
   * is still true.
   *
   * 🔴 **D-022 · R1 — a new brief of a piece whose give still waits RIDES that give**
   * (`withItsGive`, asked by {@link updateWork} as it wrote the row): nothing is queued, since the
   * give's send reads the newest brief ({@link runFlush}). ⚑ It still reaches the holder through
   * {@link toItsHolderAlone}, so a stopped owner is woken and its start sends the give — ⚑ and the
   * answer is where that give stands once what was on its way there has gone
   * ({@link whereTheGiveItRidesStands}): `sent` when it went out as the holder's turn now, carrying
   * the new brief; `with-its-give` only while it is still held — for a turn to end, or (D-027)
   * behind a person's command held before it.
   *
   * 🔴 **R2 — a piece that ended while the words were on their way** — in the holder's line, or
   * before they were held — is given no new brief: `after-it-ended`, and the giver reads that any
   * answer it got is to the brief before.
   *
   * ⚠️ A tell that fails is logged and answered `not-delivered`; the new brief stands — its owner
   * reads it in `list_tasks`.
   */
  private async tellItsOwnerItsNewBrief(
    piece: PieceAConversationGave,
    brief: string,
    by: Caller,
    withItsGive: boolean,
  ): Promise<Told<NewBriefDelivery>> {
    try {
      // 🔴 R1 — the give it rides carries it: nothing is queued, and the answer is that give's.
      if (withItsGive) {
        const delivered = await this.toItsHolderAlone(piece, brief, by, null, (to) =>
          this.whereTheGiveItRidesStands(to, piece),
        )
        if (delivered === null) return deliveryOf(null)
        if (delivered.outcome === 'sent') {
          this.takeBackWhatALaterFactMadeFalse(piece, 'rebriefed')
          return { delivery: 'sent' }
        }
        return { delivery: 'with-its-give' }
      }
      if (this.theOneInItsPlace(piece.owner) !== piece.owner) return deliveryOf(null)
      // 🔴 R2 — a piece that has ended is given no new brief.
      if (this.itHasEnded(piece.owner, piece.piece)) return { delivery: 'after-it-ended' }
      // Held for the holder's next input, in its giver's words: nothing starts it to deliver it, and
      // the flush that carries it ends it unsent if the piece ends first.
      const held = await new Promise<Told<NewBriefDelivery>>((resolve) => {
        this.holdUntilItStarts(
          piece.owner,
          brief,
          {},
          'work',
          (where) =>
            resolve(
              where === 'nowhere'
                ? { delivery: 'not-delivered', whyNotTold: ITS_RECORD_WOULD_NOT_TAKE_IT }
                : { delivery: 'held' },
            ),
          undefined,
          { by, attachments: [], rebriefs: { piece: piece.piece, label: piece.label } },
        )
      })
      // ⚑ **R2 — held for a piece that ended while the words were on their way**: the flush ends
      // them unsent ({@link whyItNoLongerGoes}), and this answer is where the giver reads it.
      return held.delivery === 'held' && this.itHasEnded(piece.owner, piece.piece)
        ? { delivery: 'after-it-ended' }
        : held
    } catch (error) {
      if (error instanceof ItEndedBeforeItsNewBrief) return { delivery: 'after-it-ended' }
      console.warn(
        `runtime host could not hand ${piece.owner} the new brief of ${piece.label}: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  /**
   * ⚑ **D-022 · R2 — has this piece of the holder's ended** (answered, taken back or closed)?
   * ⚠️ A ledger that cannot be read answers `false` (warned), as {@link whyItNoLongerGoes} does:
   * saying a true thing late beats losing it.
   */
  private itHasEnded(holder: string, piece: string): boolean {
    try {
      const row = this.deps.store.piecesOwnedBy(holder).find((one) => one.piece === piece)
      return row !== undefined && !TASK_IS_OPEN[row.state]
    } catch (error) {
      console.warn(
        `runtime host could not ask whether ${piece} of ${holder} has ended: ${errorMessage(error)}`,
      )
      return false
    }
  }

  /**
   * 🔴 **D-022 · R1 — where the give a new brief rides stands, as the words reach its holder** — so
   * the answer says what really happened (R3). ⚑ **What is already on its way there is waited out
   * first**, as {@link queueAs} waits before it decides: a woken holder's start flushes what waited
   * for it ({@link putBackWhatWaitedForThisStart}), and a free one's flush may have begun on the
   * give — each reads the newest brief as its handover begins ({@link runFlush}). Then, in order:
   *  1. its piece has ended — it is given no new brief (R2), and its give ends unsent;
   *  2. the give still waits ({@link itsGiveStillWaits}) — for the holder's turn to end, or
   *     (D-027) behind a person's command held before it: `queued`, as that message;
   *  3. ⚠️ its piece stalled because its give was never sent (a stop that cut its handover) — a
   *     telling that failed;
   *  4. otherwise it is being handed over, or it went: `sent`, the holder's turn now, carrying the
   *     new brief.
   */
  private async whereTheGiveItRidesStands(holder: string, piece: PieceRow): Promise<QueueOutcome> {
    const session = this.slots.get(holder)?.session ?? null
    if (session !== null) {
      const giveUpAt = Date.now() + this.deliveryWaitMs
      while (this.somethingIsOnItsWayTo(session) && Date.now() < giveUpAt) {
        await this.theWorkOnItsWayTo(session, giveUpAt)
      }
    }
    if (this.itHasEnded(holder, piece.piece)) throw new ItEndedBeforeItsNewBrief()
    const give = piece.messageId
    if (give !== null && this.itsGiveStillWaits(piece)) {
      return { outcome: 'queued', messageId: give }
    }
    const now = this.deps.store.piecesOwnedBy(holder).find((one) => one.piece === piece.piece)
    if (now?.stalledBecause === 'message_never_sent') {
      throw new Error(`the give of ${piece.label} ended without being sent`)
    }
    return { outcome: 'sent' }
  }

  /**
   * ⚑ **D-016 · an app notice about a piece, to the conversation holding it** — what
   * {@link queueMessage} makes of this app's words ({@link THE_APP_ITSELF}, `notice`, no declared
   * kind), delivered by {@link toItsHolderAlone}. ⚑ **Commit 6 · R4** — it names the piece, so its
   * turn drives that piece and no other.
   */
  /** A notice about a piece for the conversation holding it, held for its next ordinary input. */
  private aNoticeForItsHolder(
    piece: Pick<PieceRow, 'piece' | 'owner' | 'label'>,
    text: string,
    appNotice: AppNotice,
  ): Promise<Told> {
    if (this.theOneInItsPlace(piece.owner) !== piece.owner) return Promise.resolve(deliveryOf(null))
    return this.holdANoticeForItsNextInput(piece.owner, text, {
      appNotice,
      aboutPiece: { piece: piece.piece, label: piece.label },
    })
  }

  /**
   * Hold a notice for a conversation's next ordinary input: recorded at once, and nothing is
   * started to deliver it. Answers `held`, or `not-delivered` when its record would not take it.
   */
  private holdANoticeForItsNextInput(
    conversation: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<Told> {
    return new Promise((resolve) => {
      try {
        this.holdUntilItStarts(conversation, text, facts, 'notice', (where) => {
          resolve(
            where === 'nowhere'
              ? { delivery: 'not-delivered', whyNotTold: ITS_RECORD_WOULD_NOT_TAKE_IT }
              : { delivery: 'held' },
          )
        })
      } catch (error) {
        console.warn(
          `runtime host could not hold a notice for ${conversation}: ${errorMessage(error)}`,
        )
        resolve(notTold(error))
      }
    })
  }

  /**
   * 🔴 **D-016 · words about a piece, to the conversation holding it and to no other** (spec D27) —
   * a new brief riding a give that still waits (card 103: the rest are kept first, or held for its
   * next input). ⚑ {@link queueMessage}'s two
   * branches: straight in when it takes a delivery now, a stop under the handover waited out and it
   * started again; otherwise {@link deliverWhenItRuns}, which wakes it (D-017).
   *
   * ⛔ **Never to a conversation that took its place** — before the words go (`null`: nothing is
   * sent), or at a start the words wait for, the first or one after a stop under the handover (a
   * rejection, which the teller logs): that one never held the piece (R11), and a piece never
   * changes owner. ⚑ So the guard is the delivery itself, handed to both branches and to the
   * restart ({@link queueAs}' `onAStop`), and every conversation the words could reach is asked
   * it. ⚑ **D-022 — what reaching the holder does is the teller's** (`atTheHolder`), called only
   * inside that guard: the words queued as they find it, or — a new brief riding a give that still
   * waits — nothing queued.
   */
  private async toItsHolderAlone(
    piece: Pick<PieceRow, 'owner' | 'label'>,
    text: string,
    by: Caller,
    says: AgentMessageKind | null,
    /**
     * ⚑ **D-022 — what reaching the holder does**: the words queued as they find it, or — a new brief
     * riding a give that still waits — nothing queued (R1). Handed the holder, and the restart for a
     * stop under a straight-in delivery.
     */
    atTheHolder: (
      holder: string,
      onAStop?: (to: string) => Promise<QueueOutcome>,
    ) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome | null> {
    const holder = piece.owner
    if (this.theOneInItsPlace(holder) !== holder) return null
    const deliver = (
      to: string,
      onAStop?: (to: string) => Promise<QueueOutcome>,
    ): Promise<QueueOutcome> =>
      to === holder
        ? atTheHolder(to, onAStop)
        : Promise.reject(new ItsPlaceWasTaken(to, holder, piece.label))
    const started = (address: string): Promise<QueueOutcome> =>
      this.deliverWhenItRuns(address, text, by, [], says, (to) => deliver(to))
    return this.takesADeliveryNow(holder) ? deliver(holder, started) : started(holder)
  }

  /**
   * ⚑ **D-016 · the line a take-back and a close share about a piece's open children** (spec D9) —
   * they stay with the owner, and it may take each back or close it. `[]` when none is open.
   */
  private itsOpenPiecesAreStillYours(piece: PieceRow): readonly string[] {
    const stillOpen = openWorkOf(
      this.workReads.childrenOnTheRecord(
        piece.piece,
        this.oneWaitReadPerAnswer(),
        rowsUnreadOnce(),
      ),
    ).map((child) => child.label)
    return stillOpen.length === 0
      ? []
      : [
          `Its open pieces ${stillOpen.join(', ')} are still yours: take each back with withdraw_task, or close it with update_work, if it is no longer needed.`,
        ]
  }

  /**
   * 🔴 **D-016 · where the conversation holding a piece stands, asked in ONE order for a take-back
   * and a close** — and, when both may go on, every held message that carries the piece.
   *
   *  1. The holder must still exist. The person window keeps its own admission. A conversation
   *     can end a named child piece whether or not it can command the holder.
   *  2. 🔴 **657 · a launch in flight is not a stopped owner** (`650` F4): the piece is real and the
   *     identical call acts once the launch lands. ⚠️ **A reservation being CLOSED stays in the
   *     fold** — it will never come up — which is `message_agent`'s ruling at this door.
   *  3. ⛔ **A message carrying the piece is in a mailbox that is flushing** — `cancelQueuedMessage`'s
   *     shipped ruling, carried up to these doors: a flush in flight cannot be cancelled, and taking
   *     the message out here would NOT stop it.
   *
   * ⛔ **It writes nothing**: each door maps the first answer to its own word, and takes the held
   * messages back ({@link takeBackTheHeldMessages}) in its own order.
   */
  private whereItsHolderStands(
    piece: PieceRow,
    by: Caller,
    /** Whether a person may end it here: take it back, unless the door says otherwise. */
    aPersonMayEndIt: (spelled: string, by: Caller) => boolean = (spelled) =>
      this.aPersonMayTakeItBack(spelled),
  ):
    | { readonly ok: true; readonly held: TheHeldMessagesCarrying }
    | {
        readonly ok: false
        readonly because:
          | 'out-of-its-reach'
          | Extract<ToolRefusal, 'that-conversation-has-not-started' | 'that-work-is-being-sent'>
      } {
    const slot = this.slots.get(piece.owner)
    const target = slot ?? this.aStoppedConversation(piece.owner)
    if (
      target === undefined ||
      target === null ||
      (sessionSpeakingAs(by) === null &&
        !mayCommand(this.commandedNow(target), by) &&
        this.thePieceItIsOnFor(piece.owner, by)?.piece !== piece.piece &&
        !aPersonMayEndIt(piece.piece, by))
    ) {
      return { ok: false, because: 'out-of-its-reach' }
    }
    if (slot !== undefined && slot.session === null) {
      return {
        ok: false,
        because: onItsWayOut(slot) ? 'out-of-its-reach' : 'that-conversation-has-not-started',
      }
    }
    const held = this.theHeldMessagesCarrying(piece, slot)
    if (held.inTheMailbox.length > 0 && held.session?.flushing != null) {
      return { ok: false, because: 'that-work-is-being-sent' }
    }
    return { ok: true, held }
  }

  /**
   * Where a piece queued at a service stands for a take-back or close, with no reach to the
   * service needed. ⛔ Once its brief is held for the service, {@link whereItsHolderStands}'s two
   * refusals: a start under way may still hand it over, and a flush in flight can't be called back.
   */
  private whereTheQueuedPieceStands(piece: PieceRow):
    | { readonly ok: true; readonly held: TheHeldMessagesCarrying }
    | {
        readonly ok: false
        readonly because: Extract<
          ToolRefusal,
          'that-conversation-has-not-started' | 'that-work-is-being-sent'
        >
      } {
    const slot = this.slots.get(piece.owner)
    const held = this.theHeldMessagesCarrying(piece, slot)
    if (held.inTheMailbox.length + held.handedOn.length + held.waiting.length === 0) {
      return { ok: true, held }
    }
    if (slot !== undefined && slot.session === null && !onItsWayOut(slot)) {
      return { ok: false, because: 'that-conversation-has-not-started' }
    }
    if (held.inTheMailbox.length > 0 && held.session?.flushing != null) {
      return { ok: false, because: 'that-work-is-being-sent' }
    }
    return { ok: true, held }
  }

  /**
   * 🔴 **D-016 · every held message that carries one piece** — its brief, and any new brief, wherever
   * it waits (spec D14). ⚑ A running owner's mailbox, and what a stop in flight handed on
   * ({@link heldAtAStop}); ⚑ a stopped owner's: what a stop in this run handed on, and every
   * `message_queued` row of its with no ending that names the piece. ⚠️ A ledger that cannot be read
   * finds what this run holds.
   */
  private theHeldMessagesCarrying(
    piece: PieceRow,
    slot: SessionSlot | undefined,
  ): TheHeldMessagesCarrying {
    const carries = (one: { readonly piece?: string }): boolean => one.piece === piece.piece
    const session = slot?.session ?? null
    if (slot !== undefined && session !== null) {
      const inTheMailbox = session.mailbox.filter(carries)
      // ⚑ **D-017 · R3 — a conversation on its way out has handed what it held on** to its next
      // start, so a message is taken back from there and that start never sends it.
      const handedOn = onItsWayOut(slot)
        ? (this.heldAtAStop.get(slot.id) ?? []).filter(
            (one) => carries(one) && !inTheMailbox.some((held) => held.id === one.id),
          )
        : []
      return { session, inTheMailbox, handedOn, waiting: [] }
    }
    const waiting = new Set(
      (this.heldAtAStop.get(piece.owner) ?? []).filter(carries).map((one) => one.id),
    )
    try {
      for (const row of this.deps.store.messagesWaitingIn(piece.owner)) {
        if (carries(row)) waiting.add(row.messageId)
      }
    } catch (error) {
      console.warn(
        `runtime host could not read what waits for ${piece.owner}'s next start: ${errorMessage(error)}`,
      )
    }
    return { session: null, inTheMailbox: [], handedOn: [], waiting: [...waiting] }
  }

  /**
   * 🔴 **D-022 · R1 — does the give of this piece still wait to be sent, where its send will read the
   * piece's brief AFTER this moment?** Its own message ({@link PieceRow.messageId}): in its owner's
   * mailbox and not being handed over, handed on by a stop to its next start ({@link heldAtAStop}),
   * or — its owner not registered — an open `message_queued` row
   * ({@link SessionStore.messagesWaitingIn}). ⛔ **Not one being handed over**: its words were read as
   * the handover began ({@link runFlush}). ⚠️ A ledger that cannot be read answers `false` (warned):
   * the new brief then goes as a message of its own — a repeat at worst, never a loss.
   *
   * ⚑ **Asked three times, of one fact**: by a new brief as its row is written ({@link updateWork}),
   * by its answer once the words reach the holder ({@link whereTheGiveItRidesStands}), and — R4 — by
   * what a caller holds ({@link heldBy}): a piece whose give still waits has not reached it. ⛔ Not
   * the fold's `waiting`, which a restart's first turn can read `working` while the give still
   * waits behind it.
   */
  private itsGiveStillWaits(piece: PieceRow): boolean {
    const id = piece.messageId
    if (id === null) return false
    if (this.queuedAtAService(piece)) return true
    const session = this.slots.get(piece.owner)?.session ?? null
    const inTheMailbox = session?.mailbox.find((one) => one.id === id)
    if (inTheMailbox !== undefined) return session?.handingOver.includes(inTheMailbox) !== true
    if ((this.heldAtAStop.get(piece.owner) ?? []).some((one) => one.id === id)) return true
    if (session !== null) return false
    try {
      return this.deps.store.messagesWaitingIn(piece.owner).some((one) => one.messageId === id)
    } catch (error) {
      console.warn(
        `runtime host could not read what waits for ${piece.owner}: ${errorMessage(error)}`,
      )
      return false
    }
  }

  /**
   * 🔴 **D-016 · take back what {@link theHeldMessagesCarrying} found** — each through the helper a
   * take-back always used: {@link takeQueuedBack} for a running owner, and a `cancelled` ending
   * written into a stopped owner's ledger for what waits for its start. ⚑ Whether any was taken —
   * computed from what happened. ⛔ **Only a message still WAITING is taken back**: a piece keeps
   * its `messageId` after its brief goes out, so a brief already SENT is never given a second
   * ending.
   */
  private takeBackTheHeldMessages(piece: PieceRow, held: TheHeldMessagesCarrying): boolean {
    const { session } = held
    if (session !== null) {
      for (const one of held.handedOn) this.whatWaitsForItsStart(piece.owner, one.id)
      const taken = [...held.inTheMailbox, ...held.handedOn]
      for (const one of taken) this.takeQueuedBack(session, one)
      return taken.length > 0
    }
    let took = false
    for (const id of held.waiting) {
      const waiting = this.whatWaitsForItsStart(piece.owner, id)
      if (waiting === undefined) continue
      this.writeIntoItsLedger(piece.owner, {
        type: 'message_unqueued',
        messageId: waiting.id,
        reason: 'cancelled',
        text: waiting.text,
        ...(waiting.attachments.length === 0 ? {} : { attachments: [...waiting.attachments] }),
        ...waiting.authorship,
      })
      took = true
    }
    return took
  }

  /**
   * ⚑ **D-017 · R3 — take one message out of what waits for a conversation's next start**: what a
   * stop handed on ({@link heldAtAStop}), else its still-open `message_queued` row, rebuilt
   * ({@link whatItsLedgerHoldsForItsStart}). ⚑ The entry, so its ending carries its own words, files
   * and authorship; `undefined` when nothing by that id waits — it went out, or it already has an
   * ending. ⛔ It writes nothing: the caller writes the ending it owes.
   */
  private whatWaitsForItsStart(sessionId: string, messageId: string): QueuedMessage | undefined {
    const handedOn = this.heldAtAStop.get(sessionId)
    const held = handedOn?.find((one) => one.id === messageId)
    if (handedOn !== undefined && held !== undefined) {
      handedOn.splice(handedOn.indexOf(held), 1)
      // ⚑ Nothing left waiting: nothing to start it for.
      if (handedOn.length === 0) this.heldAtAStop.delete(sessionId)
      return held
    }
    return this.whatItsLedgerHoldsForItsStart(sessionId).find((one) => one.id === messageId)
  }

  /**
   * Every message a conversation's ledger still holds for its next start, rebuilt, read as its start
   * reads them: one its provider accepted while the receipt could not be written went out, though
   * its row is still open. After a relaunch the row is all that holds one. A ledger that cannot be
   * read holds none here (warned).
   */
  private whatItsLedgerHoldsForItsStart(sessionId: string): QueuedMessage[] {
    const accepted = this.acceptedWithoutReceipt.get(sessionId)
    try {
      return this.deps.store
        .messagesWaitingIn(sessionId)
        .filter((row) => accepted?.has(row.messageId) !== true)
        .map((row) => this.rebuiltFromItsRow(row))
    } catch (error) {
      console.warn(
        `runtime host could not read what waits for ${sessionId}'s next start: ${errorMessage(error)}`,
      )
      return []
    }
  }

  /**
   * ⛔ **Take one held message out of a mailbox and write its ending** (429) — the body
   * {@link cancelQueuedMessage} and {@link takeBackTheHeldMessages} share.
   *
   * ⚠️ **Extracted rather than copied**, because a second spelling of *what it means to take a
   * message back* is a second thing to keep in step, and the ending row is what every reader of a
   * queued message rebuilds from. ⛔ **It asks no rails**: each caller owns its own refusals —
   * `cancelQueuedMessage` has four since `624` and this dispatch's verb has one — and a guard
   * folded in here would be a rule neither call site decided about. ⚑ **`624`'s is deliberately
   * NOT here**: a take-back and a close find a held message by {@link QueuedMessage.piece}, which
   * only a brief or a new brief carries, so a notice is unreachable from those doors by
   * construction.
   *
   * 🔴 **690 · and callers with an ending of their own** — this app taking back its own notice
   * (R32): since `703` {@link takeBackWhatALaterFactMadeFalse}. ⚑ The ending is the only thing that
   * differs, so it is a parameter here rather than a second spelling of the row every rebuild reads;
   * ⚠️ the two callers a person or an agent drives pass nothing, and write `cancelled` as they
   * always have.
   */
  private takeQueuedBack(
    session: HostedSession,
    queued: QueuedMessage,
    why: HowItWasTakenBack = { reason: 'cancelled' },
  ): void {
    this.takeQueued(session, queued)
    this.publishOurs(session, {
      type: 'message_unqueued',
      messageId: queued.id,
      reason: why.reason,
      ...(why.reason === 'retracted' ? { detail: why.detail } : {}),
      text: queued.text,
      ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
      // ⚑ **406** — see {@link UnqueuedMessageEvent.work}. A window that paged past the queueing
      // rebuilds the row from THIS event, and a rebuild with no subject is drawn as the person's.
      // 🔴 **687 · and the AUTHORSHIP, whole** (R22) — see {@link UnqueuedMessageEvent.attribution}.
      // ⛔ `413` took `attribution` off here (*"nothing was sent, so there is no turn to author"*),
      // and a cancelled go-ahead — whose authorship IS `attribution` — rebuilt as the person's.
      ...queued.authorship,
    })
    // 🔴 **638 · a held message was CANCELLED**, which closes the piece a brief was carrying. ⛔
    // Placed in the shared helper rather than at its callers, so `cancelQueuedMessage`,
    // `takeBackPiece` and — since `690` — the app's own retraction cannot come to announce
    // differently. ⚠️ A retracted notice closes no piece; announcing it anyway costs one re-read.
    this.theWorldMoved('work')
    // ⚑ **D-036 · and so its giver may wait on something else**
    // ({@link itsGiversWaitMayHaveMoved}). ⚠️ No `work_*` row says so when a person cancels a held
    // brief: the fold ends the piece off this ending alone. ⚑ Only a brief or a new brief carries a
    // piece.
    if (queued.piece !== undefined) this.itsGiversWaitMayHaveMoved(queued.piece)
  }

  /** Whether this conversation has a profile whose memory it may save to. */
  maySaveMemory(sessionId: string): boolean {
    return this.profileOf(sessionId) !== null
  }

  /**
   * {@link endTheCopies}' rows, for an "append these rows" command, and what to do once they are
   * down at the ordinals it says they took, in order.
   */
  private theCopyEndings(
    copies: PassedUpCopies,
    ending: QuestionEndedWithItsPieceEvent['ending'],
  ): {
    readonly rows: readonly RowToAppend[]
    readonly once: (ordinals: readonly number[]) => void
  } {
    const prepared = copies.map(({ passer, requestId }) =>
      this.ledgerWrites.aRowForItsLedger(passer, {
        type: 'question_ended_with_its_piece',
        requestId,
        ending,
      }),
    )
    return {
      rows: prepared.map((one) => one.row),
      once: (ordinals) => prepared.forEach((one, index) => one.once(ordinals[index]!)),
    }
  }

  /**
   * Shows a row an awaited command has already committed. ⛔ The row stands whatever happens here,
   * so a failure to show it is warned and never read as a failed write.
   */
  private showWhatIsDown(entry: RuntimeEventMessage, show: () => void): void {
    try {
      show()
    } catch (error) {
      console.warn(
        `runtime host wrote ${entry.event.type} into ${entry.sessionId}'s record and could not show it: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * {@link writeRecord} for a write that is one awaited named command: a failure is reported and
   * thrown by {@link writeRecord} itself, so both say it the same way.
   */
  private async writeTheRecord<T>(
    sessionId: string,
    table: string,
    write: () => Promise<T>,
  ): Promise<T> {
    try {
      return await write()
    } catch (error) {
      return this.writeRecord(sessionId, table, () => {
        throw error
      })
    }
  }

  /**
   * 🔴 **Finish a piece, and tell whoever gave it** (393, HO-007 S2, criterion 3; pieces since
   * D-016).
   *
   * ## ⛔ The destination is derived and there is no argument for it
   *
   * **HO-015 §1.3, confirmed emphatically by the PO:** *"`reply_to_parent` quotes the task id ONLY.
   * The runtime derives and validates the destination from the durable task edge. The model names
   * which task it is finishing, never who to send it to."* ⛔ **A model-supplied parent address is
   * an addressing primitive an agent could aim.**
   *
   * ⚑ **So the edge is read here, off the caller's own ledger**: {@link SessionStore.piecesOwnedBy}
   * folds the rows of the conversation that is speaking, and {@link PieceRow.giver} on the row it
   * finds is the destination. ⚠️ **The lookup IS the entitlement** — a caller cannot spell a name
   * that reaches another conversation's work, because the piece must be one it owns. ⛔ **Its own
   * root is not a piece it can reply about** (R1): it is its conversation's own work, which never
   * ends (`a-person-gave-that-piece`). ⚑ **D-016 · commit 6 · a piece it took on for a person is**:
   * its reply ends it and goes to no conversation (R5) — nothing is queued, told or woken.
   *
   * ## ⚠️ The order of the writes, and what each ordering would cost
   *
   *  1. **The files, read and hashed, every one of them, before anything is kept** — a refusal of
   *     any one returns with **nothing kept, nothing recorded and the piece still open**. Then each
   *     is kept where this app keeps resources ({@link keptFor}).
   *  2. **Their `work_resource` rows and the `work_replied` row, in ONE transaction, into the
   *     OWNER's ledger** — the durable fact. From here the piece is closed to every reader, live and
   *     replayed. ⛔ A file kept with no row, left by a failure between the two, is harmless: nothing
   *     reads it.
   *  3. **Delivery, best-effort, AFTER** — and it can neither close nor reopen anything. ⛔ A reply
   *     that landed into a giver that has since stopped is still a reply; making the ledger row
   *     conditional on somebody being there to read it would lose the work whenever the giver went
   *     first. ⚑ **D-030** — a giver that cannot take it now keeps it for its next start.
   *
   * 🔴 **D-022 · R2 — a new brief of the piece still held for this conversation as it answers**: the
   * reply the giver reads says the answer is to the brief before it ({@link replyText}), and the
   * held new brief is taken back once the answer is written, as with a close.
   *
   * ⚑ **The caller is told which of the four happened, by name, and where** — see
   * {@link ReplyOutcome}.
   * *"Nothing unwired implies a working state"* (Slice 2 #7): a reply that reached nobody must not
   * report the same word as one that did.
   */
  async replyToParent(
    input: {
      /** The piece, as the caller named it — a label or an id. */
      piece: string
      outcome: TaskOutcome
      summary: string
      /** The owner's own report of a saved method, not proof that a file was written. */
      savedMethod?: string
      /** Files handed in with the reply, as the caller spelled them — relative to its own folder. */
      resourcePaths: readonly string[]
      resultDocument?: string
      needsUserAction: boolean
    },
    by: Caller,
  ): Promise<ReplyOutcome> {
    // ⚠️ **A person reaches `no-piece-by-that-name`, and that is the ordinary answer rather than an
    // exemption.** Pieces are held by conversations an agent is speaking as; a window holds none.
    const speaking = sessionSpeakingAs(by)
    if (speaking === null) {
      return { ok: false, refusal: refuseReply('no-piece-by-that-name', { piece: input.piece }) }
    }
    if (this.startupRepairs.size > 0) await this.settlePieceBeforeUse(input.piece)
    // ⚑ A main document the call does not list is refused at once, before any wait.
    const itsPiece = this.pieceNamed(input.piece)
    const itsDocumentIsListed =
      input.resultDocument === undefined ||
      returnedDocumentIndex(
        this.deps.store.recordedOne(speaking)?.cwd ?? null,
        input.resourcePaths,
        input.resultDocument,
      ) >= 0
    const waiting = this.untilTheCopiesCanBeEnded(
      itsPiece?.owner === speaking && itsDocumentIsListed ? itsPiece : null,
    )
    if (waiting !== null) await waiting
    const row = this.pieceNamed(input.piece)
    const itsOwn = row !== null && row.owner === speaking
    const piece = itsOwn
      ? this.deps.store.piecesOwnedBy(speaking).find((one) => one.piece === row.piece)
      : undefined
    // ⚑ **D-025 · who ended it, by name** — as the notice of that ending names it: asked only when
    // the piece has ended, off the fold already in hand, so naming it adds no ledger read.
    const refusal = admitReply(input.piece, piece, itsOwn && row.parent === null, (conversation) =>
      this.whatToCallTheConversation(conversation),
    )
    if (refusal !== null) return { ok: false, refusal }
    // ⛔ **`admitReply` returning null is what proves `piece` is defined**, and TypeScript cannot see
    // it through the function boundary. The re-check is a bug guard rather than a rail.
    if (piece === undefined) throw new Error('a reply was admitted against no piece (393)')

    let resultIndex = -1
    if (input.resultDocument !== undefined) {
      resultIndex = returnedDocumentIndex(
        this.deps.store.recordedOne(speaking)?.cwd ?? null,
        input.resourcePaths,
        input.resultDocument,
      )
      if (resultIndex < 0)
        return {
          ok: false,
          refusal: refuseReply('result-document-not-returned', {
            path: input.resultDocument,
            resultDocumentProblem: 'not-listed',
          }),
        }
    }
    // ⚑ The copies passed up of its questions about the piece, which end with it: read before
    // anything is kept or written, and after the refusals that no wait can clear.
    const copies = this.theCopiesToEnd(speaking, piece.piece)
    if (!copies.ok) {
      return {
        ok: false,
        refusal: refuseReply(copies.because, {
          piece: input.piece,
          label: piece.label,
          ...copies.detail,
        }),
      }
    }
    const kept = this.keptFor(speaking, input.resourcePaths, (files) => {
      if (resultIndex < 0) return null
      const form = files[resultIndex]?.form
      return form === 'markdown' || form === 'page'
        ? null
        : refuseReply('result-document-not-returned', {
            path: input.resultDocument,
            resultDocumentProblem: 'not-document',
          })
    })
    if (!kept.ok) {
      return {
        ok: false,
        refusal:
          kept.refusal.rail === 'resource-not-a-form-this-app-keeps'
            ? {
                ...kept.refusal,
                reason: replyUnkeptFileReason(kept.refusal.detail.path),
              }
            : kept.refusal,
      }
    }
    if (resultIndex < 0) {
      const documents = kept.files.flatMap((file, index) =>
        file.form === 'markdown' || file.form === 'page' ? [index] : [],
      )
      if (documents.length === 1) resultIndex = documents[0]!
    }

    const summary = keepSendOverflow(this.deps.resourcesRoot?.(), 'summary', input.summary)
    if (!summary.ok) return { ok: false, refusal: summary.refusal }
    const overflow = summary.overflow
    const overflowIndex = kept.files.length

    // ⚠️ **`THE_APP_ITSELF`, because nobody is asking**: the caller is this very session, and a
    // session does not command itself. A throw here means the conversation that is executing a tool
    // call is not live, which is a defect rather than a refusal path.
    const session = this.requireToCommand(speaking, THE_APP_ITSELF)
    // 🔴 **D-022 · R2 — a new brief of this piece, from its giver, still held for this conversation
    // as it answers**: the answer is to the brief before it, and the giver is told so in the reply.
    // ⚑ Read before the reply is written, in the stretch that writes it; ⚑ only a message marked a
    // new brief counts — one that rode its piece's held give marked none (R1).
    const aNewBriefWaited = [...session.mailbox, ...(this.heldAtAStop.get(session.id) ?? [])].some(
      (one) => one.piece === piece.piece && one.rebrief === true,
    )
    const ordinal = this.takeLedgerOrdinal(session)
    const at = this.now()
    const reply: Omit<WorkRepliedEvent, 'resources' | 'resultDocument'> = {
      type: 'work_replied',
      piece: piece.piece,
      outcome: input.outcome,
      summary: summary.inline,
      ...(input.savedMethod === undefined ? {} : { savedMethod: input.savedMethod }),
      // ⚑ **Absent, never false** — a reply that did not claim it leaves no key at all.
      ...(input.needsUserAction ? { needsUserAction: true as const } : {}),
    }
    // The resource ids are minted now, so the reply's row names them before anything is written.
    const toKeep = madeFilesToKeep(piece.piece, kept.files, speaking)
    if (overflow !== null) toKeep.push(anOverflowToKeep(piece.piece, overflow, speaking))
    const resources: ResourceRow[] = toKeep.map((one) => ({ ...one, createdAt: at }))
    const entry = {
      sessionId: session.id,
      ordinal,
      at,
      event: theWorkReplyEvent(reply, toKeep, resultIndex, overflowIndex),
    }
    // ⚑ **Card 584 · the reply is its giver's wake-up for a wait on this piece** — counted before the
    // awaited write, so the reminder pass its commit sets off finds it on its way.
    const onItsWay = givenByAConversation(piece)
      ? this.aReplyOnItsWay(piece.giver, piece.piece)
      : null
    try {
      await this.writeTheRecord(session.id, 'events,work_resource', async () => {
        const endings = this.theCopyEndings(copies.copies, 'work-replied')
        await this.workReplies.recordWorkReply({
          at,
          resources: toKeep,
          rows: [{ ...entry, ordinal }, ...endings.rows],
          // As it commits: the reply is shown, and each passer's counter moves past its ending.
          onAppended: ([, ...copyOrdinals]) => {
            this.rememberLedgerOrdinal(session, ordinal)
            this.showWhatIsDown(entry, () => this.emitOurs(session, entry))
            endings.once(copyOrdinals)
          },
        })
      })
    } catch (error) {
      onItsWay?.()
      throw error
    }
    const held = this.theHeldMessagesCarrying(piece, this.slots.get(speaking))
    this.takeBackTheHeldMessages(piece, held)
    const replied = entry.event
    const overflowResource = resources[overflowIndex]
    const hasOverflow =
      overflow === null || overflowResource === undefined
        ? {}
        : {
            overflow: {
              ...overflow,
              file: { ...overflow.file, resource: overflowResource.resource },
            },
          }
    // 🔴 **638 · work was ANSWERED** — one of the transitions that take a row out of
    // {@link TASK_IS_OPEN}, so it closes the giver's *waiting on a worker* too. ⚑ Announced before
    // the delivery is awaited, because what moved is the LEDGER and the delivery is a separate fact.
    this.theWorldMoved('work')
    // 🔴 **D-016 · commit 6 · R5 — a piece a person gave is answered here and delivered nowhere**:
    // there is no giver's conversation, so nothing is queued, told or woken, and no notice is
    // retracted. ⚑ Its summary is its last status line and its resources are kept `made`, as any
    // reply's.
    if (!givenByAConversation(piece)) {
      return {
        ok: true,
        piece: piece.piece,
        label: piece.label,
        resources: resources.map((one) => one.resource),
        ...hasOverflow,
        ...(replied.resultDocument === undefined ? {} : { resultDocument: replied.resultDocument }),
        delivered: null,
      }
    }
    const delivery = await this.whileTheReplyIsOnItsWay(onItsWay!, () =>
      this.deliverReply(
        piece,
        { ...input, summary: replied.summary },
        resources,
        session,
        aNewBriefWaited,
      ),
    )
    // 🔴 **703 · the answer makes the notices the giver still holds about this work false** (`698`
    // F-A) — see {@link takeBackWhatALaterFactMadeFalse}. ⚠️ **Only when the answer LANDED**, so it
    // is what the giver reads in their place.
    const { to, delivered, why } = delivery
    if (REPLY_LANDED[delivered]) this.takeBackWhatALaterFactMadeFalse(piece, 'answered')
    // ⚑ **D-030 · where it went, by the name every surface says** — its giver, or the one in its
    // place (D-017 · R10). ⚠️ Read under the delivery's own rule: the reply is recorded, so a name
    // that cannot be read is said as one, never raised as the tool's error.
    let giver: string
    try {
      giver = this.whatToCallTheConversation(to)
    } catch (error) {
      console.warn(
        `runtime host could not name ${to} for the reply to ${piece.label}: ${errorMessage(error)}`,
      )
      giver = AN_AGENT_THIS_APP_CANNOT_NAME
    }
    let receipt: SendReceipt | undefined
    let waits: string | null = null
    try {
      if (delivered === 'held') waits = this.whyWhatIsHeldWaits(to)
    } catch (error) {
      console.warn(
        `runtime host could not read the reply wait for ${piece.label}: ${errorMessage(error)}`,
      )
    }
    try {
      let state: SendRecipientState | undefined
      if (delivered === 'sent') {
        state = { kind: 'started' }
      } else if (delivered === 'held') {
        const queueId = delivery.queueId
        if (queueId !== undefined) {
          const behind = this.deps.store
            .messagesWaitingIn(to)
            .findIndex((one) => one.messageId === queueId)
          if (behind >= 0) state = { kind: 'queued', behind }
        }
      } else {
        state = delivery.state
      }
      if (state !== undefined) {
        receipt = this.receiptForSend({
          recorded: { kind: 'reply', id: piece.piece, taskLabel: piece.label },
          to,
          state,
          attachments: resources.map(({ resource, name }) => ({
            resource,
            name,
            ...(resource === overflowResource?.resource ? { overflowField: 'summary' } : {}),
          })),
        }).receipt
      }
    } catch (error) {
      console.warn(
        `runtime host could not read the reply receipt for ${piece.label}: ${errorMessage(error)}`,
      )
    }
    return {
      ok: true,
      piece: piece.piece,
      label: piece.label,
      resources: resources.map((one) => one.resource),
      ...hasOverflow,
      ...(replied.resultDocument === undefined ? {} : { resultDocument: replied.resultDocument }),
      giver,
      tookItsPlace: to !== piece.giver,
      ...(receipt === undefined ? {} : { receipt }),
      ...(why !== null
        ? { delivered, why }
        : delivered === 'held' && waits !== null
          ? { delivered, why: waits }
          : { delivered }),
    }
  }

  /**
   * A piece's handed-over files and its overflow texts as one write, all or none: the files in
   * order, then each overflow named, `null` where none was.
   */
  private async keptForAPiece(
    piece: string,
    role: ResourceRole,
    files: readonly (OfferedFile & { readonly title: string })[],
    addedBy: string,
    at: number,
    overflows: readonly ({ overflow: SendOverflow; role: ResourceRole } | null)[],
  ): Promise<{
    rows: readonly ResourceRow[]
    overflowRow: ResourceRow | null
    doneOverflowRow: ResourceRow | null
    closeOverflowRow: ResourceRow | null
  }> {
    const named = overflows.map((one) =>
      one === null ? null : anOverflowToKeep(piece, one.overflow, addedBy, one.role),
    )
    const written = await this.keptResources.keepResources(
      [
        ...madeFilesToKeep(piece, files, addedBy).map((one) => ({ ...one, role })),
        ...named.filter((one) => one !== null),
      ],
      at,
    )
    let next = files.length
    const [overflowRow, doneOverflowRow, closeOverflowRow] = named.map((one) =>
      one === null ? null : (written[next++] ?? null),
    )
    return {
      rows: written.slice(0, files.length),
      overflowRow: overflowRow ?? null,
      doneOverflowRow: doneOverflowRow ?? null,
      closeOverflowRow: closeOverflowRow ?? null,
    }
  }

  private recordMadeFiles(
    piece: string,
    files: readonly (OfferedFile & { readonly title: string })[],
    addedBy: string,
    at: number,
  ): Promise<readonly ResourceRow[]> {
    return this.keptFiles.recordMadeFiles(piece, files, addedBy, at)
  }

  private keptFor<T extends ReplyRefusal = never>(
    conversation: string,
    spelled: readonly string[],
    admitFiles?: (files: readonly OfferedFile[]) => T | null,
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal | T } {
    return this.keptFiles.keptFor(conversation, spelled, admitFiles)
  }

  private filesForKeeping(conversation: string, spelled: readonly string[]) {
    return this.keptFiles.filesForKeeping(conversation, spelled)
  }

  private keepFilesForSend(
    conversation: string,
    spelled: readonly string[],
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal } {
    return this.keptFiles.keepFilesForSend(conversation, spelled)
  }

  titleTheOlderFiles(): Promise<{ titled: number; retitled: number }> {
    return this.keptFiles.titleTheOlderFiles()
  }

  private readonly replyDelivery = new ReplyDelivery({
    publishOurs: (session, event) => this.publishOurs(session, event),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    queueMessage: (sessionId, text, by, attachments, kind, facts, says, onRecipient) =>
      this.queueMessage(sessionId, text, by, attachments, kind, facts, says, onRecipient),
    sendFailedAfterRecording: (error) => this.sendFailedAfterRecording(error),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    keptForItsNextStart: (giver, text, facts) => this.keptForItsNextStart(giver, text, facts),
  })

  private deliverReply(
    piece: PieceAConversationGave,
    input: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
    resources: readonly ResourceRow[],
    /**
     * ⛔ **The conversation that is replying** (415) — the one whose ledger carries
     * {@link ReplyUndeliveredEvent} when these words reach nobody. ⚠️ Passed rather than re-derived:
     * {@link replyToParent} has already resolved it from `by`.
     */
    replier: HostedSession,
    /**
     * ⚑ **D-022 · R2** — a new brief of the piece was still held for the replier: see
     * {@link replyText}.
     */
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    return this.replyDelivery.deliverReply(piece, input, resources, replier, aNewBriefWaited)
  }

  /**
   * ⚑ **D-030 · {@link holdUntilItStarts}, awaited** — where a reply's words now wait. ⚑ `'work'`, as
   * a reply held behind a busy turn is ({@link queueAs}), so its row is that one's and R89 knows it
   * ({@link recordAnAnswerItsGiverNeverGot}). ⚠️ A hold that throws is warned and answers `nowhere`:
   * the reply is recorded, so nothing here may become the tool's error.
   */
  private keptForItsNextStart(
    giver: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<{ readonly where: WhereHeldWordsWait; readonly queueId?: string }> {
    return new Promise((resolve) => {
      try {
        this.holdUntilItStarts(giver, text, facts, 'work', (where, queueId) =>
          resolve({ where, ...(queueId === undefined ? {} : { queueId }) }),
        )
      } catch (error) {
        console.warn(`runtime host could not hold the reply for ${giver}: ${errorMessage(error)}`)
        resolve({ where: 'nowhere' })
      }
    })
  }

  private readonly ledgerWrites = new LedgerWrites(() => this.deps, {
    launches: () => this.launches,
    lookingAtItsRecord: () => this.lookingAtItsRecord,
    slots: () => this.slots,
    startupRepairs: () => this.startupRepairs,
    emitOurs: (session, message) => this.emitOurs(session, message),
    flushQueued: (session) => this.flushQueued(session),
    givenBriefNoticeStillGoes: (pieceId, noticeId) =>
      this.givenBriefNoticeStillGoes(pieceId, noticeId),
    now: () => this.now(),
    originOf: (by) => this.originOf(by),
    publishOurs: (session, event) => this.publishOurs(session, event),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    rememberWordsHeldAtAStop: (sessionId, held) => this.rememberWordsHeldAtAStop(sessionId, held),
    settleBeforeUse: (owner) => this.settleBeforeUse(owner),
    thePieceTheseWordsDrive: (recipient, facts) => this.thePieceTheseWordsDrive(recipient, facts),
    theWorldMoved: (what) => this.theWorldMoved(what),
    withCurrentAgentState: (message) => this.withCurrentAgentState(message),
    writeRecord: (sessionId, table, write) => this.writeRecord(sessionId, table, write),
    writeTheRecord: (sessionId, table, write) => this.writeTheRecord(sessionId, table, write),
    ledgerAppends: () => this.ledgerAppends,
    repairingStartup: () => this.repairingStartup,
    profileOf: (conversation) => this.profileOf(conversation),
  })

  private recordAnAnswerItsGiverNeverGot(giver: HostedSession, ending: UnqueuedMessageEvent): void {
    return this.ledgerWrites.recordAnAnswerItsGiverNeverGot(giver, ending)
  }

  private writeIntoItsLedger(
    sessionId: string,
    row: IntoItsLedger,
    /** ⚑ **D-017 · R6** — told once the row is down, whenever that is. */
    landed?: () => void,
  ): void {
    return this.ledgerWrites.writeIntoItsLedger(sessionId, row, landed)
  }

  private holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind = 'notice',
    /** ⚑ Told where the words wait, and the id they are held under once they are held. */
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    /** ⚑ The id to hold them under, when holding them again must be the same message. */
    id?: string,
    /** Sender and attachment facts when an outbound message is held before starting. */
    left?: WordsForTheNextStart,
  ): void {
    return this.ledgerWrites.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left)
  }

  private wordsThisAppHolds(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    id?: string,
    left?: WordsForTheNextStart,
  ): { readonly held: QueuedMessage; readonly row: QueuedMessageEvent } {
    return this.ledgerWrites.wordsThisAppHolds(sessionId, text, facts, kind, id, left)
  }

  private rememberWordsHeldAtAStop(sessionId: string, held: QueuedMessage): void {
    if (!this.launches.closed) {
      this.heldAtAStop.set(sessionId, [...(this.heldAtAStop.get(sessionId) ?? []), held])
    }
  }

  private appendIntoItsLedger(sessionId: string, row: IntoItsLedger): boolean {
    return this.ledgerWrites.appendIntoItsLedger(sessionId, row)
  }

  private writeWhileNothingRunsIt(sessionId: string, row: TranscriptEvent): boolean {
    return this.ledgerWrites.writeWhileNothingRunsIt(sessionId, row)
  }

  private appendWhileNothingRunsIt(sessionId: string, row: TranscriptEvent): Promise<boolean> {
    return this.ledgerWrites.appendWhileNothingRunsIt(sessionId, row)
  }

  private showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void {
    return this.ledgerWrites.showTheWindowsLookingAt(sessionId, message)
  }

  // ── a question finds a person, and a permission never travels (394, S4) ────────────────────────

  /**
   * 🔴 **Where a request this conversation's provider raised goes: to the person, always.**
   *
   * ⚑ A provider's own request — a command or file approval, an access grant, a plan consent, a
   * secret, a server's form, or a plain question — is answered at its card, as it would be in the
   * provider on its own. An agent that wants another conversation's answer asks it with
   * `ask_question`, which is recorded by {@link raiseAQuestion}, not here.
   *
   * ⚑ **The row is written whatever is watching** ({@link RequestRoutedEvent}), so the host's reads
   * over every conversation (`questionsForAPerson`, `decisionsForAPerson`) list it whichever window
   * is open, or none. Its `because` names a shape no agent may answer. If the turn is working on a
   * given piece, the route also records the conversation that gave it as the notice recipient.
   *
   * ⚠️ **The ADAPTER's event, not the wire's**: zod strips a key no adapter declares, and
   * `a-shape-this-app-has-not-been-taught` is a fact about that key. ⚠️ A degraded event
   * (`wire.type !== event.type`) is not a request and gets no row.
   */
  private routeRequest(
    session: HostedSession,
    event: RuntimeEvent,
    wire: RuntimeEvent,
  ): RuntimeEventMessage | null {
    if (wire.type !== event.type) return null
    const verdict = askedOfTheChannel(event)
    if (verdict === null) return null
    // A plain question is the person's, as it would be in the provider on its own: nothing
    // decides another conversation answers it.
    if (verdict.travels) {
      return this.recordOurs(session, {
        type: 'request_routed',
        requestId: verdict.id,
        to: 'a-person',
      })
    }
    const piece =
      session.turnOpened && session.itsTurnDrives !== null
        ? this.deps.store.workById(session.itsTurnDrives)
        : null
    const giver = piece?.owner === session.id ? piece.givenBy : null
    return this.recordOurs(session, {
      type: 'request_routed',
      requestId: verdict.id,
      to: 'a-person',
      because: verdict.because,
      ...(giver === null ? {} : { parent: this.theOneInItsPlace(giver) }),
    })
  }

  private outboundQuestionWords(
    asker: string,
    receiver: string,
    request: Parameters<typeof questionText>[1] & { readonly piece?: string | null },
  ): string {
    const { address, line } = this.questionConversation(asker)
    const task = request.piece == null ? null : this.onePieceAsItStandsNow(request.piece)
    return outboundQuestionText(
      { called: this.whatToCallTheConversation(asker), address, line },
      {
        ...request,
        prompt: questionPromptForModel(request.prompt, request.files),
        label: request.label ?? task?.label,
        taskTitle: task?.title,
      },
      this.questionConversation(receiver).line,
    )
  }

  /**
   * ⚑ **Put an agent's `ask_question` question into the conversation it asked** (394).
   *
   * ## ⛔ It goes through `queueMessage`, which is reuse rather than a shortcut
   *
   * ⚠️ **Work arrives in a child as a `user_turn`; a reply arrives in a parent the same way; so does
   * a question.** `queueMessage` already sends when the target is idle, holds when it is busy,
   * records both in the ledger, and renders in both providers' transcripts — which is criterion 9's
   * *"rendered in both transcripts"* with nothing added.
   *
   * 🔴 **`'question'` names what is held**, and {@link MAILBOX_KINDS} argues why. ⚠️ It asked for
   * a slot beside the work until D-010, which gave every message one.
   *
   * ⚑ **Called as {@link THE_APP_ITSELF}**, so the question lands as this app's words about the
   * asker's question — and no message is work since D-016: a piece is given only by `give_work`.
   *
   * ⚠️ **Nothing is rethrown.** The routing row is already written; letting a delivery failure
   * escape would take it out through `deliver`, which is the event pump for every session.
   *
   * ⚑ **D-017 · R1 — a recipient that is not running is started** ({@link deliverWhenItRuns}): it
   * was skipped here, and the asker was told nothing.
   */
  private async deliverQuestion(
    asked: string,
    parent: string,
    verdict: {
      id: string
      originalOpening: AskLedgerReference
      prompt: string
      questions: readonly UserInputQuestion[]
      files?: SendReceipt['attachments']
      /** ⚑ **D-016 · the label of the piece it is about.** */
      label?: string | null
      /**
       * ⚑ **D-016 · commit 6 · R4 — the piece it is about, by id** — what the recipient's turn
       * drives ({@link thePieceTheseWordsDrive}). ⛔ Absent for a question about no piece.
       */
      piece?: string | null
    },
  ): Promise<{ readonly to: string; readonly state: SendRecipientState }> {
    // ⚑ **D-016 · commit 6 · R4 — the piece it is about**, which the recipient's turn drives.
    const piece = verdict.piece ?? null
    const label = verdict.label ?? null
    // ⚑ …and the question itself, by its request id ({@link TurnFacts.asks}).
    const about = {
      asks: { asker: asked, requestId: verdict.id, originalOpening: verdict.originalOpening },
      ...(piece === null || label === null ? {} : { aboutPiece: { piece, label } }),
    }
    const facts = { carriedFor: asked, ...about }
    let to = this.theOneInItsPlace(parent)
    try {
      const wordsFor = (recipient: string): string =>
        this.outboundQuestionWords(asked, recipient, verdict)
      const deliveryState = (outcome: QueueOutcome): SendRecipientState =>
        outcome.outcome === 'sent'
          ? { kind: 'started' }
          : this.stateOfARecordedMessage(to, outcome.messageId)
      const deliverNow = async (): Promise<SendRecipientState> => {
        const outcome = await this.queueMessage(
          to,
          wordsFor(to),
          THE_APP_ITSELF,
          [],
          'question',
          facts,
        )
        to = this.theOneInItsPlace(to)
        return deliveryState(outcome)
      }
      if (!this.takesADeliveryNow(to)) {
        const state = await this.afterWhatArrivedFirst<SendRecipientState | null>(to, async () => {
          to = this.theOneInItsPlace(to)
          if (this.takesADeliveryNow(to)) return null
          const kept = await this.keptUntilItStarts(to, wordsFor(to), facts, 'question')
          await this.ensureRunning(to, null)
          await this.slots.get(to)?.session?.flushing
          return deliveryState(kept)
        })
        if (state !== null) return { to, state }
      }
      const state = await deliverNow()
      return { to, state }
    } catch (error) {
      console.warn(
        `runtime host could not deliver ${asked}'s question ${verdict.id} to ${parent}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
      return { to, state: this.sendFailedAfterRecording(error) }
    }
  }

  private questionWakeIds(asker: string, question: string) {
    const key = Buffer.from(questionKey(asker, question)).toString('base64url')
    return {
      reminder: `msg_owed_${key}`,
      notice: `msg_unanswered_${key}`,
      stoppedNotice: `msg_answerer_stopped_${key}`,
    }
  }

  private questionReminderProgress(answererIds: readonly string[], id: string) {
    for (const target of answererIds) {
      const progress = this.deps.store.queuedPromptProgress(target, id, 'an-answer-is-still-owed')
      if (progress !== 'missing') return progress
    }
    return 'missing'
  }

  private isAnUnforwardedAppQuestion(
    asker: string,
    id: string,
    answererIds: readonly string[],
    ledgerOf: (conversation: string) => ItsLedger = this.oneLedgerReadPerAnswer(),
  ): boolean {
    const original = ledgerOf(asker).raised.get(id)
    return (
      original?.raisedBy === 'this-app' &&
      original.passedUpFrom === null &&
      !answererIds.some((answerer) =>
        [...ledgerOf(answerer).raised.values()].some((raised) => raised.passedUpFrom === id),
      )
    )
  }

  private questionHasStalled(
    asker: string,
    id: string,
    answererIds: readonly string[],
    ledgerOf: (conversation: string) => ItsLedger = this.oneLedgerReadPerAnswer(),
  ): boolean {
    return (
      this.isAnUnforwardedAppQuestion(asker, id, answererIds, ledgerOf) &&
      this.questionReminderProgress(answererIds, this.questionWakeIds(asker, id).reminder) ===
        'turn-ended'
    )
  }

  private stalledQuestionRecipient(request: RoutedRequest) {
    if (
      request.parent === null ||
      !REQUEST_IS_OPEN[request.state] ||
      request.escalatedAt !== null ||
      (request.went.is !== 'the-parent' && request.went.is !== 'the-agent-the-asker-named')
    ) {
      return undefined
    }
    const answerer = this.theOneInItsPlace(request.parent)
    const answererIds = this.theIdsItStandsFor(answerer)
    if (!this.questionHasStalled(request.askedBy, request.requestId, answererIds)) {
      return undefined
    }
    const { address, title } = this.questionConversation(answerer)
    return { address, title }
  }

  private wakeForOwedQuestions(
    session: HostedSession,
    terminal: NonNullable<HostedSession['questionWakeDue']>,
  ): void {
    try {
      this.queueOwedQuestionReminders(session, terminal)
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) {
        console.warn(`Could not check which answers ${session.id} owes: ${errorMessage(error)}`)
      }
    }
  }

  private queueOwedQuestionReminders(
    session: HostedSession,
    terminal: NonNullable<HostedSession['questionWakeDue']>,
  ): void {
    const ledgerOf = this.oneLedgerReadPerAnswer()
    const owed = this.oneOwedReadPerAnswer(ledgerOf)(session.id)
    if (owed.length === 0) return
    const last = this.deps.store.lastEndedTurn(session.id)
    const stoppedByPerson =
      last?.endedAt === terminal.at &&
      last.who === 'a-person' &&
      (last.how === 'it-finished' || last.how === 'it-was-stopped') &&
      this.deps.store.lastAskToStop(session.id, undefined, 'work_interrupted')?.turn ===
        'the-turn-that-ended-last'
    if (
      !stoppedByPerson &&
      (!terminal.completed || last?.how !== 'it-finished' || last.who !== null)
    )
      return

    const waiting = new Set(
      [...session.mailbox, ...session.handingOver].flatMap(({ asks }) =>
        asks === undefined ? [] : [questionKey(asks.asker, asks.requestId)],
      ),
    )
    const answererIds = this.theIdsItStandsFor(session.id)
    for (const { askedBy, requestId } of owed) {
      if (waiting.has(questionKey(askedBy, requestId))) continue
      if (!this.isAnUnforwardedAppQuestion(askedBy, requestId, answererIds, ledgerOf)) continue
      const { reminder, notice, stoppedNotice } = this.questionWakeIds(askedBy, requestId)
      const progress = stoppedByPerson
        ? undefined
        : this.questionReminderProgress(answererIds, reminder)
      if (stoppedByPerson || progress === 'turn-ended') {
        void this.tellTheAskerItWentUnanswered(
          session.id,
          askedBy,
          requestId,
          stoppedByPerson ? stoppedNotice : notice,
          stoppedByPerson,
        ).catch((error: unknown) => {
          console.warn(
            `The unanswered-question notice could not reach ${askedBy}: ${errorMessage(error)}`,
          )
        })
      } else if (progress === 'missing') {
        const { address, title } = this.questionConversation(askedBy)
        this.holdUntilItStarts(
          session.id,
          `Question ${requestId} from conversation ${address} · ${title} is still open. Answer it with answer_question, using asked_by ${address}, or give cannot_answer with your reason.`,
          {
            carriedFor: askedBy,
            asks: { asker: askedBy, requestId },
            appNotice: 'an-answer-is-still-owed',
          },
          'question',
          undefined,
          reminder,
        )
      }
    }
  }

  private questionConversation(conversation: string) {
    return describeConversation(
      this.deps.store,
      conversation,
      this.theServiceOf(conversation) !== null,
    )
  }

  private async tellTheAskerItWentUnanswered(
    answerer: string,
    asker: string,
    question: string,
    id: string,
    stoppedByPerson: boolean,
  ): Promise<void> {
    await this.afterWhatArrivedFirst(this.theOneInItsPlace(asker), async () => {
      if (this.howItsQuestionEnded(asker, question) !== null) return
      const ledgers = this.oneLedgerReadPerAnswer()
      if (
        !this.isAnUnforwardedAppQuestion(asker, question, this.theIdsItStandsFor(answerer), ledgers)
      )
        return
      if (
        stoppedByPerson &&
        !this.oneOwedReadPerAnswer(ledgers)(answerer).some(
          (owed) => owed.askedBy === asker && owed.requestId === question,
        )
      )
        return
      const to = this.theOneInItsPlace(asker)
      const notice = stoppedByPerson ? 'an-answerer-was-stopped' : 'a-question-stayed-unanswered'
      const kept = this.theIdsItStandsFor(to).some(
        (thread) => this.deps.store.queuedPromptProgress(thread, id, notice) !== 'missing',
      )
      if (kept) return
      const { address, title } = this.questionConversation(answerer)
      const where = await new Promise<WhereHeldWordsWait>((resolve) =>
        this.holdUntilItStarts(
          to,
          stoppedByPerson
            ? `Conversation ${address} · ${title} was stopped by the person before answering question ${question}.`
            : `Conversation ${address} · ${title} didn't answer question ${question} after a reminder.`,
          { unansweredQuestion: { asker, requestId: question }, appNotice: notice },
          'notice',
          resolve,
          id,
        ),
      )
      if (where === 'its-ledger' && !this.keptStopped(to)) {
        await this.ensureRunning(to, null)
      }
    })
  }

  /**
   * 🔴 **D-009 · F012 — the asker withdraws a question it asked** (ruling 5). ⚑ The fold's
   * `withdrawn`; an answer that arrives later is refused as over. ⛔ Only its OWN open question —
   * one this conversation raised (`question_asked`), never a provider's card or somebody else's.
   */
  withdrawQuestion(input: { requestId: string }, by: Caller): WithdrawQuestionOutcome {
    const refused: WithdrawQuestionOutcome = {
      ok: false,
      refusal: refuseQuestion('no-open-question-you-asked-by-that-name', {
        question: input.requestId,
      }),
    }
    const speaking = sessionSpeakingAs(by)
    if (speaking === null) return refused
    const session = this.slots.get(speaking)?.session ?? null
    if (session === null) return refused
    const rows = this.deps.store
      .routedRequestsOf(speaking)
      .filter((one) => one.requestId === input.requestId)
    const open = rows.some((one) => REQUEST_IS_OPEN[one.state])
    const asked = this.deps.store.questionsRaisedIn(speaking).get(input.requestId)
    // Only the caller's own app question may expose its known ending and answer delivery.
    const ended = open || asked?.raisedBy !== 'this-app' ? undefined : rows.at(-1)
    if (ended !== undefined && !REQUEST_IS_OPEN[ended.state]) {
      return {
        ok: false,
        refusal: refuseQuestion('no-open-question-you-asked-by-that-name', {
          question: input.requestId,
          state: ended.state,
          ...(ended.endedAt === null ? {} : { at: ended.endedAt }),
          ...(ended.state === 'answered' || ended.state === 'rejected'
            ? { itsAnswer: this.whereItsAnswerIs(session, input.requestId) }
            : {}),
        }),
      }
    }
    if (!open || asked?.raisedBy !== 'this-app') return refused
    this.publishOurs(session, { type: 'question_withdrawn', requestId: input.requestId })
    this.theWorldMoved('work')
    return { ok: true, question: input.requestId }
  }

  /**
   * ⚑ **F026 · where an agent's answer to a question `asker` asked came from, when not from it
   * alone** — the asker had addressed it to a person (its own ledger's routing), and `answerer`
   * answers in their place; or `answerer` had passed it up ({@link QuestionAskedEvent.passedUpFrom})
   * and a person answered it there, as `answerer`'s own ledger's decision on that question says.
   * `null` otherwise.
   */
  private whereAnAnswerCameFrom(
    asker: string,
    requestId: string,
    answerer: string,
  ): AnAnswersOrigin | null {
    // ⚑ **A person's answer where it was passed up, first**: a question asked of a person and passed
    // up again was still decided by a person. ⚠️ Read in `answerer`'s own ledger only, so a
    // conversation that took a passer's place (D-017 · R10) is not credited with its answer: a
    // sentence missed, never a false one.
    for (const [passedUp, words] of this.deps.store.questionsRaisedIn(answerer)) {
      if (words.passedUpFrom !== requestId) continue
      const decided = this.deps.store.theDecisionOn(answerer, passedUp)
      if (decided?.outcome === 'answered' && decided.by?.who === 'a-person') {
        return 'a-person-answered-it-where-it-was-passed-up'
      }
    }
    const routed = this.deps.store
      .routedRequestsOf(asker)
      .filter((one) => one.requestId === requestId)
      .at(-1)
    return routed?.went.is === 'the-person-the-asker-named' ? 'asked-of-a-person' : null
  }

  /**
   * ⚑ **F026** — {@link whereAnAnswerCameFrom}, read where an answer is about to be delivered: ⛔ a
   * read that fails costs the sentence about where the answer came from, never the answer.
   */
  private whereAnAnswerCameFromSaid(
    asker: string,
    requestId: string,
    answerer: string,
  ): AnAnswersOrigin | null {
    try {
      return this.whereAnAnswerCameFrom(asker, requestId, answerer)
    } catch (error) {
      console.warn(
        `runtime host could not read where the answer to ${requestId} came from: ${errorMessage(error)}`,
      )
      return null
    }
  }

  /**
   * ⚑ **F020 · where the answer to a question this asker asked is** — held for it, in its mailbox
   * (found by the words every answer quotes its question by, {@link quotingTheQuestion}, which a held
   * message keeps across a restart) or still on its way there ({@link answersOnTheirWay}); else
   * already sent to it. ⚑ A held one comes in when the running turn ends — now, when that turn is
   * being stopped (an answer's stop since `c118ae04`, or anybody's) — ⚠️ but not at a usage limit,
   * where only a person's own words go before the reset.
   */
  private whereItsAnswerIs(session: HostedSession, requestId: string): AnAnswerOnItsWay {
    const quoting = quotingTheQuestion(requestId)
    const held =
      session.mailbox.some((one) => one.text.includes(quoting)) ||
      this.answersOnTheirWay.has(questionKey(session.id, requestId))
    if (!held) return 'already-sent'
    if (
      this.theResetItWaitsFor(session.provider, this.limitAccountOf(session.id, this.now())) !==
      null
    )
      return 'held-until-the-limit-resets'
    return session.stopStillAsked === null
      ? 'held-until-this-turn-ends'
      : 'held-and-this-turn-is-stopping'
  }

  private readonly questionsItRaises = new QuestionsItRaises(() => this.deps, {
    reconcileWork: (holders) => this.reconcileWork(holders),
    aPersonsWindowTakesIt: (sessionId, window) => this.aPersonsWindowTakesIt(sessionId, window),
    answersOnTheirWay: () => this.answersOnTheirWay,
    appendInTheTransaction: (conversation, event) =>
      this.appendInTheTransaction(conversation, event),
    deliverQuestion: (asked, parent, verdict) => this.deliverQuestion(asked, parent, verdict),
    emitOurs: (session, message) => this.emitOurs(session, message),
    ensureRunning: (sessionId, window) => this.ensureRunning(sessionId, window),
    headOf: (text, limit) => headOf(text, limit),
    heldBy: (conversation) => this.heldBy(conversation),
    holdUntilItStarts: (sessionId, text, facts, kind, kept, id, left) =>
      this.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left),
    itIsAService: (conversation) => this.itIsAService(conversation),
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    nameByItsWorkUnder: (conversation, piece) => this.nameByItsWorkUnder(conversation, piece),
    now: () => this.now(),
    pieceNamed: (spelled) => this.pieceNamed(spelled),
    prepareFilesForSend: (sender, paths, piece) => this.prepareFilesForSend(sender, paths, piece),
    prepareTextForSend: (sender, field, text, piece) =>
      this.prepareTextForSend(sender, field, text, piece),
    publishOurs: (session, event) => this.publishOurs(session, event),
    questionDestination: (address) => this.questionDestination(address),
    queueMessage: (sessionId, text, by, attachments, kind, facts, says, onRecipient) =>
      this.queueMessage(sessionId, text, by, attachments, kind, facts, says, onRecipient),
    receiptForSend: (facts) => this.receiptForSend(facts),
    recordAskRows: (session, events) => this.recordAskRows(session, events),
    rememberWordsHeldAtAStop: (sessionId, held) => this.rememberWordsHeldAtAStop(sessionId, held),
    runsNow: (sessionId) => this.runsNow(sessionId),
    sendFailedAfterRecording: (error) => this.sendFailedAfterRecording(error),
    slots: () => this.slots,
    takesADeliveryNow: (sessionId) => this.takesADeliveryNow(sessionId),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    theStopForAHeldAnswer: (asker, messageId, stopAs) =>
      this.theStopForAHeldAnswer(asker, messageId, stopAs),
    theWorldMoved: (what) => this.theWorldMoved(what),
    whereAnAnswerCameFromSaid: (asker, requestId, answerer) =>
      this.whereAnAnswerCameFromSaid(asker, requestId, answerer),
    withWhatItsStopLeft: (asked) => this.withWhatItsStopLeft(asked),
    wordsThisAppHolds: (sessionId, text, facts, kind, id, left) =>
      this.wordsThisAppHolds(sessionId, text, facts, kind, id, left),
    writeRecord: (sessionId, table, write) => this.writeRecord(sessionId, table, write),
  })

  private theWordsOf(...asked: Parameters<QuestionsItRaises['theWordsOf']>) {
    return this.questionsItRaises.theWordsOf(...asked)
  }

  private deliverAnswer(...answered: Parameters<QuestionsItRaises['deliverAnswer']>) {
    return this.questionsItRaises.deliverAnswer(...answered)
  }

  raiseAQuestion(...asked: Parameters<QuestionsItRaises['raiseAQuestion']>): Promise<AskOutcome> {
    return this.questionsItRaises.raiseAQuestion(...asked)
  }

  private pieceForPersonOrParentAsk(
    ...asked: Parameters<QuestionsItRaises['pieceForPersonOrParentAsk']>
  ) {
    return this.questionsItRaises.pieceForPersonOrParentAsk(...asked)
  }

  private readonly actionsAndTakeBacks = new ActionsAndTakeBacks(() => this.deps, {
    slots: () => this.slots,
    heldAtAStop: () => this.heldAtAStop,
    ledgerWrites: () => this.ledgerWrites,
    startupRepairs: () => this.startupRepairs,
    now: () => this.now(),
    aPersonAnswersAQuestionThisAppAsked: (askedBy, requestId, asked, response, by) =>
      this.aPersonAnswersAQuestionThisAppAsked(askedBy, requestId, asked, response, by),
    keepFilesForSend: (conversation, spelled) => this.keepFilesForSend(conversation, spelled),
    oneQuestionReadPerAnswer: (unread) => this.oneQuestionReadPerAnswer(unread),
    pieceForPersonOrParentAsk: (conversation, named, who) =>
      this.pieceForPersonOrParentAsk(conversation, named, who),
    pieceNamed: (spelled) => this.pieceNamed(spelled),
    prepareTextForSend: (sender, field, text, piece) =>
      this.prepareTextForSend(sender, field, text, piece),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    raiseAQuestion: (input, by) => this.raiseAQuestion(input, by),
    recordMadeFiles: (piece, files, addedBy, at) => this.recordMadeFiles(piece, files, addedBy, at),
    settleBeforeUse: (owner) => this.settleBeforeUse(owner),
    takeQueuedBack: (session, queued, why) => this.takeQueuedBack(session, queued, why),
    theIdsItStandsFor: (sessionId) => this.theIdsItStandsFor(sessionId),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    theWordsOf: (askedBy, requestId) => this.theWordsOf(askedBy, requestId),
    theWorldMoved: (what) => this.theWorldMoved(what),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    whatWaitsForItsStart: (sessionId, messageId) => this.whatWaitsForItsStart(sessionId, messageId),
    whatItsLedgerHoldsForItsStart: (sessionId) => this.whatItsLedgerHoldsForItsStart(sessionId),
    writeIntoItsLedger: (sessionId, row, landed) => this.writeIntoItsLedger(sessionId, row, landed),
    writeRecord: (sessionId, table, write) => this.writeRecord(sessionId, table, write),
    writeTheRecord: (sessionId, table, write) => this.writeTheRecord(sessionId, table, write),
  })

  requestAnAction(
    input: {
      readonly piece: string | null
      readonly action: string
      readonly files: readonly string[]
    },
    by: Caller,
  ): Promise<AskOutcome> {
    return this.actionsAndTakeBacks.requestAnAction(input, by)
  }

  answerAction(
    sessionId: string,
    requestId: string,
    done: boolean,
    note: string | null,
    by: Caller,
  ): Promise<AnswerAck> {
    return this.actionsAndTakeBacks.answerAction(sessionId, requestId, done, note, by)
  }

  private endThePiece(
    owner: string,
    row: WorkTakenBackEvent | WorkClosedEvent,
    ending: QuestionEndedWithItsPieceEvent['ending'],
    copies: PassedUpCopies,
  ): void {
    return this.actionsAndTakeBacks.endThePiece(owner, row, ending, copies)
  }

  private writeThePiecesEnding(
    owner: string,
    row: WorkTakenBackEvent | WorkClosedEvent,
    ending: QuestionEndedWithItsPieceEvent['ending'],
    copies: PassedUpCopies,
  ): () => void {
    return this.actionsAndTakeBacks.writeThePiecesEnding(owner, row, ending, copies)
  }

  private appendInTheTransaction(conversation: string, event: IntoItsLedger): () => void {
    return this.actionsAndTakeBacks.appendInTheTransaction(conversation, event)
  }

  private theNamedChildPiece(piece: string): WorkRow | null {
    return this.actionsAndTakeBacks.theNamedChildPiece(piece)
  }

  private untilTheCopiesCanBeEnded(row: WorkRow | null): Promise<void> | null {
    return this.actionsAndTakeBacks.untilTheCopiesCanBeEnded(row)
  }

  private theCopiesToEnd(
    owner: string,
    piece: string,
  ):
    | { readonly ok: true; readonly copies: PassedUpCopies }
    | {
        readonly ok: false
        readonly because: TheCopiesRefusal
        readonly detail?: { readonly unreadQuestion: UnreadQuestion }
      } {
    return this.actionsAndTakeBacks.theCopiesToEnd(owner, piece)
  }

  private endTheCopies(
    copies: PassedUpCopies,
    ending: QuestionEndedWithItsPieceEvent['ending'],
  ): () => void {
    return this.actionsAndTakeBacks.endTheCopies(copies, ending)
  }

  private readonly stallNotices = new StallNotices(() => this.deps, {
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    arrivals: () => this.arrivals,
    askAgainOnceItArrived: () => this.askAgainOnceItArrived,
    heldAsLastRead: () => this.heldAsLastRead,
    launches: () => this.launches,
    slots: () => this.slots,
    startComingAfterTheRestart: () => this.startComingAfterTheRestart,
    aTurnRunsIn: (session) => this.aTurnRunsIn(session),
    ensureRunning: (sessionId, window) => this.ensureRunning(sessionId, window),
    keptStopped: (sessionId) => this.keptStopped(sessionId),
    itIsArchived: (sessionId) =>
      this.archived.has(sessionId) || this.settingAside.get(sessionId) === 'archive',
    limitAccountOf: (conversation, at) => this.limitAccountOf(conversation, at),
    mayReadTheTranscriptOf: (target) => this.mayReadTheTranscriptOf(target),
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    nameByItsWorkUnder: (conversation, piece) => this.nameByItsWorkUnder(conversation, piece),
    oneWaitReadPerAnswer: (ledger) => this.oneWaitReadPerAnswer(undefined, ledger),
    oneStateLedgerReadPerAnswer: () => this.oneStateLedgerReadPerAnswer(),
    piecesCoveredByProviderFailureNotice: (holder) =>
      this.piecesCoveredByProviderFailureNotice(holder),
    publishOurs: (session, event) => this.publishOurs(session, event),
    queueMessage: (sessionId, text, by, attachments, kind, facts) =>
      this.queueMessage(sessionId, text, by, attachments, kind, facts),
    runsNow: (sessionId) => this.runsNow(sessionId),
    startable: (sessionId) => this.startable(sessionId),
    theExchangeShownWith: (piece) => this.theExchangeShownWith(piece),
    theIdsItStandsFor: (sessionId) => this.theIdsItStandsFor(sessionId),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    theResetItWaitsFor: (provider, account) => this.theResetItWaitsFor(provider, account),
    theWorldMoved: (what) => this.theWorldMoved(what),
    whatStillRunsIn: (sessionId) => this.whatStillRunsIn(sessionId),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    upSince: () => this.upSince,
    repairingStartup: () => this.repairingStartup,
  })

  private tellWhoeverGaveTheWork(
    /** ⚑ **702 · the conversation HOLDING the work, by id** — this method only ever reads the id. */
    holder: string,
  ): void {
    return this.stallNotices.tellWhoeverGaveTheWork(holder)
  }

  private sayWhenItsWorkMoved(holder: string, composed: readonly PieceRow[]): void {
    return this.stallNotices.sayWhenItsWorkMoved(holder, composed)
  }

  private sayWhetherALevelMovedItsWork(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'background_work' | 'scheduled_work' }>,
  ): void {
    return this.stallNotices.sayWhetherALevelMovedItsWork(session, event)
  }

  private takeWhatItHolds(holder: string): void {
    return this.stallNotices.takeWhatItHolds(holder)
  }

  private whatItHolds(holder: string): readonly PieceRow[] {
    return this.stallNotices.whatItHolds(holder)
  }

  private tellAboutWorkItGaveOut(session: HostedSession): void {
    return this.stallNotices.tellAboutWorkItGaveOut(session)
  }

  private takeBackWhatALaterFactMadeFalse(
    piece: PieceAConversationGave,
    fact: WhatMadeItFalse,
  ): void {
    return this.actionsAndTakeBacks.takeBackWhatALaterFactMadeFalse(piece, fact)
  }

  takeBackWhatItsQuestionMadeFalse(
    input: { readonly agent: string; readonly piece: string },
    by: Caller,
  ): void {
    return this.actionsAndTakeBacks.takeBackWhatItsQuestionMadeFalse(input, by)
  }

  /**
   * One answer of the person's queue, composed once per {@link personsVersion} and shared by every
   * caller at that version. Another connection's commit is checked for first. An answer that
   * skipped rows it could not read, or a composition that moved the version, is said once and
   * composed again at the next ask.
   */
  /** The listing's inputs moved: what a window holds of it is older than the next answer. */
  private moveTheListing(): void {
    this.listingVersion++
    this.publicationSeq++
  }

  /** The person's queue's inputs moved: what a window holds of it is older than the next answer. */
  private moveThePersons(): void {
    this.personsVersion++
    this.publicationSeq++
    this.waitingCount.mayHaveMoved()
  }

  /**
   * 731 · **how much waits on a person**, in the main process: the queue's questions, decisions,
   * instruction asks, server requests and replies ({@link readWorkspace}'s count), the work that
   * needs a look, the agents whose provider must be chosen, and the cards a running conversation
   * holds that nothing routed. ⚑ One number for the Dock and every window; the page's rows are
   * drawn from the page's own reads.
   */
  waitingOnAPerson(): number {
    const reading = this.forAPerson(
      'waitingOnAPerson',
      () => {
        // The window's own reading of the same moment: one composition serves both.
        const queue = this.readWorkspace().needsYou
        const incidents = this.readWorkIncidentsForAPerson()
        const count = waitingTotal({
          queue: queue.counted === 'not-at-all' ? 0 : queue.count,
          incidents: incidents.rows.length,
          providers: this.agentKnowledge
            .identityUseNow(this.deps.store.agentIdentities())
            .filter((use) => use.runsOn.from === 'its-conversations-differ').length,
          unrouted: this.cardsNothingRouted(),
        })
        // A walk that skipped a whole record is short with no row to count: it counts as one.
        const unread =
          (queue.counted === 'short' ? Math.max(1, queue.unread) : 0) +
          this.instructionAsksCounted().rowsUnread +
          this.mcpServerRequestsCounted().rowsUnread +
          incidents.rowsUnread +
          (incidents.ledgersSkipped ?? 0)
        return { count, unread }
      },
      // A short answer is composed again at the next ask.
      (answer) => answer.unread === 0,
    )
    this.waitingRowsUnread = reading.unread
    return reading.count
  }

  /** A conversation parked on a card its provider holds, with no open routed request behind it. */
  private cardsNothingRouted(): number {
    let parked = 0
    for (const [id, slot] of this.slots) {
      if (onItsWayOut(slot) || slot.session?.handle.status() !== 'waiting_permission') continue
      if (!this.deps.store.routedRequestsOf(id).some((one) => REQUEST_IS_OPEN[one.state])) parked++
    }
    return parked
  }

  /** The number now, told to the Dock and the windows if it is not the one they were last told. */
  tellTheWaitingCount(): number | null {
    return this.waitingCount.tell()
  }

  /** This run's publisher, after another connection's commit is heard. */
  currentEpoch(): PublicationEpoch {
    this.deps.store.checkCommitted()
    return this.publicationEpoch
  }

  private forAPerson<T>(name: string, compose: () => T, complete?: (value: T) => boolean): T {
    return this.workspaceAnswers.forAPerson(name, compose, complete)
  }

  /**
   * One answer that reads what the listing reads, composed once per {@link listingVersion} and
   * shared by every caller at that version, like {@link forAPerson}.
   */
  private atTheListing<T>(name: string, compose: () => T, complete?: (value: T) => boolean): T {
    return this.workspaceAnswers.atTheListing(name, compose, complete)
  }

  /** The asks against agents' rules still waiting, read once per version of the person's queue. */
  private instructionAsksNow(): readonly InstructionAskWaiting[] {
    return this.instructionAsksCounted().rows
  }

  /** The same asks, with the rows the read could not take; a short read is read again. */
  private instructionAsksCounted(): CountedRows<InstructionAskWaiting> {
    return this.forAPerson('instructionAsksWaiting', () => {
      const unread = rowsUnreadOnce()
      const rows =
        this.windowRoutingReads.queue('instructions', unread) ??
        this.deps.store.instructionAsksWaiting(unread)
      return { rows, rowsUnread: unread.count }
    })
  }

  /** The MCP server requests still waiting, read once per version of the person's queue. */
  private mcpServerRequestsNow(): ReturnType<SessionStore['mcpServerRequestsWaiting']> {
    return this.mcpServerRequestsCounted().rows
  }

  /** The same requests, with the rows the read could not take; a short read is read again. */
  private mcpServerRequestsCounted(): CountedRows<McpServerRequestWaiting> {
    return this.forAPerson('mcpServerRequestsWaiting', () => {
      const unread = rowsUnreadOnce()
      const rows =
        this.windowRoutingReads.queue('servers', unread) ??
        this.deps.store.mcpServerRequestsWaiting(unread)
      return { rows, rowsUnread: unread.count }
    })
  }

  /** Compose a window answer only after its canonical routing snapshot was read off main. */
  async readForWindow<T>(
    answer: (floor?: ListingReadFloor & { refresh: boolean }) => T,
    kind: 'routes' | 'listing' = 'routes',
  ): Promise<T> {
    if (this.deps.windowReader === undefined) {
      this.deps.store.checkCommitted()
      return answer()
    }
    if (this.launches.closed) throw new WindowReadUnavailable()
    const compose = (result: WindowReadResult, floor?: ListingReadFloor, refresh = false): T => {
      if (result.kind !== kind || (result.kind !== 'routes' && result.kind !== 'listing'))
        throw new WindowReadMissed('worker-gone')
      if (refresh) this.listingKept = undefined
      try {
        return this.windowRoutingReads.run(result, () =>
          answer(floor === undefined ? undefined : { ...floor, refresh }),
        )
      } finally {
        if (refresh) this.listingKept = undefined
      }
    }
    return this.windowReads.withSlot(() => this.windowReads.query({ kind }, compose))
  }

  /** The first checkpoint once the first lists are read, then one every so often. */
  private keepTheWindowCheckpointNowAndThen(after = WINDOW_CHECKPOINT_FIRST_MS): void {
    this.windowCheckpointTimer = setTimeout(() => {
      this.keepTheWindowCheckpointNowAndThen(WINDOW_CHECKPOINT_EVERY_MS)
      void this.keepTheWindowCheckpoint()
    }, after)
    this.windowCheckpointTimer.unref?.()
  }

  /** Keeps the window reader's folds now ({@link WindowReadCache.keepCheckpoint}). */
  private async keepTheWindowCheckpoint(): Promise<void> {
    try {
      await this.windowReads.keepCheckpoint()
    } catch (error) {
      console.warn(`runtime host could not keep the window checkpoint: ${errorMessage(error)}`)
    }
  }

  /**
   * `read`'s rows if it settles within {@link reopenLeadsGraceMs}, else `null`; a later answer is
   * dropped. The read carries the launch's signal, so a close or quit ends it, and this, at once.
   */
  private withinTheLeadsGrace(
    read: Promise<readonly ThreadLeadRow[] | null>,
  ): Promise<readonly ThreadLeadRow[] | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), this.reopenLeadsGraceMs)
      // Never the reason this process stays alive, like every other bound in this app.
      if (typeof timer.unref === 'function') timer.unref()
      void read.then(
        (rows) => {
          clearTimeout(timer)
          resolve(rows)
        },
        () => {
          clearTimeout(timer)
          resolve(null)
        },
      )
    })
  }

  private readThreadLeads(
    sessionId: string,
    before: number,
    signal?: AbortSignal,
  ): Promise<readonly ThreadLeadRow[] | null> {
    return this.conversationInspection.readThreadLeads(sessionId, before, signal)
  }

  /** The person's questions, shared at the current version of the person's queue. */
  questionsForAPerson(): PersonsQuestionsRead<PersonsQuestion> {
    return this.forAPerson('questionsForAPerson', () => this.personsQuestions.questionsForAPerson())
  }

  /** The person's decisions, shared at the current version of the person's queue. */
  decisionsForAPerson(): LedgerWalk<PersonsDecision> {
    return this.forAPerson('decisionsForAPerson', () => this.personsQuestions.decisionsForAPerson())
  }

  private readonly providerLimitReads = new ProviderLimitReads(
    () => this.deps,
    ((host: RuntimeHost) => ({
      arrivals: () => this.arrivals,
      launches: () => this.launches,
      providerBlockSaid: () => this.providerBlockSaid,
      providerLimitFacts: () => this.providerLimitFacts,
      providerLimitLives: () => this.providerLimitLives,
      signInChangedAt: () => this.signInChangedAt,
      slots: () => this.slots,
      startsInFlight: () => this.startsInFlight,
      windowRoutingReads: () => this.windowRoutingReads,
      now: () => this.now(),
      forAPerson: (name, compose, complete) => this.forAPerson(name, compose, complete),
      instructionAsksNow: () => this.instructionAsksNow(),
      isCurrentLife: (session) => this.isCurrentLife(session),
      itsHolderIsStopped: (holder, answer) => this.itsHolderIsStopped(holder, answer),
      limitAccountOf: (conversation, at) => this.limitAccountOf(conversation, at),
      limitAccountSnapshot: () => this.limitAccountSnapshot(),
      mcpServerRequestsNow: () => this.mcpServerRequestsNow(),
      moveTheListing: () => this.moveTheListing(),
      nameByItsWorkUnder: (conversation, piece) => this.nameByItsWorkUnder(conversation, piece),
      oneCallingPerAnswer: () => this.oneCallingPerAnswer(),
      prepareProviderLimitFacts: (walk, at, epoch, confirmedThrough) =>
        this.prepareProviderLimitFacts(walk, at, epoch, confirmedThrough),
      publishStateIfChanged: (session) => this.publishStateIfChanged(session),
      shown: (walk, conversationOf) => this.shown(walk, conversationOf),
      stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
      theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
      usageInUse: () => this.usageInUse(),
      whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
      get providerLimitEpoch() {
        return host.providerLimitEpoch
      },
      set providerLimitEpoch(value: typeof host.providerLimitEpoch) {
        host.providerLimitEpoch = value
      },
      get providerLimitExpiry() {
        return host.providerLimitExpiry
      },
      set providerLimitExpiry(value: typeof host.providerLimitExpiry) {
        host.providerLimitExpiry = value
      },
    }))(this),
  )

  private prepareInitialProviderLimitFacts() {
    return this.providerLimitReads.prepareInitialProviderLimitFacts()
  }

  private acceptWorkerProviderLimits(
    ...args: Parameters<ProviderLimitReads['acceptWorkerProviderLimits']>
  ) {
    return this.providerLimitReads.acceptWorkerProviderLimits(...args)
  }

  private prepareProviderLimitFacts(
    ...args: Parameters<ProviderLimitReads['prepareProviderLimitFacts']>
  ) {
    return this.providerLimitReads.prepareProviderLimitFacts(...args)
  }

  private invalidateProviderLimitFacts() {
    return this.providerLimitReads.invalidateProviderLimitFacts()
  }

  private armProviderLimitExpiry() {
    return this.providerLimitReads.armProviderLimitExpiry()
  }

  private providerBlockDisclosure(
    ...args: Parameters<ProviderLimitReads['providerBlockDisclosure']>
  ) {
    return this.providerLimitReads.providerBlockDisclosure(...args)
  }

  private providerLimitDisclosures(
    ...args: Parameters<ProviderLimitReads['providerLimitDisclosures']>
  ) {
    return this.providerLimitReads.providerLimitDisclosures(...args)
  }

  private publishProviderLimitFactsSoon(
    ...args: Parameters<ProviderLimitReads['publishProviderLimitFactsSoon']>
  ) {
    return this.providerLimitReads.publishProviderLimitFactsSoon(...args)
  }

  limitsForAPerson() {
    return this.providerLimitReads.limitsForAPerson()
  }

  readLimitsForWindow() {
    return this.providerLimitReads.readLimitsForWindow()
  }

  readLimitsDisplay() {
    return this.providerLimitReads.readLimitsDisplay()
  }

  instructionAsksForAPerson() {
    return this.providerLimitReads.instructionAsksForAPerson()
  }

  mcpServerRequestsForAPerson() {
    return this.providerLimitReads.mcpServerRequestsForAPerson()
  }

  stalledWorkForAPerson() {
    return this.providerLimitReads.stalledWorkForAPerson()
  }

  private stalledWorkForAPersonComposed() {
    return this.providerLimitReads.stalledWorkForAPersonComposed()
  }

  stoppedWorkForAPerson() {
    return this.providerLimitReads.stoppedWorkForAPerson()
  }

  private stoppedWorkForAPersonComposed() {
    return this.providerLimitReads.stoppedWorkForAPersonComposed()
  }

  /**
   * The open pieces no other list shows a person, with what is wrong with each ({@link
   * WorkIncident}): a mark of waiting on purpose that names nothing it waits on; and work a person
   * gave that stopped — nothing drives it, it waits on nothing, and nothing is on its way to its
   * holder ({@link itsHolderIsStopped}). Oldest first. ⛔ A read: it changes nothing, and a row
   * leaves when the piece is driven again, says what it waits on, or ends.
   */
  /** One canonical read per holder, including roots whose waits are not folded pieces. */
  private reconciliationReading(
    onlyPiece?: string,
    holders?: ReadonlySet<string>,
    boundary?: { next: number },
  ) {
    const unread = rowsUnreadOnce()
    const rows: (ReconciliationPiece & {
      work: WorkRow
      title: string | null
      validWait: boolean
      recoveryIncident?: Pick<WorkIncident, 'kind' | 'since' | 'recovery'> | null
    })[] = []
    const named = onlyPiece === undefined ? null : this.deps.store.workById(onlyPiece)
    const owners =
      onlyPiece === undefined
        ? (holders ?? new Set(this.deps.store.reconciliationOwners()))
        : new Set(named === null ? [] : [named.owner])
    const all =
      onlyPiece === undefined
        ? this.deps.store.reconciliationWork(owners, unread)
        : named === null
          ? []
          : [named]
    const grouped = new Map<string, WorkRow[]>()
    for (const row of all) {
      const own = grouped.get(row.owner) ?? []
      own.push(row)
      grouped.set(row.owner, own)
    }
    const elsewhere = workRunningElsewhere(this)
    const driven = new Map<string, readonly string[]>()
    const logins = new Map<string, WorkRecoveryEvent | null>()
    for (const owner of owners) {
      if (!grouped.has(owner)) continue
      const local = rowsUnreadOnce()
      const note = (ordinal: Parameters<ReturnType<typeof local.in>>[0]) => {
        local.in(owner)(ordinal)
        unread.in(owner)(ordinal)
      }
      try {
        const counting = {
          in: (id: string) => (ordinal: Parameters<typeof note>[0]) => {
            local.in(id)(ordinal)
            unread.in(id)(ordinal)
          },
          get count() {
            return local.count
          },
          get ledgersSkipped() {
            return local.ledgersSkipped
          },
        }
        const ledgerOf = this.oneStateLedgerReadPerAnswer(counting)
        const givenOf = this.oneStateWorkOutReadPerAnswer(counting)
        const outstanding = this.oneWaitReadPerAnswer(counting, ledgerOf, givenOf)(owner)
        const held = new Map(
          composeWhatEachPieceIsWaitingOn(
            this.deps.store.openPiecesOf(owner, counting),
            () => outstanding,
          ).map((one) => [one.piece, one]),
        )
        const drivingNow = !this.nothingIsOnItsWayTo(owner, counting)
        // ⚑ **Card 584** — what is held for this owner, read once and only if a wait needs it.
        let heldForIt: readonly WaitingMessage[] | undefined
        const heldOnce = () => (heldForIt ??= this.deps.store.messagesWaitingIn(owner, counting))
        let stoppedByPerson: boolean | undefined
        let failureNoticePieces: ReadonlySet<string> | undefined
        for (const work of grouped.get(owner) ?? []) {
          const folded = held.get(work.piece)
          const completeRoot =
            work.parent === null ? this.deps.store.turnBlockRootLines(work.piece) : null
          const root = completeRoot === null ? null : this.deps.store.rootLines(work.piece)
          const line = root?.statusLine ?? folded?.statusLine ?? null
          const watched = new Set<string>()
          const waitProblem =
            line?.waiting === true && line.on !== undefined
              ? this.reconciliationWaitProblem(work, line.on, line.by, watched, boundary)
              : null
          // ⚑ **Card 584** — a wait whose reply is being handed to its holder is that reply's to end.
          const itsReplyIsOnItsWay =
            waitProblem === 'wait-target-ended' &&
            line?.on !== undefined &&
            this.theReplyIsOnItsWay(owner, line.on)
          // ⚑ …and a result kept only for its next start wakes nothing: the reminder does.
          const itsResultWaitsForAStart =
            drivingNow &&
            waitProblem === 'wait-target-ended' &&
            line?.on !== undefined &&
            this.itsResultWaitsForItsNextStart(owner, line.on, heldOnce)
          const one: ReconciliationPiece & {
            work: WorkRow
            title: string | null
            validWait: boolean
            recoveryIncident?: Pick<WorkIncident, 'kind' | 'since' | 'recovery'> | null
          } = {
            work,
            piece: work.piece,
            label: work.label,
            holder: owner,
            giver: work.givenBy,
            ...(folded?.messageId != null && folded.briefHandedOver !== true
              ? { unhandedBrief: folded.messageId }
              : {}),
            stalledBy: folded?.stalledBy ?? null,
            title: root?.title ?? folded?.title ?? work.title,
            disposition: 'unknown',
            issue: null,
            validWait: false,
            ...(watched.size === 0 ? {} : { waitsFor: [...watched] }),
            ...(waitProblem === null && line?.waiting === true && line.on?.kind === 'time'
              ? { waitDeadline: line.on.at }
              : {}),
          }
          if (work.parent === null ? root === null : folded === undefined) note('the-whole-ledger')
          if (
            local.count !== 0 ||
            local.ledgersSkipped !== 0 ||
            elsewhere.has(owner) ||
            (work.parent === null ? root === null : folded === undefined)
          ) {
            rows.push(one)
            continue
          }
          if (folded !== undefined && !TASK_IS_OPEN[folded.state]) {
            rows.push({ ...one, disposition: 'ended' })
            continue
          }
          if (
            folded?.providerTurnFailure !== undefined &&
            folded.giver !== null &&
            (failureNoticePieces ??= this.piecesCoveredByProviderFailureNotice(owner)).has(
              work.piece,
            )
          ) {
            rows.push({ ...one, disposition: 'waiting' })
            continue
          }
          // The upgrade cut covers only already-told stalls from the old holder ledger.
          if (
            folded?.state === 'stalled' &&
            line?.waiting !== true &&
            work.givenBy !== null &&
            (folded.stalledBecause === 'turn_ended'
              ? this.deps.store.legacyOrdinaryStallWasReported(owner, work.piece, work.givenBy)
              : this.deps.store.workReportedTo(work.givenBy).has(work.piece))
          ) {
            rows.push(one)
            continue
          }
          // 🔴 799 · a timed wait fires at its time even while this conversation owes the person
          // something: an agent waiting on the person still resumes its own timed work. Its newest
          // word decides (W1): a question about this piece, to the person or another agent, or a
          // piece it gave out, holds it only when asked or given after the timed wait was set. The
          // fold's three waits below are these same facts.
          const timedWaitSetAt =
            line?.waiting === true && line.on?.kind === 'time' && waitProblem !== null
              ? line.at
              : null
          const heldByThePerson = outstanding.aPerson && timedWaitSetAt === null
          const asked =
            timedWaitSetAt === null ? null : { ledger: ledgerOf(owner), since: timedWaitSetAt }
          const heldByAnAnswer =
            asked === null
              ? outstanding.answers.has(work.piece)
              : (
                  openQuestionsByWork(asked.ledger.routings, asked.ledger.raised).get(work.piece) ??
                  []
                ).some((one) => one.at >= asked.since)
          const heldByAChild =
            asked === null
              ? outstanding.childrenOpen.has(work.piece)
              : givenOf(owner).some(
                  (one) => one.parent === work.piece && one.givenAt >= asked.since,
                )
          if (
            heldByThePerson ||
            heldByAnAnswer ||
            heldByAChild ||
            (folded?.state.startsWith('waiting-on-') &&
              folded.state !== 'waiting-on-purpose' &&
              folded.state !== 'waiting-on-an-answer' &&
              folded.state !== 'waiting-on-a-person' &&
              folded.state !== 'waiting-on-a-worker')
          ) {
            rows.push({ ...one, disposition: 'waiting', validWait: true })
            continue
          }
          let issue: ReconciliationPiece['issue'] = null
          if (line?.waiting === true) {
            if (line.on === undefined) issue = { kind: 'wait-needs-classification', since: line.at }
            else {
              const problem = waitProblem
              if (problem === null) {
                rows.push({ ...one, disposition: 'waiting', validWait: true })
                continue
              }
              issue = {
                kind: problem,
                since: line.at,
                ...(line.on.kind === 'time' ? { due: true as const } : {}),
              }
            }
          } else if (folded?.state.startsWith('waiting-on-')) {
            rows.push({ ...one, disposition: 'waiting', validWait: true })
            continue
          } else if (
            folded?.stalledBecause != null &&
            folded.stalledAt !== null &&
            (work.givenBy === null ||
              folded.stalledBecause === 'message_never_sent' ||
              folded.stalledBecause === 'turn_ended')
          ) {
            issue = {
              kind:
                folded.stalledBecause === 'message_never_sent' ? 'notice-not-delivered' : 'stopped',
              cause: folded.stalledBecause,
              since: folded.stalledAt,
            }
          }
          if (issue !== null && line?.waiting === true && line.revision !== undefined)
            issue = {
              ...issue,
              waitKey: `${owner}:${this.deps.store.theActiveGeneration(owner)}:${line.revision}`,
            }
          const recovery = this.recoveryForPiece(work, driven, logins)
          const recovering = recovery?.kind === 'recovery-pending'
          if (recovery !== null && !recovering)
            issue = {
              kind: recovery.kind,
              since: recovery.since,
              ...(folded?.stalledBecause == null ? {} : { cause: folded.stalledBecause }),
            }
          const driving =
            recovering ||
            this.aReopenIsBeingDecidedFor.has(owner) ||
            this.reopeningForWhatWaited.has(owner) ||
            this.slots.get(owner)?.session?.reopeningOnTheCurrentSignIn === true ||
            (drivingNow && !itsResultWaitsForAStart) ||
            itsReplyIsOnItsWay
          rows.push({
            ...one,
            issue,
            recoveryIncident: recovery,
            ...(issue !== null && (stoppedByPerson ??= this.reconciliationStoppedByPerson(owner))
              ? { stoppedByPerson: true }
              : {}),
            disposition:
              local.count !== 0 || local.ledgersSkipped !== 0
                ? 'unknown'
                : driving
                  ? 'working'
                  : issue === null
                    ? 'waiting'
                    : 'unresolved',
          })
        }
      } catch (error) {
        skipTheLedger(owner, error, note)
      }
    }
    const neededNames = new Set<string>()
    for (const row of rows) {
      if (row.disposition === 'ended' || row.disposition === 'unknown') continue
      neededNames.add(row.holder)
      if (row.giver !== null) neededNames.add(row.giver)
      if (row.stalledBy?.asker != null) neededNames.add(row.stalledBy.asker)
    }
    let names: ReadonlyMap<string, string> | undefined
    const nameOf = (conversation: string): string => {
      // One narrow lookup only when this pass actually composes a notice.
      names ??= new Map(
        this.deps.store
          .reconciliationNames([...neededNames])
          .map((row) => [row.conversation, agentName(row.slug, [row])]),
      )
      return names.get(conversation) ?? AN_AGENT_THIS_APP_CANNOT_NAME
    }
    return {
      rows: rows.map((row) => ({ ...row, nameOf })),
      walk: 'every-conversation-that-holds-work' as const,
      ledgers: owners.size,
      rowsUnread: unread.count,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  private readonly reconciliationNotices = new ReconciliationNotices(() => this.deps, {
    slots: () => this.slots,
    windowIncidentReads: () => this.windowIncidentReads,
    wakeUps: () => this.wakeUps,
    launches: () => this.launches,
    startupRepairs: () => this.startupRepairs,
    startsInFlight: () => this.startsInFlight,
    heldAtAStop: () => this.heldAtAStop,
    workRunningElsewhere: () => workRunningElsewhere(this),
    now: () => this.now(),
    theIdsItStandsFor: (id) => this.theIdsItStandsFor(id),
    keptStopped: (id) => this.keptStopped(id),
    writeIntoItsLedger: (id, event, landed) => this.writeIntoItsLedger(id, event, landed),
    itIsAService: (id) => this.itIsAService(id),
    holdUntilItStarts: (id, text, facts, kind, kept, messageId) =>
      this.holdUntilItStarts(id, text, facts, kind, kept, messageId),
    runsNow: (id) => this.runsNow(id),
    ensureRunning: (id, window) => this.ensureRunning(id, window),
    takeQueuedBack: (session, queued, why) => this.takeQueuedBack(session, queued, why),
    theOneInItsPlace: (id) => this.theOneInItsPlace(id),
    reconciliationReading: (piece) => this.reconciliationReading(piece),
    reconciliationMayWake: (target) => this.reconciliationMayWake(target),
    reconciliationWords: (piece, receipt) => this.reconciliationWords(piece, receipt),
    wakeReconciliationRecipient: (target, stillGoes) =>
      this.wakeReconciliationRecipient(target, stillGoes),
    reconciliationNoticeStillGoes: (target, messageId, piece) =>
      this.reconciliationNoticeStillGoes(target, messageId, piece),
    providerFailureReceipt: (receipts, target, episode) =>
      this.providerFailureReceipt(receipts, target, episode),
    providerFailureRecipients: (holder, episode) => this.providerFailureRecipients(holder, episode),
    reconciliationStoppedByPerson: (target) => this.reconciliationStoppedByPerson(target),
    restartWakes: () => this.restartWakes,
    setRestartWakes: (wake) => {
      this.restartWakes = wake
    },
    lastPacedStart: () => this.lastPacedStart,
    setLastPacedStart: (at) => {
      this.lastPacedStart = at
    },
    startGapMs: () => this.startGapMs,
  })

  private reconciliationWaitProblem(
    work: WorkRow,
    on: WaitOn,
    by?: string | null,
    watched?: Set<string>,
    boundary?: { next: number },
  ): 'wait-target-ended' | 'wait-target-missing' | null {
    return this.reconciliationNotices.reconciliationWaitProblem(work, on, by, watched, boundary)
  }

  private reconciliationMayWake(target: string): boolean {
    return this.reconciliationNotices.reconciliationMayWake(target)
  }

  private reconciliationStoppedByPerson(target: string): boolean {
    return this.reconciliationNotices.reconciliationStoppedByPerson(target)
  }

  private keepReconciliation(
    owner: string,
    event: WorkReconciliationEvent | ProviderFailureReconciliationEvent,
  ): boolean {
    return this.reconciliationNotices.keepReconciliation(owner, event)
  }

  private reconciliationWords(piece: ReconciliationPiece, receipt: ReconciliationReceipt): string {
    return this.reconciliationNotices.reconciliationWords(piece, receipt)
  }

  private deliverReconciliation(
    piece: ReconciliationPiece,
    receipt: ReconciliationReceipt,
  ): Promise<boolean> {
    return this.reconciliationNotices.deliverReconciliation(piece, receipt)
  }

  private wakeReconciliationRecipient(target: string, stillGoes: () => boolean): Promise<boolean> {
    return this.reconciliationNotices.wakeReconciliationRecipient(target, stillGoes)
  }

  private reconciliationNoticeStillGoes(
    target: string,
    messageId: string,
    piece?: string,
  ): boolean {
    return this.reconciliationNotices.reconciliationNoticeStillGoes(target, messageId, piece)
  }

  private providerFailureNoticeStillGoes(
    target: string,
    messageId: string,
    holder: string,
  ): boolean {
    return this.reconciliationNotices.providerFailureNoticeStillGoes(target, messageId, holder)
  }

  private providerFailureReceipt(
    receipts: readonly HolderReconciliationReceipt[],
    target: string,
    episode: RecordedProviderFailure,
  ): ProviderFailureReconciliationEvent | undefined {
    return this.reconciliationNotices.providerFailureReceipt(receipts, target, episode)
  }

  private providerFailureRecipients(
    holder: string,
    episode: RecordedProviderFailure,
  ): ReturnType<ReconciliationNotices['providerFailureRecipients']> {
    return this.reconciliationNotices.providerFailureRecipients(holder, episode)
  }

  private piecesCoveredByProviderFailureNotice(holder: string): ReadonlySet<string> {
    const pieces = new Set<string>()
    try {
      const episode = this.deps.store.providerFailureEpisode(holder)
      if (typeof episode === 'string') return pieces
      const audience = this.providerFailureRecipients(holder, episode)
      if (audience.complete)
        for (const recipient of audience.recipients.values())
          for (const piece of recipient.pieces.keys()) pieces.add(piece)
    } catch {
      // Without the current audience, the ordinary reminders still apply.
    }
    return pieces
  }

  providerFailureForItsAsker(
    holder: string,
    asker: string,
  ): NonNullable<PieceRow['providerTurnFailure']> | null {
    return this.readQuestionFailure(holder, asker).questionFailure
  }

  private readQuestionFailure(
    holder: string,
    asker: string,
  ): Pick<AgentStatusRead, 'questionFailure' | 'failureEvidence'> {
    try {
      const evidence: ProviderFailureEvidence = { checkedTurnEndings: 0 }
      const episode = this.deps.store.providerFailureEpisode(holder, undefined, evidence)
      if (episode === 'unknown') return { questionFailure: null, failureEvidence: evidence }
      if (episode === 'none') return { questionFailure: null }
      const audience = this.providerFailureRecipients(holder, episode)
      const recipient = audience.recipients.get(this.theOneInItsPlace(asker))
      if (!audience.complete || recipient === undefined || recipient.questions.size === 0)
        return { questionFailure: null }
      return { questionFailure: { turnOrdinal: episode.terminalOrdinal, ...episode.cause } }
    } catch {
      return { questionFailure: null }
    }
  }

  /**
   * A fresh Give records its conversation and this exact pair together before starting it.
   * A new brief in an existing conversation and a service assignment have other ledger shapes.
   */
  private originalBriefForItsStart(holder: string):
    | (QueuedMessageEvent & {
        kind: 'work'
        piece: string
        messageId: string
        at: number
      })
    | null {
    const store = this.deps.store
    const giver = store.parentOf(holder)
    if (giver === null) return null
    const given = store.newestOfType?.(holder, 'work_given', 3, 1)
    if (
      given?.event.type !== 'work_given' ||
      given.event.givenBy !== giver ||
      given.event.messageId === undefined
    )
      return null
    const queued = store.newestOfType?.(holder, 'message_queued', given.ordinal, given.ordinal - 1)
    if (
      queued?.at !== given.at ||
      queued.event.type !== 'message_queued' ||
      queued.event.kind !== 'work' ||
      queued.event.forItsNextStart !== true ||
      queued.event.rebrief === true ||
      queued.event.piece !== given.event.piece ||
      queued.event.messageId !== given.event.messageId ||
      queued.event.label !== given.event.label ||
      (given.ordinal === 2 && store.newestOfType?.(holder, 'titled', 1) == null)
    )
      return null
    return {
      ...queued.event,
      piece: given.event.piece,
      kind: 'work',
      messageId: given.event.messageId,
      at: queued.at,
    }
  }

  private reconcileFirstBriefNotices(
    rows: readonly (ReconciliationPiece & { readonly validWait: boolean })[],
  ): ReadonlySet<string> {
    const abandonments = new Set<string>()
    const original = new Map<string, ReturnType<RuntimeHost['originalBriefForItsStart']>>()
    const now = this.now()
    for (const row of rows) {
      const abandoned =
        row.issue?.kind === 'notice-not-delivered' && row.issue.cause === 'message_never_sent'
      if (
        row.giver === null ||
        row.unhandedBrief === undefined ||
        row.disposition === 'ended' ||
        row.disposition === 'unknown' ||
        row.validWait ||
        row.stoppedByPerson === true ||
        (row.issue !== null && !abandoned)
      )
        continue
      const holder = row.holder
      try {
        let brief = original.get(holder)
        if (brief === undefined) {
          brief = this.originalBriefForItsStart(holder)
          original.set(holder, brief)
        }
        if (brief === null || brief.piece !== row.piece || brief.messageId !== row.unhandedBrief)
          continue
        const fromEarlierRun = brief.at < this.upSince
        const slot = this.slots.get(holder)
        const session = slot?.session
        const stillStarting = slot !== undefined && slot.session === null && !onItsWayOut(slot)
        const confirmingBrief =
          session != null &&
          (session.handingOver.some((queued) => queued.id === brief.messageId) ||
            (session.flushing !== null &&
              session.handle.status() === 'idle' &&
              session.mailbox[0]?.id === brief.messageId))
        if (!fromEarlierRun && !stillStarting && !confirmingBrief) continue
        if (
          this.deps.store.whatBecameOfAMessage(holder, brief.messageId, fromEarlierRun) !==
          'waiting'
        )
          continue
        // Do not feed a first brief abandoned on restart into the ordinary stall reminder,
        // which wakes the holder. Only the giver needs to hear about this uncertain handoff.
        if (fromEarlierRun && abandoned) abandonments.add(brief.piece)
        if (now - brief.at < FIRST_BRIEF_OBSERVATION_MS || !this.reconciliationMayWake(holder))
          continue
        if (session != null && !confirmingBrief) continue
        const recorded = this.deps.store.recordedOne(holder)
        if (
          recorded === null ||
          this.theResetItWaitsFor(recorded.provider, this.limitAccountOf(holder, now)) !== null
        )
          continue
        this.tellGiverOfItsUnstartedBrief(
          holder,
          brief,
          brief.messageId,
          fromEarlierRun ? 'restart-unconfirmed' : 'start-unconfirmed',
        )
      } catch (error) {
        console.warn(
          `runtime host could not check the first brief in ${holder}: ${errorMessage(error)}`,
        )
      }
    }
    return abandonments
  }

  private reconcileProviderFailureNotices(holders: ReadonlySet<string>): void {
    for (const holder of holders) {
      try {
        const episode = this.deps.store.providerFailureEpisode(holder)
        if (typeof episode === 'string') continue
        const audience = this.providerFailureRecipients(holder, episode)
        if (!audience.complete || audience.recipients.size === 0) continue
        const receipts = this.deps.store.reconciliationReceiptsForOwner(holder)
        for (const target of audience.recipients.keys()) {
          const prior = this.providerFailureReceipt(receipts, target, episode)
          if (prior !== undefined) {
            if (prior.outcome !== 'planned') continue
            const progress = this.deps.store.providerFailureNoticeProgress(target, prior.messageId)
            if (progress === 'running' || progress === 'turn-ended') {
              this.keepReconciliation(holder, { ...prior, outcome: 'delivered' })
              continue
            }
            if (progress !== 'retracted') continue
          }
          if (!this.reconciliationMayWake(target)) continue
          void this.afterWhatArrivedFirst(target, () =>
            this.deliverProviderFailureNotice(holder, target, episode),
          ).catch((error) =>
            console.warn(
              `runtime host could not tell ${target} about a failed turn: ${errorMessage(error)}`,
            ),
          )
        }
      } catch (error) {
        console.warn(`runtime host could not read ${holder}'s failed turn: ${errorMessage(error)}`)
      }
    }
  }

  private async deliverProviderFailureNotice(
    holder: string,
    target: string,
    expected: RecordedProviderFailure,
  ): Promise<void> {
    if (!this.reconciliationMayWake(target) || this.theOneInItsPlace(target) !== target) return
    const episode = this.deps.store.providerFailureEpisode(holder)
    if (
      typeof episode === 'string' ||
      episode.generation !== expected.generation ||
      episode.terminalOrdinal !== expected.terminalOrdinal
    )
      return
    const audience = this.providerFailureRecipients(holder, episode)
    const recipient = audience.recipients.get(target)
    if (!audience.complete || recipient === undefined) return
    const receipts = this.deps.store.reconciliationReceiptsForOwner(holder)
    const prior = this.providerFailureReceipt(receipts, target, episode)
    if (
      prior !== undefined &&
      (prior.outcome !== 'planned' ||
        this.deps.store.providerFailureNoticeProgress(target, prior.messageId) !== 'retracted')
    )
      return

    const { address, title } = this.questionConversation(holder)
    const pieces = [...recipient.pieces.values()].join(', ')
    const questions = [...recipient.questions].join(', ')
    const text =
      providerFailureDiagnosis(`Conversation ${address} · ${title}`, episode.cause.message) +
      (pieces === '' ? '' : `\n\nAffected tasks: ${pieces}.`) +
      (questions === '' ? '' : `\n\nUnanswered questions: ${questions}.`)
    const prepared = await this.prepareTextForSend(holder, 'provider failure notice', text)
    if (!prepared.ok) return
    const notice: ProviderFailureReconciliationEvent = prior ?? {
      type: 'work_reconciliation',
      incident: randomUUID(),
      kind: 'provider-turn-failed',
      episode: { generation: episode.generation, terminalOrdinal: episode.terminalOrdinal },
      since: this.now(),
      step: 'giver',
      outcome: 'planned',
      target,
      messageId: randomUUID(),
    }
    if (!this.keepReconciliation(holder, notice)) return
    const where = await new Promise<WhereHeldWordsWait>((resolve) =>
      this.holdUntilItStarts(
        target,
        prepared.text,
        { appNotice: 'a-provider-turn-failed', providerFailureHolder: holder },
        'notice',
        resolve,
        notice.messageId,
      ),
    )
    if (where === 'its-ledger')
      await this.wakeReconciliationRecipient(target, () =>
        this.providerFailureNoticeStillGoes(target, notice.messageId, holder),
      )
  }

  private dropObsoleteReconciliationNotices(session: HostedSession): void {
    for (const queued of [...session.mailbox]) {
      if (
        queued.authorship.appNotice === 'a-provider-turn-failed' ||
        queued.authorship.appNotice === 'a-given-brief-could-not-start'
      ) {
        const gone = this.whyItNoLongerGoes(session.id, queued)
        if (gone?.reason === 'retracted')
          this.takeQueuedBack(session, queued, { reason: gone.reason, detail: gone.detail })
        continue
      }
      if (queued.authorship.appNotice !== 'a-work-wait-needs-attention') continue
      if (!this.reconciliationNoticeStillGoes(session.id, queued.id, queued.about))
        this.takeQueuedBack(session, queued, {
          reason: 'retracted',
          detail:
            this.whyItNoLongerGoes(session.id, queued)?.detail ??
            NOTICE_MEANS['a-work-wait-needs-attention'],
        })
    }
  }

  private reconciliationPiecesForHolders(
    holders: ReadonlySet<string>,
    snapshot?: WindowReconciliationFolds,
  ): readonly ReconciliationPiece[] {
    if (this.launches.closed) return []
    const read = () => this.reconciliationReading(undefined, holders).rows
    const rows = snapshot === undefined ? read() : this.windowIncidentReads.run(read, snapshot)
    const abandonments = this.reconcileFirstBriefNotices(rows)
    return rows.filter((row) => !abandonments.has(row.piece))
  }

  private async prepareReconciliationOwners() {
    const read = await this.windowReads.readAtStamp({ kind: 'reconciliation-owners' })
    if (read === undefined) return undefined
    const { result } = read
    if (result.kind !== 'reconciliation-owners') return undefined
    return () => {
      if (this.launches.closed) return []
      return read.unmoved() ? result.owners : undefined
    }
  }

  private async prepareReconciliationPieces(holders: ReadonlySet<string>) {
    const query: WindowReadQuery = { kind: 'reconciliation-folds', holders: [...holders] }
    const read = await this.windowReads.readAtStamp(query)
    if (read === undefined) return undefined
    const { result } = read
    if (
      result.kind !== 'reconciliation-folds' ||
      result.owners.length !== holders.size ||
      result.owners.some((owner, index) => owner.sessionId !== query.holders[index])
    )
      return undefined
    // WorkReconciler invokes this after its await, immediately before applying the result.
    return () => {
      if (this.launches.closed) return []
      if (!read.unmoved()) return undefined
      this.windowIncidentReads.run(() => this.reconcileProviderFailureNotices(holders), result)
      // A failure notice recorded just now moves the writer, so the pieces are read here instead.
      return read.unmoved()
        ? this.reconciliationPiecesForHolders(holders, result)
        : this.reconciliationPiecesForHolders(holders)
    }
  }

  private reconcileWork(holders?: ReadonlySet<string>): void {
    if (this.launches.closed) return
    void this.workReconciler
      ?.run(holders)
      .catch((error) =>
        console.warn(`runtime host could not reconcile work: ${errorMessage(error)}`),
      )
  }

  /** Recovery reads the wake's own receipt and the work its cut turn actually drove. */
  private recoveryForPiece(
    work: WorkRow,
    driven: Map<string, readonly string[]>,
    logins: Map<string, WorkRecoveryEvent | null>,
  ): Pick<WorkIncident, 'kind' | 'since' | 'recovery'> | null {
    const piecesOn = (turn: string) => {
      const key = `${work.owner}:${turn}`
      let pieces = driven.get(key)
      if (pieces === undefined) {
        pieces = this.deps.store.reconciliationDrivenByTurn(work.owner, turn)
        driven.set(key, pieces)
      }
      return pieces
    }
    const cut = this.cutsAreReadable ? this.cutsKept.cuts[work.owner] : undefined
    if (
      cut !== undefined &&
      cut.state !== 'sent' &&
      this.deps.store.theNewestTurn(work.owner) === cut.turn &&
      piecesOn(cut.turn).includes(work.piece)
    ) {
      const failed =
        typeof cut.state === 'object' &&
        ['start-failed', 'start-uncertain', 'never-queued', 'handover-uncertain'].includes(
          cut.state.ended,
        )
      return {
        since: cut.cutAt,
        kind:
          typeof cut.state === 'string'
            ? 'recovery-pending'
            : failed
              ? 'recovery-failed'
              : 'recovery-declined',
        recovery: {
          because:
            cut.kind === 'limit'
              ? 'usage-limit'
              : cut.kind === 'program'
                ? 'program'
                : 'app-restart',
          // 🔴 **747 · what the wake will use**, not the turn's own reset alone.
          resumesAt:
            cut.kind !== 'limit'
              ? null
              : cut.state === 'pending'
                ? this.theResetALimitsCutWaitsFor(cut.provider, cut) || null
                : (cut.resetsAt ?? null),
        },
      }
    }
    if (!logins.has(work.owner))
      logins.set(work.owner, this.deps.store.reconciliationRecovery(work.owner))
    const login = logins.get(work.owner) ?? null
    if (
      login === null ||
      login.phase === 'sent' ||
      !login.pieces.includes(work.piece) ||
      this.deps.store.theNewestTurn(work.owner) !== login.turn
    )
      return null
    const pending =
      this.aReopenIsBeingDecidedFor.has(work.owner) || this.reopeningForWhatWaited.has(work.owner)
    return {
      since: login.since,
      kind:
        login.phase === 'pending'
          ? pending
            ? 'recovery-pending'
            : 'recovery-failed'
          : login.phase === 'failed'
            ? 'recovery-failed'
            : 'recovery-declined',
      recovery: { because: 'sign-in', resumesAt: null },
    }
  }

  private reconciliationReceiptsFor(
    pieces: readonly ReconciliationPiece[],
  ): ReadonlyMap<string, readonly ReconciliationReceipt[]> {
    const rows = new Map<string, readonly ReconciliationReceipt[]>()
    for (const piece of pieces) {
      try {
        rows.set(piece.piece, this.deps.store.reconciliationReceipts(piece.holder, piece.piece))
      } catch {
        /* An unread receipt supplies no authority to advance its ladder. */
      }
    }
    return rows
  }

  workIncidentsForAPerson(): LedgerWalk<WorkIncident> {
    return this.windowIncidentReads.run(() => this.readWorkIncidentsForAPerson())
  }

  /** Reads historical incident facts off main before composing with the current live state. */
  async workIncidentsForWindow(): Promise<LedgerWalk<WorkIncident>> {
    return this.incidentsForWindow(
      () => this.readWorkIncidentsForAPerson(),
      () => this.workIncidentsForAPerson(),
    )
  }

  /** Compose incident facts from the worker snapshot; a failed read stays failed. */
  private async incidentsForWindow<T>(
    compose: () => T,
    onMain: () => T = () => this.windowIncidentReads.run(compose),
  ): Promise<T> {
    if (this.launches.closed) throw new WindowReadUnavailable()
    if (this.deps.windowReader === undefined) return onMain()
    return this.windowReads.withSlot(() => {
      if (this.windowReads.incidentsPending()) throw new WindowReadUnavailable('busy')
      return this.windowReads.query({ kind: 'incidents' }, (result) => {
        if (result.kind !== 'incidents') throw new WindowReadMissed('worker-gone')
        return this.windowRoutingReads.run(result.routing, () =>
          this.windowIncidentReads.run(compose, result),
        )
      })
    })
  }

  /** All queue facts share one worker snapshot, then compose with live state at one publication. */
  async personsQueue(): Promise<PersonsQueueAnswer> {
    try {
      // Observe an already-resolved activation; never wait for the first list or provider starts.
      await Promise.resolve()
      const initial = this.initialReconciliation
      if (this.deps.windowReader !== undefined && initial !== undefined)
        await this.windowReads.withSlot(() => initial)
      if (this.deps.windowReader !== undefined) {
        try {
          return await this.incidentsForWindow(() =>
            this.personsQueueAssembled(this.stampedIncidents()),
          )
        } catch (error) {
          if (this.launches.closed) throw error
          return await this.readForWindow(() => this.personsQueueAssembled(null))
        }
      }
      let incidents: StampedIncidents | null = null
      try {
        incidents = await this.incidentsForWindow(() => this.stampedIncidents())
      } catch (error) {
        if (this.launches.closed) throw error
      }
      return await this.readForWindow(() => this.personsQueueAssembled(incidents))
    } catch (error) {
      return this.personsQueueRefused(errorMessage(error))
    }
  }

  /**
   * The rail can name recent conversations, and every one a person started, before their work and
   * state are folded: with many agents working, none of a person's own conversations may be among
   * the most recent.
   */
  listRecentConversations(): readonly RecentConversation[] {
    const { store } = this.deps
    const catalogued = [
      ...store.resumable(),
      ...store.unresumable().filter((row) => !row.foundInUserHome && !row.restoredFromBundle),
    ]
      .filter((row) => !this.archived.has(row.sessionId))
      .sort((one, other) => other.updatedAt - one.updatedAt)
    const recent = catalogued.slice(0, RECENT_CONVERSATION_PAGE_SIZE)
    const started = store.startedByAPerson()
    const theirs = catalogued
      .slice(RECENT_CONVERSATION_PAGE_SIZE)
      .filter((row) => started.has(row.sessionId))
    return [...recent, ...theirs].map(({ sessionId, profileId, provider, cwd, updatedAt }) => ({
      sessionId,
      profileId,
      provider,
      cwd,
      updatedAt,
      running: this.runningStateOf(sessionId),
      identity: this.readConversationIdentity(sessionId),
    }))
  }

  /**
   * Both halves of one composition, with the worker read's conservative publication floor.
   * Main-side metadata and live facts may be later; they do not advance that floor. A listing
   * is complete only if every row was read.
   */
  async listConversations(): Promise<ListingAnswer> {
    let answer: PublishedListing
    try {
      answer = await this.readForWindow((floor): PublishedListing => {
        const { resumable, unresumable, complete } = this.theListing()
        // A successful listing resumes pending state delivery, including when the listing was cached.
        if ([...resumable, ...unresumable].some((row) => this.statesToAsk.has(row.sessionId)))
          this.askTheFlush()
        const seq = floor?.seq ?? this.publicationSeq
        return {
          resumable,
          unresumable,
          ...(floor === undefined ? {} : { readAsOf: floor.read, refresh: floor.refresh }),
          published: {
            epoch: floor?.epoch ?? this.publicationEpoch,
            seq,
            covers: complete
              ? { population: 'listing', complete: true }
              : {
                  population: 'listing',
                  complete: false,
                  ids: [...resumable, ...unresumable].map((row) => row.sessionId),
                },
          },
        }
      }, 'listing')
    } catch (error) {
      return this.listingRefused(errorMessage(error))
    }
    this.beginTheDeferredStartup()
    return answer
  }

  /** The listing refused as a whole, at the stamp current now. Reads nothing. */
  listingRefused(because: string): ListingRefused {
    return {
      refused: because,
      published: { epoch: this.publicationEpoch, seq: this.publicationSeq },
    }
  }

  personsQueueRefused(because: string): PersonsQueueRefused {
    return {
      refused: because,
      published: { epoch: this.publicationEpoch, seq: this.publicationSeq },
    }
  }

  /** The incidents, with the sequence, the time and the live facts they are exact at. */
  private stampedIncidents(): StampedIncidents {
    this.deps.store.checkCommitted()
    this.aTimeBoundaryPassed()
    const seq = this.publicationSeq
    const holders = new Set<string>()
    const boundary = { next: Number.POSITIVE_INFINITY }
    const walk = this.readWorkIncidentsForAPerson(holders, boundary)
    this.nextTimeBoundary = Math.min(this.nextTimeBoundary, boundary.next)
    return {
      walk,
      seq,
      // Incidents from an overtaken snapshot are never published as the current ones.
      validUntil: this.windowReads.overtaken ? Number.NEGATIVE_INFINITY : boundary.next,
      holders,
      live: this.incidentsLiveFacts(holders),
    }
  }

  /** Moves the queue once the clock has passed a wait on a time a reading depended on. */
  private aTimeBoundaryPassed(): void {
    if (this.now() < this.nextTimeBoundary) return
    this.nextTimeBoundary = Number.POSITIVE_INFINITY
    this.moveThePersons()
  }

  private personsQueueAssembled(incidents: StampedIncidents | null): PersonsQueueAnswer {
    const part = <T>(read: () => T): T | null => {
      try {
        return read()
      } catch (error) {
        console.warn(
          `runtime host could not read part of the person's queue: ${errorMessage(error)}`,
        )
        return null
      }
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      this.deps.store.checkCommitted()
      this.aTimeBoundaryPassed()
      const seq = this.publicationSeq
      const parts: Omit<PersonsQueue, 'published'> = {
        questions: part(() => this.questionsForAPerson()),
        decisions: part(() => this.decisionsForAPerson()),
        instructionAsks: part(() => this.instructionAsksCounted()),
        mcpServerRequests: part(() => ({
          rows: this.mcpServerRequestsForAPerson(),
          rowsUnread: this.mcpServerRequestsCounted().rowsUnread,
        })),
        stalled: part(() => this.stalledWorkForAPerson()),
        stopped: part(() => this.stoppedWorkForAPerson()),
        waitingOnWhoWrote: part(() => this.waitingOnWhoWroteForAPerson()),
        incidents:
          incidents !== null &&
          incidents.seq === seq &&
          this.now() < incidents.validUntil &&
          this.incidentsLiveFacts(incidents.holders) === incidents.live
            ? incidents.walk
            : null,
      }
      // Another connection's commit heard in the middle: compose once more at the new stamp.
      if (this.publicationSeq !== seq) continue
      return {
        ...parts,
        published: {
          epoch: this.publicationEpoch,
          seq,
          covers: personsCoverage(parts, this.windowReads.overtaken),
        },
      }
    }
    return this.personsQueueRefused('The queue changed while it was read.')
  }

  /** The live facts an incidents reading consults for these holders, as one comparable string. */
  private incidentsLiveFacts(holders: ReadonlySet<string>): string {
    const elsewhere = workRunningElsewhere(this)
    return JSON.stringify(
      [...holders].sort().map((holder) => {
        const slot = this.slots.get(holder)
        const session = slot?.session ?? null
        return [
          holder,
          elsewhere.has(holder),
          this.aReopenIsBeingDecidedFor.has(holder),
          this.reopeningForWhatWaited.has(holder),
          this.startsInFlight.has(holder),
          this.arrivals.has(holder),
          this.heldAtAStop.get(holder)?.length ?? 0,
          slot === undefined
            ? null
            : session === null
              ? 'starting'
              : [
                  session.reopeningOnTheCurrentSignIn === true,
                  session.handle.status(),
                  session.mailbox.length,
                  session.background.running.map((one) => one.id),
                  session.scheduled?.jobs.map((one) => one.id) ?? null,
                ],
          this.wakeUps.get(holder)?.level?.jobs.map((one) => one.id) ?? null,
          this.cutsAreReadable ? (this.cutsKept.cuts[holder] ?? null) : 'unreadable',
          this.archived.has(holder),
        ]
      }),
    )
  }

  private readWorkIncidentsForAPerson(
    holders?: Set<string>,
    boundary?: { next: number },
  ): LedgerWalk<WorkIncident> {
    const reading = this.reconciliationReading(undefined, undefined, boundary)
    for (const piece of reading.rows) holders?.add(piece.holder)
    const rows: WorkIncident[] = []
    const receiptsUnread = new Set<string>()
    const receipts = this.reconciliationReceiptsFor(
      reading.rows.filter((one) => one.disposition !== 'unknown'),
    )
    for (const piece of reading.rows) {
      if (piece.disposition === 'ended' || piece.disposition === 'unknown' || piece.validWait)
        continue
      try {
        const recovering = piece.recoveryIncident ?? null
        if (piece.disposition === 'working' && recovering === null) continue
        if (piece.disposition === 'waiting') continue
        const own = receipts.get(piece.piece)
        if (own === undefined) {
          receiptsUnread.add(piece.holder)
          continue
        }
        const episode = currentIncident(own)
        const last = episode.at(-1)
        if (last?.step !== 'person') continue
        if (piece.issue?.waitKey !== undefined && last.waitKey !== piece.issue.waitKey) continue
        const told = whoWasTold(episode, (to, id) => this.deps.store.reconciliationDelivery(to, id))
        rows.push({
          piece: piece.piece,
          label: piece.label,
          title: piece.title,
          holder: piece.holder,
          holderName: this.whatToCallTheConversation(piece.holder),
          giver: piece.giver,
          giverName: piece.giver === null ? null : this.whatToCallTheConversation(piece.giver),
          kind:
            recovering?.kind ??
            (last.kind === 'stopped'
              ? 'stopped'
              : episode.some((one) => one.outcome === 'failed')
                ? 'notice-not-delivered'
                : last.kind),
          ...(recovering?.recovery === undefined ? {} : { recovery: recovering.recovery }),
          since: last.since,
          ...(last.cause === undefined ? {} : { cause: last.cause }),
          ...(Object.keys(told).length === 0 ? {} : { told }),
        })
      } catch {
        receiptsUnread.add(piece.holder)
      }
    }
    return this.shown(
      {
        ...reading,
        rowsUnread: reading.rowsUnread + receiptsUnread.size,
        rows: rows.sort((a, b) => a.since - b.since || a.piece.localeCompare(b.piece)),
      },
      (one) => one.holder,
    )
  }

  /** Legacy reply-list contract; recorded person questions and actions use questionsForAPerson. */
  waitingOnWhoWroteForAPerson(): LedgerWalk<WaitingOnWhoWrote> {
    return this.forAPerson('waitingOnWhoWroteForAPerson', () =>
      this.waitingOnWhoWroteForAPersonComposed(),
    )
  }

  private waitingOnWhoWroteForAPersonComposed(): LedgerWalk<WaitingOnWhoWrote> {
    // ⚑ **The holder's IDENTITY name, once per conversation per answer** — the memo
    // {@link stalledWorkForAPerson} keeps, for its reason (`732`, R41): a holder with several pieces
    // waiting on the person is named once.
    const theHolder = this.oneCallingPerAnswer()
    // 🔴 **D-017 · R8** — one set for the walk, so a record it skipped is counted once.
    const unread = rowsUnreadOnce()
    const walked = this.shown(
      this.windowRoutingReads.queue('replies', unread) ??
        this.deps.store.piecesWaitingOnWhoWrote(unread),
      (row) => row.owner,
    )
    return {
      walk: walked.walk,
      ledgers: walked.ledgers,
      rowsUnread: walked.rowsUnread,
      rows: walked.rows.map((waiting) => ({
        piece: waiting.piece,
        label: waiting.label,
        title: waiting.title,
        owner: waiting.owner,
        ownerName: theHolder(waiting.owner),
        answeredAt: waiting.answeredAPersonAt,
      })),
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  async workGivenBy(sessionId: string): Promise<LedgerWalk<WorkGivenOut>> {
    return this.windowReads.query({ kind: 'work-given', sessionId }, (result) => {
      if (result.kind !== 'work-given') throw new WindowReadUnavailable()
      return result.work
    })
  }

  private readonly workspaceReads = this.makeWorkspaceReads()

  private makeWorkspaceReads(): WorkspaceReads {
    return new WorkspaceReads({
      workReads: () => this.workReads,
      deps: () => this.deps,
      launches: () => this.launches,
      slots: () => this.slots,
      settingRows: () => this.settingRows,
      providerHomeFor: (...args) => this.providerHomeFor(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
      contextAsLastRead: () => this.contextAsLastRead,
      archived: () => this.archived,
      forAPerson: (...args) => this.forAPerson(...args),
      instructionAsksNow: (...args) => this.instructionAsksNow(...args),
      mcpServerRequestsNow: (...args) => this.mcpServerRequestsNow(...args),
      startsInFlight: () => this.startsInFlight,
      arrivals: () => this.arrivals,
      whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
      runningStateOf: (...args) => this.runningStateOf(...args),
      atTheListing: (...args) => this.atTheListing(...args),
      oneLedgerReadPerAnswer: (...args) => this.oneLedgerReadPerAnswer(...args),
      oneWorkOutReadPerAnswer: (...args) => this.oneWorkOutReadPerAnswer(...args),
      oneWaitReadPerAnswer: (...args) => this.oneWaitReadPerAnswer(...args),
      cardReads: (...args) => this.cardReads(...args),
      whatItIsOwed: (...args) => this.whatItIsOwed(...args),
      replacedBy: () => this.replacedBy,
      theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
      now: (...args) => this.now(...args),
      forestRead: (...args) => this.forestRead(...args),
    })
  }

  whoCalledWhom(sessionId: string): WhoCalledWhom {
    return this.workspaceReads.whoCalledWhom(sessionId)
  }

  private lastReportedOf(conversations: Iterable<string>): Record<string, LastReported> {
    return this.workspaceReads.lastReportedOf(conversations)
  }

  recordWhatTheOlderOnesRan(): Promise<{ recorded: number; noRecordLeft: number }> {
    return this.workspaceReads.recordWhatTheOlderOnesRan()
  }

  private contextSizeOf(conversation: string): AgentCard['context'] {
    return this.workspaceReads.contextSizeOf(conversation)
  }

  private shown<Row>(walk: LedgerWalk<Row>, conversationOf: (row: Row) => string): LedgerWalk<Row> {
    return this.workspaceReads.shown(walk, conversationOf)
  }

  readWorkspace(): WorkspaceReading {
    return this.workspaceReads.readWorkspace()
  }

  whatARestartWouldStop(): readonly WhatARestartWouldStopIn[] {
    return this.workspaceReads.whatARestartWouldStop()
  }

  whatIsBeingDone(): WhatIsBeingDone {
    return this.workspaceReads.whatIsBeingDone()
  }

  whatEachConversationIsWaitingOn(): WhatEachConversationIsWaitingOn {
    return this.workspaceReads.whatEachConversationIsWaitingOn()
  }

  forestReading(scope: ForestScope): Promise<ForestReading> {
    return this.workspaceReads.forestReading(scope)
  }

  forestNodes(
    drawn: readonly string[],
    conversations: readonly string[],
  ): Promise<ForestNodesPage> {
    return this.workspaceReads.forestNodes(drawn, conversations)
  }

  /**
   * A forest read in the window-read worker. A read the worker missed is refused
   * ({@link WindowReadUnavailable}) rather than folded here: a whole tree's ledgers are too much
   * for this thread, and the window asks again. Only a host with no worker reads in place.
   */
  private async forestRead<T>(
    query: WindowReadQuery,
    compose: (result: WindowReadResult) => T,
    here: () => T,
  ): Promise<T> {
    if (this.deps.windowReader === undefined) {
      this.deps.store.checkCommitted()
      return here()
    }
    return this.windowReads.query(query, compose)
  }

  /**
   * ⚑ **One end of a spawn edge, named as far as this app can name it** (543).
   *
   * ⛔ **A conversation this app holds no row for still gets an edge**, with {@link SpawnEdge.provider}
   * null — the one null on that shape that is about the READ. ⚠️ Reachable only through a database
   * this app did not write, and it is a field rather than a refusal because a breadcrumb that
   * silently vanished would be worse than one saying it cannot name where it points.
   */
  private spawnEdge(conversation: string): SpawnEdge {
    const binding = this.deps.store.conversationBinding(conversation)
    return {
      conversation,
      identity: binding?.identity ?? null,
      provider: binding?.provider ?? null,
      running: this.runningStateOf(conversation),
    }
  }

  /** ⚑ **D-018 · the read in flight**, shared by every asker while it is out. */
  private processMemoryRead: Promise<ProcessMemory> | null = null

  /**
   * 🔴 **D-018 · the memory each running conversation's provider process holds** — its resident
   * size, for a person's card (`05` rule 5, amended for the person only).
   *
   * ⚑ **{@link whatIsBeingDone}'s population** — {@link runningStateOf} decides, so a closing slot
   * and a reservation are out — with the pid its adapter holds ({@link SessionHandle.providerPid}):
   * a provider with none answers nothing, and its card draws nothing.
   * ⛔ **Read by pid and never by a pattern, and only the processes this app started for its
   * conversations** ({@link RuntimeHostDeps.readProcessMemory}); nothing is read when nothing runs.
   * ⛔ **On the window wire and on NO toolset**: an agent never reads what a process costs.
   * ⚑ **One read at a time**: askers while one is out share it, so a burst of announcements across
   * windows forks one `ps` — and its answers reach a window in the order they were asked.
   * ⚑ **A read that could not be made is said** ({@link ProcessMemory.unmeasured}): where this system
   * lists no processes, and when the listing failed this once. Never an error to the window.
   */
  processMemory(): Promise<ProcessMemory> {
    return (this.processMemoryRead ??= this.measureProcessMemory().finally(() => {
      this.processMemoryRead = null
    }))
  }

  private readonly processMemoryReads = new ProcessMemoryReads(() => this.deps, {
    slots: () => this.slots,
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    runningStateOf: (sessionId) => this.runningStateOf(sessionId),
  })

  whoseAgentsAre(pids: readonly number[]): ReadonlyMap<number, string> {
    return this.processMemoryReads.whoseAgentsAre(pids)
  }

  private measureProcessMemory(): Promise<ProcessMemory> {
    return this.processMemoryReads.measureProcessMemory()
  }

  /** A window activity read never falls back to a main-thread ledger scan. */
  async recentActivity(input: { from: number; to: number }): Promise<RecentActivityReading> {
    const result = await this.windowReads.readActivity(input)
    if (result.kind !== 'activity' || this.launches.closed) throw new WindowReadUnavailable()
    const answer = {
      window: result.window,
      read: result.read,
      lines: result.lines,
      capped: result.capped,
    }
    const [imports] = await Promise.allSettled([
      this.deps.skillImports?.(input.from, input.to) ?? Promise.resolve([]),
    ])
    if (this.launches.closed) throw new WindowReadUnavailable()
    return {
      ...answer,
      ...(imports.status === 'fulfilled' && imports.value.length
        ? { skillImports: imports.value }
        : {}),
      read: {
        ...answer.read,
        rowsUnread: answer.read.rowsUnread + Number(imports.status === 'rejected'),
      },
    }
  }

  /**
   * 🔴 **The digest: one window, one reading, derived on every call** (438, HO-025 §2 criteria
   * 16/18/19; one list since D-016).
   *
   * ## ⛔ Nothing is stored, and there is nowhere it could be
   *
   * ⚑ HO-024 §5.4: *"regenerate it from the ledger and get the same digest."* This issues the
   * store read, folds it and returns it, on every call. The store keeps the ledger rows it has
   * already read, since a ledger only grows; nothing keeps the fold's answer, which could differ
   * from what the ledger says now.
   *
   * ## ⚑ Every conversation an agent of this app holds, in one read
   *
   * ⛔ **One read, and {@link DigestReading.cost} carries its millisecond figure**, so a person
   * and a test can both see what is being claimed. ⚠️ What it cannot cover — a conversation no agent
   * of this app holds — is counted beside it ({@link DigestReading.heldByNoAgent}).
   *
   * ## ⚠️ The window is a person's, not an inference about their absence
   *
   * ⛔ **`430` searched the schema, the IPC surface and the renderer for a durable per-person
   * last-view marker and found none.** So this takes `[from, to)` from the caller and echoes it
   * back; {@link WINDOW_WAS_CHOSEN} is the sentence the surface says instead of *"while you were
   * away"*, and it lives in `shared/digest.ts` because it is a statement about the LEDGER.
   *
   * ## ⚠️ It reports and rules nothing
   *
   * ⛔ HO-024 §5.5: the Observer does not decide. This composes sentences out of rows and counts
   * what it cannot answer. Every act it might invite — answering, clearing, interrupting — is
   * somewhere else and is unchanged by this dispatch.
   */
  digest(from: number, to: number): DigestReading {
    // ⛔ **A window that is not a window is REFUSED, not answered empty.** `[from, to)` with
    // `to <= from` contains nothing, and a digest returning *"nothing this digest reads was
    // recorded"* for it would be a false statement about the ledger made out of a bad argument.
    // ⚠️ No surface can produce one — the card always derives `from` from `to` — so this is a
    // rail on the WIRE, where a hand-built payload arrives. The renderer turns the rejection
    // into `null`, which is *the read did not answer*, and that is the true picture.
    if (!(to > from) || to - from > MAX_DIGEST_SPAN_MS) {
      throw new Error(
        `a digest window must end after it starts and span at most ` +
          `${String(MAX_DIGEST_SPAN_MS)} ms: ${String(from)}..${String(to)}`,
      )
    }
    const identities = this.deps.store.agentIdentities()
    // ⚑ **One naming for the WHOLE reading**, which is `oneNamingPerAnswer`'s own rule: a
    // conversation appearing in many rows is read once, and a name cannot move between two lines of
    // one digest. 🔴 **734 · over the SAME roster read.**
    const name = this.oneNamingPerAnswer(() => identities)
    // ⛔ **`performance.now()`, not `Date.now()`.** The figure the card offers as criterion 19's
    // evidence is a sub-millisecond read, so a 1 ms clock reports `0 ms` on an empty database and
    // `0 ms` on a large one, and a number that cannot move is not evidence of anything.
    const started = performance.now()
    // 🔴 **D-017 · R8** — a conversation whose rows the fold cannot take is skipped, and said.
    const { read, distilled } = distilSkipping(this.deps.store.digestWindow(from, to), name)
    return {
      window: { from, to },
      limit: { says: WINDOW_WAS_CHOSEN },
      digest: {
        // ⛔ **Conversations the read actually COVERED**, counted off the rows rather than off a
        // session query — so a window in which they produced nothing reads zero here, which is
        // *"this window saw none of them"* and not *"there are none"*.
        sessions: new Set(read.rows.map((row) => row.sessionId)).size,
        // 🔴 **466 · the walk, minus its rows** — see `DigestRead`. ⛔ The three facts are taken
        // from the store's own walk and never recomputed here: `453`'s rule is that *"the party
        // that WALKED is the only one that can say what it walked"*, and a `ledgers` derived up
        // here off `read.rows` would be the same number as `sessions` wearing another name.
        read: {
          walk: read.walk,
          ledgers: read.ledgers,
          rowsUnread: read.rowsUnread,
          ...ledgersSkippedOf(read.ledgersSkipped),
        },
        lines: distilled.lines,
        gaps: distilled.gaps,
        fanOut: distilled.fanOut,
      },
      heldByNoAgent: this.deps.store.conversationsHeldByNoAgent(),
      cost: { totalMs: +(performance.now() - started).toFixed(2) },
    }
  }

  private readonly perAnswerReads = new PerAnswerReads(() => this.deps, {
    slots: () => this.slots,
    windowRoutingReads: () => this.windowRoutingReads,
    workReads: () => this.workReads,
    waitAsLastRead: () => this.waitAsLastRead,
    profileOf: () => this.profileOf,
    itIsAService: (conversation) => this.itIsAService(conversation),
    theIdsItStandsFor: (sessionId) => this.theIdsItStandsFor(sessionId),
    settledForAPersonsWrite: (conversation) => this.settledForAPersonsWrite(conversation),
    intoItsOwnLedger: (conversation, row, failed) =>
      this.intoItsOwnLedger(conversation, row, failed),
    theWorldMoved: (what) => this.theWorldMoved(what),
    askersWhoRoutedTo: (parent) => this.askersWhoRoutedTo(parent),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
  })

  private onePieceReadPerAnswer(): (id: string) => readonly PieceRow[] {
    return this.perAnswerReads.onePieceReadPerAnswer()
  }

  private oneQuestionReadPerAnswer(
    // ⚑ **676 — handed a set by the one counted caller** ({@link questionsListedFor}).
    unread?: RowsUnread,
  ): (id: string) => ReadonlyMap<string, RaisedQuestion> {
    return this.perAnswerReads.oneQuestionReadPerAnswer(unread)
  }

  private oneWaitReadPerAnswer(
    unread?: RowsUnread,
    ledger?: (id: string) => StateLedger,
    workOut?: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn {
    return this.perAnswerReads.oneWaitReadPerAnswer(unread, ledger, workOut)
  }

  private oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger {
    return this.perAnswerReads.oneLedgerReadPerAnswer(unread)
  }

  private oneStateLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => StateLedger {
    return this.perAnswerReads.oneStateLedgerReadPerAnswer(unread)
  }

  /**
   * ⚑ **F036 · the conversations whose ledgers hold a routing to `parent`** ({@link routedTo}),
   * seeded on first need.
   */
  private askersWhoRoutedTo(parent: string): ReadonlySet<string> {
    const snapshot = this.windowRoutingReads.askersOf(parent)
    if (snapshot !== undefined) return snapshot
    if (this.routedTo === null) {
      const seeded = new Map<string, Set<string>>()
      for (const { asker, parent: to } of this.deps.store.whoRoutedToWhom()) {
        let askers = seeded.get(to)
        if (askers === undefined) seeded.set(to, (askers = new Set()))
        askers.add(asker)
      }
      this.routedTo = seeded
    }
    return this.routedTo.get(parent) ?? new Set()
  }

  private oneOwedReadPerAnswer(ledgerOf: (id: string) => StateLedger): OwedBy {
    return this.perAnswerReads.oneOwedReadPerAnswer(ledgerOf)
  }

  private ledgerAsKept(read: (id: string) => ItsLedger): (id: string) => ItsLedger {
    return this.perAnswerReads.ledgerAsKept(read)
  }

  private oneWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf {
    return this.perAnswerReads.oneWorkOutReadPerAnswer(unread)
  }

  private oneStateWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf<StateWork> {
    return this.perAnswerReads.oneStateWorkOutReadPerAnswer(unread)
  }

  private oneWorkReadPerAnswer(
    // ⚑ **474 · handed in when a caller has its own piece memo, and built here when it does not.**
    // ⛔ Both arms are reached — {@link questionsForAPerson} passes its own because it asks the same
    // rows a second question, and the two other callers take the default.
    pieces?: (id: string) => readonly PieceRow[],
  ): (id: string) => readonly WorkInHand[] {
    return this.perAnswerReads.oneWorkReadPerAnswer(pieces)
  }

  private oneNamingPerAnswer(
    // ⚑ **734 · handed in when a caller has already read the roster** — {@link digest} names a
    // proposer with it too — and built here, lazily, when it has not.
    identities?: () => readonly AgentIdentity[],
  ): (id: string) => string {
    return this.perAnswerReads.oneNamingPerAnswer(identities)
  }

  private oneCallingPerAnswer(): (conversation: string) => string {
    return this.perAnswerReads.oneCallingPerAnswer()
  }

  whatToCallTheConversation(conversation: string): string {
    return this.perAnswerReads.whatToCallTheConversation(conversation)
  }

  nameByItsWork(conversation: string): string {
    return this.perAnswerReads.nameByItsWork(conversation)
  }

  addressOf(conversation: string): string {
    return this.perAnswerReads.addressOf(conversation)
  }

  private conversationForRead(conversation: string) {
    return this.perAnswerReads.conversationForRead(conversation)
  }

  readConversationIdentity(conversation: string): ConversationIdentity | null {
    return this.perAnswerReads.readConversationIdentity(conversation)
  }

  readConversationIdentities(
    input: ConversationIdentityBatchInput,
  ): readonly ConversationIdentity[] {
    return this.perAnswerReads.readConversationIdentities(input)
  }

  readConversationTitleHistory(
    input: ConversationTitleHistoryInput,
  ): ConversationTitleHistory | null {
    return this.perAnswerReads.readConversationTitleHistory(input)
  }

  renameConversation(
    input: ConversationRenameInput,
    author: ConversationTitleAuthor,
  ): Promise<ConversationRenameResult> {
    return this.perAnswerReads.renameConversation(input, author)
  }

  /** A conversation a person writes about from the window, once its start or reopen has settled. */
  private async settledForAPersonsWrite(conversation: string): Promise<void> {
    await this.settleBeforeUse(conversation)
    const slot = this.slots.get(conversation)
    if (slot?.session === null) await slot.arrived
  }

  /** A person's new current rules for a conversation, from the window; empty text deletes them. */
  async setCurrentRulesForAPerson(input: CurrentRulesInput): Promise<CurrentRulesResult> {
    const text = input.text.trim()
    if (text.length > CURRENT_RULES_CHARS)
      return {
        ok: false,
        reason: `Too long: ${CURRENT_RULES_CHARS.toLocaleString('en-US')} characters at most.`,
      }
    const gone: CurrentRulesResult = { ok: false, reason: 'Conversation not found.' }
    const { store } = this.deps
    if (store.conversationBinding(input.conversation) === null) return gone
    await this.settledForAPersonsWrite(input.conversation)
    if (store.conversationBinding(input.conversation) === null) return gone
    await this.intoItsOwnLedger(
      input.conversation,
      { type: 'current_rules_set', text, by: 'person' },
      'Could not record the current goal.',
    )
    this.theWorldMoved('work')
    return { ok: true }
  }

  /** A row this app writes about a conversation into that conversation's own ledger. */
  private async intoItsOwnLedger(
    conversation: string,
    row: ConversationTitledEvent | CurrentRulesSetEvent,
    failed: string,
  ): Promise<void> {
    const session = this.slots.get(conversation)?.session
    if (session != null) this.publishOurs(session, row)
    else if (!(await this.appendWhileNothingRunsIt(conversation, row))) throw new Error(failed)
  }

  /** The caller's current rules, set or cleared with `update_work`, in its own ledger. */
  async setCurrentRules(text: string, by: Caller): Promise<void> {
    const caller = sessionSpeakingAs(by)
    if (caller === null) return
    await this.intoItsOwnLedger(
      caller,
      { type: 'current_rules_set', text },
      'Could not record the current goal.',
    )
    // The window's right panel reads them with the conversation's tasks.
    this.theWorldMoved('work')
  }

  /**
   * 🔴 **F033 · what a sentence about ONE piece calls another conversation** — its root, else its
   * own piece on that piece's chain (`SessionStore.workThatNamesUnder`): the asker of a question by
   * the piece it asked under, its answerer by the piece above it that the answerer holds, a
   * message's sender by the piece the message gave, drove or reported on — ⛔ never by whatever it
   * holds now. ⚑ With no piece, or none of its own on the chain, by the piece that names it now
   * ({@link nameByItsWork}). ⚑ **Always as one piece alone** ({@link theWorkAlone}): the sentence
   * is about a question, a message or a stop, and says what became of it itself.
   */
  nameByItsWorkUnder(conversation: string, piece: string | null): string {
    return this.calledUnder(conversation, piece).called
  }

  /** Read the name and address together for a sentence about one piece. */
  private calledUnder(
    conversation: string,
    piece: string | null,
    /**
     * ⚑ **F009 · its agent's name, when the caller has read it already** — a name reads the whole
     * roster, so a reading that names many conversations (an agent's record) names each one's agent
     * once.
     */
    agent: string = this.whatToCallTheConversation(conversation),
  ): { readonly called: string; readonly address: string; readonly service?: true } {
    // ⚑ A service goes by its agent's name and what it is, as {@link nameByItsWork} says it.
    if (this.itIsAService(conversation)) {
      return { called: `${agent} (a service)`, address: conversation, service: true }
    }
    const named = theWorkAlone(this.theWorkThatNamesUnder(conversation, piece))
    return {
      called: theConversationCalled(agent, named),
      address: anAddressOf(named, conversation),
    }
  }

  /**
   * ⚑ **F033 · the work that names a conversation in a sentence about `piece`** —
   * `SessionStore.workThatNamesUnder` — or, about none, the work that names it now. ⛔ None for a
   * service's, about any piece: it is never named by a piece it holds ({@link workThatNames}).
   */
  private theWorkThatNamesUnder(
    conversation: string,
    piece: string | null,
  ): WorkThatNamesIt | null {
    if (
      piece !== null &&
      this.theServiceOf(conversation, () => this.windowRoutingReads.rootless(conversation)) !== null
    )
      return null
    return piece === null
      ? this.workThatNames(conversation)
      : this.deps.store.workThatNamesUnder(conversation, piece)
  }

  private readonly questionAnswers = new QuestionAnswers(() => this.deps, {
    answeredInThisRun: () => this.answeredInThisRun,
    startupRepairs: () => this.startupRepairs,
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    arrivals: () => this.arrivals,
    addressOf: (conversation) => this.addressOf(conversation),
    calledUnder: (conversation, piece) => this.calledUnder(conversation, piece),
    decideAQuestionThisAppAsked: (askedBy, requestId, outcome, by) =>
      this.decideAQuestionThisAppAsked(askedBy, requestId, outcome, by),
    deliverAnswer: (held, requestId, answeredBy, answers, said, window, stopAs, files) =>
      this.deliverAnswer(held, requestId, answeredBy, answers, said, window, stopAs, files),
    oneQuestionReadPerAnswer: (unread) => this.oneQuestionReadPerAnswer(unread),
    prepareFilesForSend: (sender, paths) => this.prepareFilesForSend(sender, paths),
    prepareTextForSend: (sender, field, text) => this.prepareTextForSend(sender, field, text),
    receiptForSend: (facts) => this.receiptForSend(facts),
    settleBeforeUse: (owner) => this.settleBeforeUse(owner),
    stalledQuestionRecipient: (request) => this.stalledQuestionRecipient(request),
    theIdsItStandsFor: (sessionId) => this.theIdsItStandsFor(sessionId),
    theWordsOf: (askedBy, requestId) => this.theWordsOf(askedBy, requestId),
    theWorldMoved: (what) => this.theWorldMoved(what),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    isAnUnforwardedAppQuestion: (asker, id, answererIds) =>
      this.isAnUnforwardedAppQuestion(asker, id, answererIds),
  })

  questionsVisibleTo(sessionId: string, unread?: RowsUnread): readonly RoutedRequest[] {
    return this.questionAnswers.questionsVisibleTo(sessionId, unread)
  }

  questionsWaitingOn(
    sessionId: string,
    /** ⚑ **676** — see {@link questionsListedFor}, the one caller that passes a set. */
    unread?: RowsUnread,
  ): readonly VisibleQuestion[] {
    return this.questionAnswers.questionsWaitingOn(sessionId, unread)
  }

  questionsListedFor(sessionId: string): {
    readonly questions: readonly VisibleQuestion[]
    readonly rowsUnread: number
    /** ⚑ **D-017 · R8** — how many conversations' records it skipped whole, when any. */
    readonly ledgersSkipped?: number
  } {
    return this.questionAnswers.questionsListedFor(sessionId)
  }

  answerQuestion(
    input: {
      questionId: string
      answers: readonly { part: string; answer: readonly string[] }[]
      /** 🔴 **679 · which conversation asked it**, when the caller said — see {@link theQuestionNamed}. */
      askedBy?: string | null
      /**
       * 🔴 **D-009 · F012 — the one asked cannot answer it, and why** (ruling 2: *"a peer answers,
       * or says it can't"*). ⚑ The fold's `rejected`, and the asker is told the reason.
       */
      cannot?: string | null
      resources?: readonly string[]
      /**
       * The asker's running turn is to be asked to stop, so the answer is read without waiting —
       * what `answer_question` asks unless its caller says not to.
       */
      interrupt?: boolean
    },
    by: Caller,
  ): Promise<AnswerWithItsStop> {
    return this.questionAnswers.answerQuestion(input, by)
  }

  // ── resources (D-016) ────────────────────────────────────────────────────────────────────────────

  readResource(
    resourceId: string,
  ):
    | { ok: true; resource: ResourceRow; form: DocumentForm; content: DocumentContent }
    | { ok: false; refusal: ResourceRefusal } {
    return this.keptFiles.readResource(resourceId)
  }

  readResourceForAPerson(resourceId: string): ResourceReading {
    return this.keptFiles.readResourceForAPerson(resourceId)
  }

  drawResourceForAPerson(resourceId: string): ResourceDrawing {
    return this.keptFiles.drawResourceForAPerson(resourceId)
  }

  revealResource(resourceId: string): ResourceReveal {
    return this.keptFiles.revealResource(resourceId)
  }

  filesKept(asked: FilesKeptScope): FilesKept {
    return this.keptFiles.filesKept(asked)
  }

  filesKeptForWindow(conversation: string, since?: string): Promise<FilesKeptForWindow> {
    const asOf = { since, revision: () => this.deps.filesLibraryRevision?.() ?? null }
    return this.keptFiles.filesKeptForWindow(conversation, asOf, async (query) => {
      let result: WindowReadResult
      try {
        result = await this.windowReads.query(query, (read) => read)
      } catch (error) {
        // With no writer stamp to name what changed, the worker reads its own snapshot cold.
        if (!(error instanceof WindowReadMissed) || error.missed !== 'writer-unsampled') throw error
        result = await this.deps.windowReader!.read(query)
      }
      if (result.kind !== 'files') throw new WindowReadUnavailable()
      return result
    })
  }

  filesLibraryForWindow(
    request: FilesLibraryRequest,
    sink: RuntimeEventSink,
  ): Promise<FilesLibraryResult> {
    try {
      return filesLibraryForWindow(request, sink, {
        libraries: this.deps.filesLibraries,
        revision: () => this.deps.filesLibraryRevision?.(),
        closed: () => this.launches.closed,
        givers: (conversation) => this.theIdsItStandsFor(conversation),
      })
    } catch (error) {
      return Promise.reject(error)
    }
  }

  teamProfileGraphForWindow(
    request: TeamProfileGraphRequest,
    sink: RuntimeEventSink,
  ): Promise<TeamProfileGraphResult> {
    try {
      return teamProfileGraphForWindow(request, sink, {
        graphs: this.deps.teamProfileGraphs,
        revision: () => this.deps.teamProfileGraphRevision?.(),
        closed: () => this.launches.closed,
      })
    } catch (error) {
      return Promise.reject(error)
    }
  }

  async closeTeamProfileGraphWindow(owner: string): Promise<void> {
    await this.deps.teamProfileGraphs?.closeWindow(owner)
  }

  async closeFilesLibraryWindow(owner: string): Promise<void> {
    await this.deps.filesLibraries?.closeWindow(owner)
  }

  searchWork(asAgent: string, input: WorkSearchQuery): Promise<WorkSearchResult> {
    return this.workSearch.searchWork(asAgent, input)
  }

  searchPastWork(
    asAgent: string,
    words: string,
    profile?: string,
    cursor?: string,
    transcript?: PastWorkTranscriptScope,
  ): Promise<PastWorkSearchResult> {
    return this.workSearch.searchPastWork(asAgent, words, profile, cursor, transcript)
  }

  private settleTheNoticesFor(session: HostedSession): void {
    return this.stallNotices.settleTheNoticesFor(session)
  }

  /**
   * ⚑ **610 · the roster is a PARAMETER, read once per call by whoever walks the map.**
   *
   * ⛔ **{@link SessionStore.agentIdentities} is a whole-table read**, and this method runs once per
   * slot — so reading it here would put a `SELECT … FROM agent_identity` inside the loop
   * {@link RuntimeHost.agentsVisibleTo} already prices at *"two ledger reads per slot the caller
   * did not start"*. ⚠️ **Both callers hand in the same list**, which is also what keeps two cards
   * in one answer from being named against two different rosters.
   */
  private readonly workCardReads = new WorkCardReads(() => this.deps, {
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    arrivals: () => this.arrivals,
    windowRoutingReads: () => this.windowRoutingReads,
    wakeUps: () => this.wakeUps,
    waitsOnTheAnswerOf: () => this.waitsOnTheAnswerOf,
    waitsOnTheWorkOf: () => this.waitsOnTheWorkOf,
    owesTheAnswersOf: () => this.owesTheAnswersOf,
    heldAtAStop: () => this.heldAtAStop,
    contextSizeOf: (conversation) => this.contextSizeOf(conversation),
    instructionAsksCounted: () => this.instructionAsksCounted(),
    itsQueue: (conversation) => this.itsQueue(conversation),
    ledgerAsKept: (read) => this.ledgerAsKept(read),
    now: () => this.now(),
    oneLedgerReadPerAnswer: (unread) => this.oneLedgerReadPerAnswer(unread),
    oneOwedReadPerAnswer: (ledgerOf) => this.oneOwedReadPerAnswer(ledgerOf),
    oneStateLedgerReadPerAnswer: (unread) => this.oneStateLedgerReadPerAnswer(unread),
    oneStateWorkOutReadPerAnswer: (unread) => this.oneStateWorkOutReadPerAnswer(unread),
    oneWaitReadPerAnswer: (unread, ledger, workOut) =>
      this.oneWaitReadPerAnswer(unread, ledger, workOut),
    oneWorkOutReadPerAnswer: (unread) => this.oneWorkOutReadPerAnswer(unread),
    owedAsKept: (read) => this.owedAsKept(read),
    profileOf: (conversation) => this.profileOf(conversation),
    questionHasStalled: (asker, id, answererIds, ledgerOf) =>
      this.questionHasStalled(asker, id, answererIds, ledgerOf),
    startable: (sessionId) => this.startable(sessionId),
    theIdsItStandsFor: (sessionId) => this.theIdsItStandsFor(sessionId),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    thePairItRunsOn: (conversation) => this.thePairItRunsOn(conversation),
    theServiceOf: (conversation, rootlessReading) =>
      this.theServiceOf(conversation, rootlessReading),
    theStarterOnACard: (starter, conversation, reads) =>
      this.theStarterOnACard(starter, conversation, reads),
    theWorkThatNamesUnder: (conversation, piece) => this.theWorkThatNamesUnder(conversation, piece),
    whatItIsStoppedOn: (sessionId, ledger, permissionOnly) =>
      this.whatItIsStoppedOn(sessionId, ledger, permissionOnly),
    workThatNames: (conversation, unread) => this.workThatNames(conversation, unread),
    workerFields: (conversation) => this.workerFields(conversation),
  })

  private cardReads(): CardReads {
    return this.workCardReads.cardReads()
  }

  private stateOf(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger?: StateLedger,
    workOut?: WorkOutOf<StateWork>,
    owedBy?: OwedBy,
  ): AgentState {
    return this.workCardReads.stateOf(sessionId, reads, unread, ledger, workOut, owedBy)
  }

  private whatItIsOwed(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger: ItsLedger,
    workOut: WorkOutOf,
    waiting: (id: string) => WhatAConversationIsWaitingOn,
  ): ReturnType<WorkCardReads['whatItIsOwed']> {
    return this.workCardReads.whatItIsOwed(sessionId, reads, unread, ledger, workOut, waiting)
  }

  private theWorkThatStopped(
    given: readonly PieceRow[],
    waiting: (id: string) => WhatAConversationIsWaitingOn,
    answer?: RowsUnread,
  ): readonly (PieceRow & { readonly at: number })[] {
    return this.workCardReads.theWorkThatStopped(given, waiting, answer)
  }

  private itsHolderIsStopped(holder: string, answer?: RowsUnread): boolean {
    return this.workCardReads.itsHolderIsStopped(holder, answer)
  }

  /**
   * ⚑ **Card 584 · `deliver` hands the giver the reply to its piece**, counted by `onItsWay` from
   * before the reply was written ({@link aReplyOnItsWay}), so the reminder pass that row set off reads
   * the giver's wait as ended by a reply on its way ({@link theReplyIsOnItsWay}). Once the delivery settles the
   * giver is read again: a reply that reached no one, or one only kept for a start that failed
   * ({@link itsResultWaitsForItsNextStart}), leaves the reminder to wake it.
   */
  private async whileTheReplyIsOnItsWay<T>(
    onItsWay: () => void,
    deliver: () => Promise<T>,
  ): Promise<T> {
    try {
      return await deliver()
    } finally {
      onItsWay()
    }
  }

  /**
   * ⚑ **Card 584** · counts the reply to `piece` as on its way to `giver` until the answer is called,
   * once; then the giver is read again ({@link whileTheReplyIsOnItsWay}).
   */
  private aReplyOnItsWay(giver: string, piece: string): () => void {
    const key = `${giver}\n${piece}`
    this.repliesOnTheirWay.set(key, (this.repliesOnTheirWay.get(key) ?? 0) + 1)
    let settled = false
    return () => {
      if (settled) return
      settled = true
      const left = (this.repliesOnTheirWay.get(key) ?? 1) - 1
      if (left > 0) this.repliesOnTheirWay.set(key, left)
      else this.repliesOnTheirWay.delete(key)
      this.reconcileWork(new Set([giver]))
    }
  }

  /** ⚑ **Card 584** · whether the reply that ends `owner`'s wait on `on` is being handed to it. */
  private theReplyIsOnItsWay(owner: string, on: WaitOn): boolean {
    return (
      on.kind === 'agent' && 'piece' in on && this.repliesOnTheirWay.has(`${owner}\n${on.piece}`)
    )
  }

  /**
   * ⚑ **Card 584** · whether the result that ends `owner`'s wait on `on` (the reply to its piece,
   * or the answer to its question) is held for `owner`'s next start, with nothing running or
   * starting it. Words kept for a start wake nobody, so the wait's reminder is the wake-up.
   * ⚑ Read off the held rows (`held`, read at most once per owner), so a relaunch reads it as the
   * life that kept them did; a wait no reply or answer ends, or a running owner, reads nothing.
   */
  private itsResultWaitsForItsNextStart(
    owner: string,
    on: WaitOn,
    held: () => readonly WaitingMessage[],
  ): boolean {
    const isTheResult =
      on.kind === 'agent' && 'piece' in on
        ? ({ authorship }: WaitingMessage) =>
            authorship.work?.piece === on.piece && authorship.work.state === 'answered'
        : 'request' in on
          ? ({ authorship }: WaitingMessage) =>
              authorship.answeredQuestion?.requestId === on.request
          : null
    if (isTheResult === null) return false
    if (this.runsNow(owner) || this.startsInFlight.has(owner) || this.arrivals.has(owner))
      return false
    return held().some(isTheResult)
  }

  private nothingIsOnItsWayTo(holder: string, answer?: RowsUnread): boolean {
    return this.workCardReads.nothingIsOnItsWayTo(holder, answer)
  }

  private stoppedCardFor(
    sessionId: string,
    by: Caller,
    me: string | null,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard | null {
    return this.workCardReads.stoppedCardFor(sessionId, by, me, seeHeldPiece)
  }

  private stoppedCard(
    stopped: Startable,
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard {
    return this.workCardReads.stoppedCard(stopped, reads, seeHeldPiece)
  }

  private cardFor(
    slot: SessionSlot,
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard {
    return this.workCardReads.cardFor(slot, reads, seeHeldPiece)
  }

  private whatACardSaysItRunsOn(conversation: string): AgentCard['runsOn'] {
    return this.workCardReads.whatACardSaysItRunsOn(conversation)
  }

  /**
   * The uniqueness decision, and the claim that has to outlive it (265 §4, from 259 lens B finding
   * 4) — see {@link profilesBeingCreated}. Split from the launch itself so the claim is released on
   * every path {@link startSessionInProfile} can leave by.
   *
   * ⛔ **Both statements run before the first `await`**, which is what makes them one decision: an
   * async function's body runs synchronously until it yields, so no second `createSession` can
   * interleave between reading the list and claiming the name.
   */
  private async startSession(
    slot: SessionSlot,
    input: CreateSessionInput,
    sink: RuntimeEventSink,
    spawn: AdmittedSpawn | null,
    recorded: boolean,
  ): Promise<CreatedSession> {
    // Resolved once, here, like the approval mode: absent ⇒ the default profile. Everything
    // downstream — the home, the recorded row, what resume will use — reads this one value.
    const profileId = input.profileId ?? DEFAULT_PROFILE_ID
    // ⛔ **A launch is what CREATES a profile, so a launch is where uniqueness is decided** (187 §1,
    // from 168 M5). The wire schema checks the SHAPE of an id and cannot check this one: the
    // question is which folder the name already is, and zod has no disk. ⚠️ Asked against
    // {@link profiles} — the same list the launcher's menu is built from, so the boundary and the
    // menu cannot disagree about what exists. Resume does not come through here, deliberately; see
    // `assertProfileMayBeCreated` for what refusing there would have stranded.
    //
    // ⛔ **And against the creations already in flight**, which is 265 §4: the list on disk does not
    // name a profile whose ancestor exists and whose provider leaf does not, and since 243 that is a
    // state a contended home lock can leave a launch sitting in.
    const namedBefore = this.profiles()
    this.refusalsTranslated(() =>
      assertProfileMayBeCreated(profileId, [...namedBefore, ...this.profilesBeingCreated]),
    )
    this.profilesBeingCreated.push(profileId)
    try {
      return await this.startSessionInProfile(
        slot,
        input,
        sink,
        profileId,
        namedBefore,
        spawn,
        recorded,
      )
    } finally {
      // By index of the FIRST match, so two launches into one profile release one claim each.
      const at = this.profilesBeingCreated.indexOf(profileId)
      if (at !== -1) this.profilesBeingCreated.splice(at, 1)
    }
  }

  private readonly launchInstructionFacts = new LaunchInstructionFacts(() => this.deps, {
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    profilePeers: (profile, id) => this.profilePeers(profile, id),
    theServiceAgent: (profile) => this.theServiceAgent(profile),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
  })

  private theBuildRunning(): TheBuildRunning | null {
    return this.launchInstructionFacts.theBuildRunning()
  }

  private instructionContext(
    profileId: string | null,
    cwd: string,
    parentSessionId: string | null,
    /**
     * ⚑ **D-016 · the conversation, once it has a row** — its root is read by it. `null` on a first
     * launch, whose row (and root) is written after these instructions.
     */
    conversation: string | null,
  ): InstructionContext {
    return this.launchInstructionFacts.instructionContext(
      profileId,
      cwd,
      parentSessionId,
      conversation,
    )
  }

  private currentRulesOf(
    profile: string,
  ): ReturnType<NonNullable<RuntimeHostDeps['store']['currentOwnInstructionsOf']>> | undefined {
    return this.launchInstructionFacts.currentRulesOf(profile)
  }

  private promptStarter(parent: string | null): string | null {
    return this.launchInstructionFacts.promptStarter(parent)
  }

  private promptUpdateBaseline(context: InstructionContext): PromptUpdateBaseline {
    return this.launchInstructionFacts.promptUpdateBaseline(context)
  }

  private readLaunchInstructions(
    provider: Provider,
    cwd: string,
    providerHome: string,
    profile: string | null,
    parent: string | null,
    conversation: string,
    pack: TextPackRead | undefined,
  ) {
    const reader = this.deps.readInstructions
    if (reader === undefined) return undefined
    const context = this.instructionContext(profile, cwd, parent, conversation)
    const read = reader(provider, cwd, providerHome, context, pack, 'a-launch')
    return { ...read, context: read.context ?? context }
  }

  private keptStart(
    read: ReturnType<NonNullable<RuntimeHostDeps['readInstructions']>> | undefined,
    model: string | null,
  ): KeptPromptStart | undefined {
    if (read === undefined || (read.systemHint === undefined && read.firstTurnLead === undefined))
      return undefined
    return {
      model,
      ...(read.context === undefined ? {} : { updates: this.promptUpdateBaseline(read.context) }),
      ...(read.systemHint === undefined ? {} : { systemHint: read.systemHint }),
      ...(read.firstTurnLead === undefined ? {} : { firstTurnLead: read.firstTurnLead }),
      ...(read.systemHint === undefined ? {} : { injected: read.instructions.injected }),
    }
  }

  /**
   * Prepares a start's home. A Claude start on the person's own login, with no key saved, has their
   * Claude Code renew the login first when it needs renewing; `loginRenewed` says it did, so the
   * conversation can say so.
   */
  private async prepareAHome(
    provider: Provider,
    profileId: string,
    sessionId?: string,
    connection?: ProviderConnection,
  ): Promise<{
    readonly home: string
    readonly loginRenewed: boolean
    readonly runtime?: AgentRuntime
  }> {
    const barrier = this.homeCopyBarriers.get(profileSignInKey(provider, profileId))
    const launch = sessionId === undefined ? undefined : this.slots.get(sessionId)?.launch
    if (barrier !== undefined) {
      if (launch !== undefined) this.homeCopyWaitingLaunches.add(launch)
      void this.copyHomeWhenIdle(provider, profileId)
      try {
        const request = this.homeCopies.get(provider)?.get(profileId)
        if (request?.newerOnly !== true || request.stillWanted?.() === true) await barrier.ready
        await this.homeCopyJobs.get(profileSignInKey(provider, profileId))
      } finally {
        if (launch !== undefined) this.homeCopyWaitingLaunches.delete(launch)
      }
    }
    await this.homeCopyJobs.get(profileSignInKey(provider, profileId))
    const renewedForIt = sessionId !== undefined && this.renewedForItsReopen.delete(sessionId)
    return prepareConnectionHome(
      this.deps,
      provider,
      profileId,
      connection,
      renewedForIt,
      (what, run) => this.withProviderLaunch(what, run),
    )
  }

  private async theSkillsForALaunch(
    slot: SessionSlot,
    provider: Provider,
    providerHome: string,
    profileId: string | null,
    pack: TextPackRead | undefined,
  ): Promise<PreparedBuiltInSkills | undefined> {
    if (!this.deps.prepareBuiltInSkills) return undefined
    const sharedRoot = await this.deps.sharedSkillsRoot?.()
    if (sharedRoot) await this.deps.prepareSharedSkills?.()
    let selection: SkillLaunchSelection | undefined
    try {
      selection = this.deps.readSelectedSkills?.(
        profileId === null ? null : foldProfileName(profileId),
      )
    } catch (cause) {
      throw new Error(`${BUILT_IN_SKILLS_FAILURE} ${String(cause)}`, { cause })
    }
    const isCurrent = () => {
      return (
        this.whyNotOurs(slot) === null &&
        !slot.launch.signal.aborted &&
        (selection?.isCurrent() ?? true)
      )
    }
    const installed = await this.deps.prepareBuiltInSkills({
      provider,
      providerHome,
      ...(selection ? { selection } : {}),
      isCurrent,
      inUseUntil: slot.launch.settled,
      ...(pack ? { pack } : {}),
    })
    if (!isCurrent())
      throw new Error('The skill launch was cancelled or its profile is no longer available.')
    return sharedRoot ? { ...installed, sharedRoot } : installed
  }

  /** Whether a key is saved for a provider: then it is what a launch runs on, not the login. */
  private aKeyIsSaved(provider: Provider): boolean {
    return aKeyIsSaved(this.deps, provider)
  }

  private runtimeWithPlugins(
    runtime: AgentRuntime,
    provider: Provider,
    profileId: string | null,
  ): AgentRuntime {
    try {
      if (!this.deps.pluginAttachments) return runtime
      return withManagedPluginAttachments(
        runtime,
        this.deps.pluginAttachments.agent([
          AGENT_TOOL_SERVER,
          ...(externalMcpContext(this.deps.store, provider, profileId).externalMcp?.servers.map(
            (one) => one.name,
          ) ?? []),
        ]),
      )
    } catch {
      return runtime
    }
  }

  private async startSessionInProfile(
    slot: SessionSlot,
    input: CreateSessionInput,
    sink: RuntimeEventSink,
    profileId: string,
    namedBefore: readonly string[],
    spawn: AdmittedSpawn | null,
    /**
     * A conversation recorded before its first launch. Update its row and continue its ledger.
     */
    recorded = false,
  ): Promise<CreatedSession> {
    const id = slot.id
    const parent = recorded ? slot.spawnedBy : (spawn?.parentSessionId ?? null)
    const instructionConversation = recorded ? id : null
    // ⛔ **The cwd BEFORE the home** (203, from 195 H4). Both of these can refuse a launch, and a
    // named folder is refused before anything is written, so the refusal that costs nothing goes
    // first — the same rule the uniqueness check above already follows, and
    // `profile-uniqueness.test.ts` already pins for the NAME (*"the refused launch created
    // NOTHING"*). The folder is that defect one field over.
    //
    // ⚠️ **What the swap costs, said out loud:** when the folder is wrong AND the Claude login is
    // unhealthy, the person is now told about the folder. That is the better of the two answers —
    // it is the one they just typed — and neither ordering can report both.
    // A folder a person or the give named, else the profile's own home.
    const cwd = this.deps.resolveCwd(profileId, input.cwd)
    const connection = connectionForLaunch(this.deps, input.provider, recorded ? id : undefined)
    const {
      home: providerHome,
      loginRenewed,
      runtime: preparedRuntime,
    } = await this.prepareAHome(input.provider, profileId, id, connection)
    // ⛔ **Asked again now the home exists, because the first answer was about a different disk**
    // (265 §4). The claim above covers every creation in THIS host; a variant laid down while we
    // waited — another BroBot tree over the same `userData`, or a person making the directory — is
    // outside it, and this is the first moment we can see one.
    //
    // ⚠️ **Only spellings that APPEARED, and this is the whole of what makes the question a
    // different one.** Two filters, and each removes a check that could not fail or could only fail
    // wrongly:
    //
    //  - our own spelling, because `prepareProviderHome` has just put the leaf on disk and an
    //    unfiltered list would answer with us every time;
    //  - ⛔ **everything that was already named before the await**, because `187`'s ruling is that on
    //    a tree holding BOTH spellings *"the exact one wins"* — and asking this question against the
    //    whole list would refuse a launch into `dev` on a volume that has long held `dev` and `Dev`
    //    side by side. That is 149's stranded conversation, arriving through a revalidation. Found
    //    by reading this diff back, not by a test: nothing covered that tree at a launch.
    //
    // ⚠️ **A refusal and not a repair.** Both homes exist by now and this deletes neither; what it
    // refuses is running a session in one of two directories the database folds to a single agent
    // identity, which is `65`'s two-identities-over-one-home with the halves the other way round.
    const appeared = this.profiles().filter(
      (named) => named !== profileId && !namedBefore.includes(named),
    )
    this.refusalsTranslated(() => assertProfileMayBeCreated(profileId, appeared))
    // The runtime first: it is made with the program it runs, so a program this computer lacks is
    // refused here in its own words, before a model list is asked whose failure would read as a
    // list that names no model.
    const rawRuntime = preparedRuntime ?? this.deps.createRuntime(input.provider)
    // 🔴 **D-042 · R1 — every start names its model and effort** (024's effort, 038's model): what
    // the caller named, else this agent's default, else the last pair a person picked on this
    // provider, else the provider's own default BY NAME — {@link theSelectedModel}, after the home is
    // prepared, so a list it reads is this home's, and before this launch starts, so a list it asks
    // (a launch of its own) comes first. Recorded on the row below, which every later start
    // replays. Nothing runs on an unnamed default; the effort is absent only for a model that
    // offers none.
    const selected = await this.theSelectedModel(input.provider, profileId, {
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.reasoningEffort === undefined ? {} : { effort: input.reasoningEffort }),
    })
    const model = selected.model
    const reasoningEffort = selected.effort ?? undefined
    // The composition root resolves the mode ONCE (078): absent ⇒ the prompting default, and only
    // the exact string `'auto'` opts out. Neither the renderer nor the adapters re-decide this.
    const approvalMode = input.approvalMode === 'auto' ? 'auto' : 'ask'
    // The instruction files this session will be launched with (158) — the profile's own memory,
    // the cwd chain, and the workspace file the app generates. The composition root owns the
    // reading and the security boundary around it; the host asks, passes the text to the provider,
    // and keeps the items so the drawer can show what was sent. See `instructions.ts`.
    // One reading of a text pack for the whole launch: its skills and its core come from the same one.
    const pack = this.deps.readTextPack?.()
    const builtInSkills = await this.theSkillsForALaunch(
      slot,
      input.provider,
      providerHome,
      profileId,
      pack,
    )
    const instructions = this.readLaunchInstructions(
      input.provider,
      cwd,
      providerHome,
      profileId,
      parent,
      id,
      pack,
    )
    const systemHint = instructions?.systemHint
    // Plan mode (030): propose first, act after. Wired on BOTH providers now — the comment here
    // said "Claude-only, the Codex adapter ignores it" until 057 measured that it does not, and a
    // fresh session is never mid-plan, so nothing is passed for the go-ahead half (060).
    const planMode = input.planMode
    // The provider's maximum-effort orchestration mode (106) — Claude's `ultracode`.
    //
    // ⚠️ **Read here and recorded NOWHERE**, which is the one thing that makes it honest. Every
    // other launch setting on this page is written to the session row so a reopen can carry it on;
    // this one must not be, because the provider keeps it for the run and says so — *"interactive
    // toggles never persist it"*. A column would let `reopenSession` re-ask on the user's behalf for
    // a mode nobody could confirm had ever taken, which is 085's ended latch with a new subject.
    // `StartOptions.ultracode` is on the start options and not the launch context, so the resume
    // path below could not pass it even if someone tried.
    const ultracode = input.ultracode
    // One toolset for the launch and its record, so the record names what was handed.
    const agentTools = this.agentToolsForSession(id)
    // Bounded since 102 — see {@link awaitLaunch}. The wait starts HERE and not at the reservation:
    // provisioning the home and resolving the cwd happen above and can legitimately be slow on a
    // first run, and a bound that covered them would be a bound on the wrong thing.
    const handle = await this.awaitLaunch(
      slot,
      { provider: input.provider, kind: 'fresh' },
      (startPhases) => {
        if (builtInSkills && !builtInSkills.isCurrent()) throw new Error(BUILT_IN_SKILLS_FAILURE)
        const runtime = this.runtimeWithPlugins(rawRuntime, input.provider, profileId)
        return runtime.start({
          startPhases,
          cwd,
          providerHome,
          ...(builtInSkills
            ? {
                builtInSkills: builtInSkills.context,
                ...(builtInSkills.sharedRoot
                  ? {
                      sharedSkillsRoot: builtInSkills.sharedRoot,
                      beforeSkillDiscovery: this.deps.beforeSkillDiscovery,
                    }
                  : {}),
              }
            : {}),
          approvalMode,
          // The launch's own cancel (070). It is what a Close, a Cancel or a quit during this await
          // reaches — the provider, rather than the promise waiting for it.
          signal: slot.launch.signal,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          model,
          ...(planMode ? { planMode } : {}),
          ...(systemHint ? { systemHint } : {}),
          ...(ultracode ? { ultracode } : {}),
          // The same agent tools for every conversation, built by the common wrapper for start,
          // resume and inventory reads; every call still goes through the host rails.
          agentTools,
          // 🔴 **516 · the external MCP servers this identity may use** (HO-040 §4.2), **which since
          // 524 is *everyone's, plus what it was granted*** (`HO-048` §1).
          //
          // External servers follow the registry's reach and grants. Unlike BroCrew's own
          // tools, their calls have no orchestration chokepoint here. A registry with no
          // rows hands the session no external servers.
          //
          // ⚠️ **The sentence that used to be here said *the grant IS the gate* and `HO-048` §1
          // withdrew it.** The gate is now the server's own `reach`, with the grant table kept as the
          // mechanism for the exception — *"do not elaborate it"*.
          ...externalMcpContext(this.deps.store, input.provider, profileId),
          // ⚑ **W4.189** — the folders its open pieces grant it, as on a resume (none on a first start).
          ...workFoldersIn(this.theWorkFoldersALaunchCarries(id)),
        })
      },
    )

    // ⚠️ **Nothing may await between here and `register`.** See {@link SessionSlot}: a close that
    // lands in that gap would mark the slot and then wait for a start that had already registered.
    const refused = this.whyNotOurs(slot)
    if (refused !== null) {
      await this.handBack(slot, handle)
      throw new SessionUnavailable('lost-its-place', `session ${id} ${refused}`)
    }

    // 🔴 **F093 · R2 — what this launch gave its agent**, kept on its `launched` row. ⚑ Read off the
    // one context builder again, for the grants and the build it was composed from; synchronous, so
    // nothing awaits before `register`.
    if (builtInSkills && !builtInSkills.isCurrent()) {
      await this.handBack(slot, handle)
      throw new Error(BUILT_IN_SKILLS_FAILURE)
    }
    const launchGave = this.whatALaunchGave(
      input.provider,
      id,
      agentTools,
      handle.instructionSources ?? [],
      instructions,
      () => this.instructionContext(profileId, cwd, parent, instructionConversation),
      handle.launchSettings,
      builtInSkills,
    )
    const session = this.register(slot, {
      id,
      provider: input.provider,
      cwd,
      providerHome,
      profileId,
      launchGave,
      promptStart: this.keptStart(instructions, model),
      createdApprovalMode: approvalMode,
      handle,
      sink,
      // ⚑ A conversation's FIRST life: there is nothing before ordinal 0 to leave behind (653),
      // unless it was recorded first, with work queued in it.
      startingOrdinal: recorded ? this.deps.store.nextOrdinal(id) : 0,
      continuesARecording: recorded,
      instructions: instructions?.instructions,
      ...(builtInSkills ? { builtInSkills } : {}),
      // ⚑ **D-024 · R1** — see {@link HostedSession.firstTurnLead}.
      ...(instructions?.firstTurnLead === undefined
        ? {}
        : { firstTurnLead: instructions.firstTurnLead }),

      onRegistered: (registered) => {
        this.record(
          registered,
          () => {
            if (recorded) {
              const launched = this.deps.store.firstLaunchOf({
                id,
                ...(connection === undefined ? {} : { connectionId: connection.id }),
                model,
                ...(reasoningEffort ? { reasoningEffort } : {}),
                ...(planMode !== undefined ? { planMode } : {}),
                ...(handle.launchedAs ? { launchedAs: handle.launchedAs } : {}),
              })
              if (!launched) throw new Error(`${id} was launched before, or is not recorded`)
              return
            }
            this.deps.store.create({
              id,
              provider: input.provider,
              ...(connection === undefined ? {} : { connectionId: connection.id }),
              cwd,
              approvalMode,
              profileId,
              // Recorded like the mode and the profile, and for the same reason: a resumed session
              // carries on with what it was selected to run, never with today's default.
              ...(reasoningEffort ? { reasoningEffort } : {}),
              model,
              ...(planMode !== undefined ? { planMode } : {}),
              // 🔴 **The parent, written in the same transaction as the row** (341, criterion 8).
              // ⛔ **The spread is conditional and the field is genuinely ABSENT when there is no
              // admitted start** — `a-spread-writes-past-a-declared-type` is the hazard on this line:
              // a key the store does not read would compile here and write nothing. ⚑ **D-016 · and its
              // absence is what gives a conversation a person started its ROOT**, in that same
              // transaction (`NewSessionRecord.parentSessionId`).
              ...(spawn?.parentSessionId == null ? {} : { parentSessionId: spawn.parentSessionId }),
              // 🔴 **727 · R87 — the id this launch asked for, recorded with the row** — before this
              // host sends anything, so before the CLI can write a transcript under it. ⛔ A kill,
              // an error before init or a timed-out close can no longer leave one no row names.
              ...(handle.launchedAs ? { launchedAs: handle.launchedAs } : {}),
            })
          },
          'provider_session',
        )
        // 🔴 **The launch row, published here and only here** (332).
        //
        // ⛔ **Inside `onRegistered`, which `register` invokes on its last synchronous line before
        // `pumpEvents` starts** — and that placement is the whole of *"one statement per
        // conversation, at the top of it"*: nothing the provider says can have taken an ordinal yet,
        // so this one is 0, and no reader can mistake the row for something that happened for an
        // answer. ⚠️ After `store.create`, because the row it appends references the session row
        // that call writes.
        //
        // ⛔ **`resumeSession` deliberately does NOT do this.** A resume re-reads the store — 158's
        // live-profile semantic — and would produce a perfectly good second event, and the ledger
        // already holds this one from the life that opened the conversation. See
        // {@link MemoryLoadedEvent}: a launch stated twice is a launch that reads as a recurrence.
        //
        // ⚑ **`publishOurs`, not `recordOurs` + a later send**, and that is not 320's case: nothing
        // has been delivered yet, so this ordinal is not being taken inside another event's window.
        if (instructions?.memoryLoaded) this.publishOurs(registered, instructions.memoryLoaded)
        // ⚑ **D-017 · R4** — this life's questions outlive a stop ({@link LaunchedEvent}).
        this.publishOurs(registered, {
          type: 'launched',
          ...this.renewalNotice(registered.provider, loginRenewed),
        })
        if (recorded) {
          const broughtBack = this.finishItsReturnFromTheArchive(id)
          if (broughtBack !== undefined) {
            this.publishOurs(registered, { type: 'reopened', broughtBack })
          }
          this.putBackWhatWaitedForThisStart(registered)
        }
      },
    })

    return {
      sessionId: id,
      provider: session.provider,
      cwd,
      providerHome,
      profileId,
      // Codex has a ref the instant start() resolves; Claude's stays null until its
      // first turn's init — the canonical `session` event announces it either way.
      ref: handle.ref,
      config: this.deps.readProviderConfig(session.provider, providerHome),
      // What this session was told, ours and the provider's (158) — read at launch, disclosed here,
      // and never refreshed while it runs. See {@link instructionsFor}.
      instructions: instructionsFor(session),
      ...approvalDisclosure(session),
      // Read from the handle rather than echoed from `planMode` (060): the launcher asks for plan
      // mode, the adapter decides whether a go-ahead is a thing this provider's plan mode needs,
      // and only the second answer may drive a button.
      planNeedsGoAhead: handle.planNeedsGoAhead,
      // Read from the handle for the same reason (076): the launcher's request and what the session
      // is actually running with are two facts, and only the second may drive a control.
      settings: settingsDisclosure(session),
      // Nothing can be waiting on a session this new (077); the liveness channel carries it from here.
      // ⚑ **`[]` is what `null` was** (394) — see `SessionMeta.queued`.
      queued: [],
      // The one projection (149), here too. Nothing can be superseded on a session whose child was
      // launched a moment ago from the credential being compared against — but a hand-over that
      // spells its liveness differently from every other is how the two came apart in the first
      // place, and there is no second spelling left.
      liveness: livenessFor(session),
      ...this.providerBlockDisclosure(session.id, session.provider),
      // 🔴 **Off the SLOT, which is the only thing that knows** (349) — see
      // `CreatedSession.hasACommander`. ⚠️ Read here rather than threaded down from
      // `createSession`, so the create path and the hand-over path below answer from one field
      // instead of from two arguments that could come to disagree.
      hasACommander: slot.commandedBy !== null,
      // 🔴 **Off the SLOT for the same reason, and `523` is what made it reachable** (see
      // `CreatedSession.startedWithoutAWindow`). ⚠️ It is NOT hard-coded `false` here even though a
      // session a window asked for is never one of these: that would put the reservation's rule in a
      // second place, which is exactly the argument `349` made for reading `commandedBy` off the
      // slot one line above — and `giveWork` reaches this same return with no sink at all.
      startedWithoutAWindow: slot.bornWithoutASurface,
      // ⛔ **Asked of the same sink every other field here is built for, and it answers `false`
      // twice over.** A conversation a window just started is not {@link SessionSlot
      // .bornWithoutASurface}, so the second conjunct fails; and a spawn reaches this line holding
      // {@link NO_SURFACE}, whose `ownerId` is a sentence no slot can be reserved under, so the
      // first one fails too. ⚠️ **No special case and no literal `false`** — `349`'s argument for
      // reading `commandedBy` off the slot applies to a predicate as much as to a field: a hard
      // `false` here would keep saying `false` if either of those two facts ever changed.
      mayHandItBack: mayHandBack(slot, sink),
    }
  }

  /** What a conversation's settings write, as awaited commands; the store is read when used. */
  private readonly settingRows: SessionSettingRows = asyncSessionSettingRows(() => this.deps.store)

  private readonly sessionSettings = new SessionSettings(() => this.deps, {
    slots: () => this.slots,
    modelCatalogues: () => this.modelCatalogues,
    replacedBy: () => this.replacedBy,
    canFirstStartAsANormalConversation: (row) => this.canFirstStartAsANormalConversation(row),
    now: () => this.now(),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    theQuitWaitsFor: (save) => void (this.pickSaves ??= []).push(Promise.allSettled([save])),
    recordCommand: (session, command, table) => this.recordCommand(session, command, table),
    require: (sessionId, by) => this.require(sessionId, by),
    settingRows: () => this.settingRows,
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    thePairItRunsOn: (conversation) => this.thePairItRunsOn(conversation),
    theWorldMoved: (what) => this.theWorldMoved(what),
  })

  setApprovalMode(
    sessionId: string,
    mode: 'ask' | 'auto',
    by: Caller,
  ): Promise<ApprovalModeDisclosure> {
    return this.sessionSettings.setApprovalMode(sessionId, mode, by)
  }

  setSessionSetting(
    sessionId: string,
    change:
      | { kind: 'model'; model: string | undefined }
      | { kind: 'reasoningEffort'; effort: string | undefined }
      | { kind: 'planMode'; on: boolean },
    by: Caller,
  ): Promise<SessionSettingChanged> {
    return this.sessionSettings.setSessionSetting(sessionId, change, by)
  }

  private whatWasReported(sessionId: string): { reported?: ReportedModel } {
    return this.sessionSettings.whatWasReported(sessionId)
  }

  /**
   * Approve the plan: stop proposing, and say so to the agent — one gesture (060).
   *
   * ⚠️ **Three steps, in this order, and the order is the whole design.** The mode change is
   * recorded in the handle first, so the very turn this command sends is the one that carries
   * `{mode:'default'}` — the measured thing that ends plan mode. Then it is persisted, so a resume
   * cannot put the conversation back to proposing. Only then is the message sent.
   *
   * Persisting BEFORE the send, deliberately, and it is the same "which way to be wrong" choice
   * `send()` makes about the approval profile. A send that fails after the write leaves a session
   * that has genuinely left plan mode and a row that agrees — the user has only to say something
   * themselves, and their next message carries the switch. Writing afterwards would leave the
   * opposite: a live session no longer planning beside a row that still says it is, which comes
   * back from a restart quietly proposing again.
   *
   * ⚠️ **It is not a permission and it blocks nothing.** No provider is waiting on it, no turn is
   * held open by it, and an unattended auto/yolo session nobody ever presses it for runs to
   * completion exactly as it does today. 056's hazard is a consent surface consulted ABOVE the
   * auto-approve early return, silently stopping a yolo run; the way this avoids it is by not being
   * on that path at all — nothing here touches `canUseTool`, the permission broker, or any set the
   * approval path reads.
   */
  async endPlanMode(sessionId: string, by: Caller, text?: string): Promise<void> {
    const session = this.require(sessionId, by)
    // ⚠️ **Refuse before anything moves if the conversation could not take the message anyway**
    // (060 review). This composes two operations and only the second can fail for ordinary reasons
    // — a turn already running, a session that has ended — so without this the first would land, be
    // persisted and be announced, and then the send would throw: a conversation recorded as
    // released, with its bar gone, that never actually said anything. The button is disabled in
    // exactly these states, so reaching here means the UI was a moment stale, and the cost of being
    // right about it is one refused click.
    //
    // Leaving planning without sending a message can happen during a running turn: the mode change applies to the next `turn/start`. Only a send needs the idle guard. Refuse an ended session because there is no next turn to carry the change.
    const status = session.handle.status()
    if (text === undefined ? status === 'ended' || status === 'errored' : status !== 'idle') {
      const why = status === 'ended' || status === 'errored' ? 'over' : 'still working'
      const what = text === undefined ? 'leave planning' : 'start work on the plan'
      throw new Error(`cannot ${what}: this conversation is ${why}`)
    }
    // ⛔ **The go-ahead is a TURN, and until 149 it was the one that skipped the gate** (148 H2).
    // Everything below sends a message; {@link assertCanTakeTurn} is what every other path calls
    // before one, and this path called none of it. The failure was not just an ungated turn: the
    // release is persisted and published FIRST, so a conversation could lose its plan bar durably
    // and then start work on the very sign-in the machine had moved off.
    //
    // ⚠️ **Only for the go-ahead, and the asymmetry is 085's.** Leaving planning with no message
    // sends nothing, starts no turn and needs no credential — refusing it would make a superseded
    // sign-in a reason you may not stop steering, which is not a thing it has any business deciding.
    //
    // ⚑ **Before `setPlanMode(false)`, not after.** A refusal here costs one click; a refusal after
    // the release costs the plan bar, durably, for a turn that never happened.
    // ⚑ `attached: 0` is a FACT here, not a default: the go-ahead carries no attachments (234 §3).
    // ⚑ **708 · `from: null`, the app's** — the go-ahead is BroBot's own sentence (see the send
    // below), so it is never a person's command whatever it says.
    let copyWait: ItsSignInMovedOn | undefined
    if (text !== undefined) {
      try {
        await this.assertCanTakeTurn(session, 'send', { text, attached: 0, from: null })
      } catch (error) {
        if (
          !(error instanceof ItsSignInMovedOn) ||
          this.homeCopies.get(session.provider)?.get(session.profileId)?.state !== 'pending'
        )
          throw error
        copyWait = error
      }
    }
    // Throws where the gesture does not apply — a session that never planned, one already
    // released, or a provider whose plan mode ends through its own approval card. The handle owns
    // that judgement; a second copy of it here would be free to disagree with the button the
    // renderer drew from the same source.
    // `setPlanMode(false)`, because 076 established that ending plan mode and turning plan mode off
    // are the same state transition and gave them one name. What makes THIS still a distinct
    // command is the composition below — release, then say so — not a distinct transition.
    await session.handle.setPlanMode(false)
    try {
      await this.recordCommand(
        session,
        () => this.settingRows.endPlanMode(sessionId, this.now()),
        'provider_session',
      )
    } catch (error) {
      // A release that was not recorded did not happen: the provider goes back to planning, so the
      // same press can be made again. A session that has ended meanwhile keeps the write's error.
      await session.handle.setPlanMode(true).catch(() => {})
      throw error
    }
    // ⚑ 740 · what the ledger now holds — {@link recordPlanPhase} compares against it.
    session.planAsRecorded = false
    // ⚑ **D-018 · no longer planning**: leaving with no message starts no turn, so it is counted.
    this.stateMayHaveMoved(sessionId)
    // Published BEFORE the send as well as after: `send` republishes anyway, but a send that throws
    // must still leave the button gone, because the mode really has changed.
    this.publishStateIfChanged(session)
    // Leaving stops here, and stopping here is the whole feature: the mode has changed, nothing was
    // said on the user's behalf, and the next thing the provider hears is whatever they type — which
    // carries `{mode:'default'}` with it, because that is how this transition has always travelled.
    // ⚑ Planning is one thing a reopen on the current sign-in waits for ({@link reopenForWhatWaits}).
    if (text === undefined) {
      const copy = this.homeCopies.get(session.provider)?.get(session.profileId)
      if (copy?.newerOnly !== true || copy.stillWanted !== undefined)
        void this.copyHomeWhenIdle(session.provider, session.profileId)
      this.reopenForWhatWaits(session)
      return
    }
    const moveHandoff = this.beginMoveHandoff(session, false)
    try {
      if (copyWait !== undefined) throw copyWait
      // 🔴 **The fourth door, and the ONLY one that must never carry a frame** (414). ⛔ It
      // reaches no {@link handToProvider} here — a go-ahead has no attachments and hands over no
      // task — and, more to the point, **these are not the caller's words.** ⚠️ **670 · a held
      // go-ahead DOES reach it, at the flush**, and carries no frame there because it was held as
      // {@link THE_APP_ITSELF}'s, which `originOf` answers `null`. `GO_AHEAD_MESSAGE` is a
      // renderer constant; the line below records the turn as `app_authored` unconditionally, for
      // exactly that reason, and a frame reading *Sent by `sess_…`* would attribute BroBot's own
      // sentence to whoever pressed the button.
      //
      // ⚠️ **`414` wrote one here first and the by-hand pass took it out.** The rule the frame
      // follows is *who wrote these words*, and {@link originOf} answers it from the CALLER —
      // which is right at the three doors that pass a caller's own text through and wrong at the
      // one that composes its own. ⚑ {@link THE_APP_ITSELF} catches the other three app-composed
      // producers by caller; this one is app-composed with a caller in front of it, so it is
      // caught by the text's origin instead, and said out loud rather than inferred.
      //
      // 🔴 **662 · and the stamp is the APP's for the same reason** — `null`, which
      // {@link provenanceOf} answers with no stamp at all. ⛔ **Never `this.originOf(by)`**: a
      // person pressed the button, but they did not type these words, and `person` means typed.
      // ⚑ **F093 · R2 — the go-ahead goes as written**, with nothing in front of it.
      session.wordsJustHandedOver = text
      session.wordsItWasHandedFor = [text]
      session.leadJustHandedOver = null
      // 🔴 **W4.189** — the folders this turn may also work in: a piece that ended while the plan
      // waited takes its folder with it, as at every other door.
      session.handle.setWorkFolders(this.theWorkFoldersFor(session, []))
      // ⚑ A person's go-ahead, as its row says ({@link aPersonsOwnWords}): the turn is theirs.
      this.aTurnIsHandedOver(session, { aPersons: true, names: [] }, false)
      await this.sendTheAppsWords(session, text)
    } catch (error) {
      // 🔴 **670 · two cases past the guard above, told apart by CLASS** (`657` F-b). ⛔ This said
      // *"a failure here means the session died between the two calls"*, and a lost race is not
      // that: another sender opened a turn while the release was being written, and the adapter
      // refused with {@link TurnInProgress} before anything was sent.
      //
      // ⚑ **A lost race is HELD, and it FLUSHES as BroBot's own words**: {@link THE_APP_ITSELF},
      // so it goes out with no frame and no stamp, and its `user_turn` is `app_authored` —
      // {@link whoseWordsTheseAre} answers exactly the row the line below writes by hand.
      // 🔴 **687 · and while it waits it IS marked as BroBot's** (R22, `670` F-a): the held rows
      // carry the whole authorship, so its `message_queued` says `app_authored` with no subject —
      // the go-ahead's own shape. ⚠️ Drawing that row as the go-ahead's entry is the frontend's. ⚠️ The
      // hold asks the gates as BroBot because the words are BroBot's; the presser's own wall was
      // asked at the top of this gesture, and the release it admitted has already happened.
      if (error instanceof TurnInProgress || (copyWait !== undefined && error === copyWait)) {
        try {
          await this.queueAs(
            sessionId,
            text,
            THE_APP_ITSELF,
            [],
            'work',
            {},
            WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
            'after-a-lost-race',
          )
        } catch (refused) {
          throw theGoAheadWasNotSent(refused)
        }
        return
      }
      // ⚑ **Anything else is a real failure** — the session ended, or the adapter refused the
      // turn. The handle and the row agree — both say released, which is TRUE — so nothing is
      // inconsistent; what is lost is the message. Said plainly, because otherwise the vanished bar
      // is the only visible consequence and it looks exactly like the click having worked.
      throw theGoAheadWasNotSent(error)
    }
    this.publishStateIfChanged(session)
    // Mark this `user_turn` as `app_authored`: pressing a button sends words BroBot wrote, not words the person typed. Keep sending the sentence because the provider needs it alongside the mode switch to start work.
    //
    // ⚠️ **Marked HERE rather than by the renderer**, for the reason `provider_transcript` is: a
    // transcript that only says whose words these are when a particular window happens to fold it
    // is one where a query, an export and a replay all still say "You". It is on the recorded event.
    //
    // ⚑ **Every `text` that reaches this line is app-authored, not just the button's.** `text` is
    // the go-ahead's message, and the go-ahead is a control — no composer path arrives here (the
    // composer calls `send`), so there is no case where this mark would be put on something a
    // person typed. The endgame's MCP caller would be another machine, not a person, and the mark
    // stays true for it.
    this.publishOurs(
      session,
      { type: 'user_turn', text, attribution: 'app_authored' },
      undefined,
      moveHandoff,
    )
  }

  private readonly offersClosedWithTheReply = new WeakMap<object, Caller>()

  private readonly turnHandover = new TurnHandover(() => this.deps, {
    slots: () => this.slots,
    now: () => this.now(),
    aTurnIsHandedOver: (session, whose, askedForTheStop, nothingRuns) =>
      this.aTurnIsHandedOver(session, whose, askedForTheStop, nothingRuns),
    closeOffersWhenReplyIsRecorded: (handoff, by) => this.offersClosedWithTheReply.set(handoff, by),
    emit: (session, message) => this.emit(session, message),
    noteHeldNoticesSent: (session, notices) => this.noteHeldNoticesSent(session, notices),
    readThreadLeads: (sessionId, before, signal) => this.readThreadLeads(sessionId, before, signal),
    requestNativeCompaction: (session, requestedBy, run, typedHandover) =>
      this.requestNativeCompaction(session, requestedBy, run, typedHandover),
    stampFor: (origin, handed) => this.stampFor(origin, handed),
    theWorkFoldersFor: (session, carrying) => this.theWorkFoldersFor(session, carrying),
    whereTheSenderStands: (sender, receiver, handing, drives, names, says) =>
      this.whereTheSenderStands(sender, receiver, handing, drives, names, says),
    withWhatThisLifeOwes: (session, said, currentPiece, heldNotices) =>
      this.withWhatThisLifeOwes(session, said, currentPiece, heldNotices),
    workThatNames: (conversation, unread) => this.workThatNames(conversation, unread),
  })

  private sendTheAppsWords(session: HostedSession, text: string): Promise<void> {
    return this.turnHandover.sendTheAppsWords(session, text)
  }

  refreshConfig(sessionId: string, by: Caller): ProviderConfigInfo {
    return this.sessionSettings.refreshConfig(sessionId, by)
  }

  private beginImmediateMoveHandoff(
    session: HostedSession,
    by: Caller,
    turn: UserTurnEvent,
  ): object {
    return this.turnHandover.beginImmediateMoveHandoff(session, by, turn)
  }

  private beginMoveHandoff(session: HostedSession, person: boolean): object {
    return this.turnHandover.beginMoveHandoff(session, person)
  }

  private handToProvider(
    session: HostedSession,
    text: string,
    handed: readonly HandedPath[],
    /**
     * 🔴 **The piece this turn gives or gives a new brief, or `null` when it delivers none** (412 as
     * a task, `410` F1; D-016 · R4) — see {@link ThePieceATurnCarries}: its label goes into the
     * sender line and into `messageNamingThePiece`'s last line, its title beside the label, and its
     * inputs beside them.
     *
     * ⛔ **Required at every call site, and one of the three passes `null`.** An optional parameter
     * here would make *"this turn gives no piece"* the thing a fourth send path gets by forgetting,
     * and the symptom would be an owner that cannot name its piece — which is the defect R4 closes,
     * arriving from inside. ⚑ `a-default-no-call-site-reaches`: there is no default.
     */
    handing: ThePieceATurnCarries | null,
    /**
     * ⚑ **F033 · the piece these words drive, when they name one** — {@link UserTurnEvent.drives},
     * as their row and their held entry keep it ({@link QueuedMessage.drives}) — so their sender is
     * named by the piece they are about ({@link whereTheSenderStands}). ⛔ Required, for
     * {@link handing}'s reason: `null` beside a piece, and on words that name none.
     */
    drives: string | null,
    /**
     * 🔴 **F088 · the piece an agent's note or follow-up names** — {@link TurnFacts.aboutPiece}, as
     * its held entry keeps it ({@link QueuedMessage.about}) — so its sender line says which piece the
     * words are about, as that piece stands now. ⛔ Required, for {@link handing}'s reason: `null` on
     * words that name none.
     */
    about: string | null,
    /**
     * 🔴 **Who these words came from, or `null` when the APP composed them** (414, 607) — see
     * {@link messageNamingItsSender}.
     *
     * ⚠️ **It read *"the conversation these words came from, or `null` when a person typed them"*
     * until 607**, and both halves moved: the person now has {@link THE_PERSON_AT_A_WINDOW}, which
     * is not a conversation, and `null` is left to {@link THE_APP_ITSELF} alone.
     *
     * ⛔ **Required at every call site, for {@link handing}'s reason exactly.** ⚑ Two of the three
     * DERIVE it — {@link originOf} from `by`, which is `413`'s ruling that the marking lives at
     * the door rather than in a producer that has to remember. ⚠️ **The third cannot**: the flush
     * has no caller, so it reads {@link QueuedMessage.origin} — the value the door already
     * derived — exactly as it reads {@link QueuedMessage.piece} one field over.
     */
    from: TurnOrigin | null,
    /**
     * Whose words these are, as their row says ({@link aPersonsOwnWords}): a turn with a person's
     * own words in it is theirs, and a piece's ending asks it no stop.
     */
    authorship: Pick<
      UserTurnEvent,
      'attribution' | 'work' | 'relayedFrom' | 'appNotice' | 'movedFrom' | 'says'
    >,
    /**
     * 🔴 **713 · `708` H-4 — the FIRST gate's answer, on the one path that has two** — see
     * {@link WhatTheGateDecided}. ⚑ Interrupt-and-send hands it over, so the command a person's
     * words ARE is decided before the running turn is stopped and not again after it.
     * ⚠️ **Absent on the other two paths**, whose gate and handover sit on either side of one path
     * re-check with nothing destroyed between them — they decide here, from what this life holds.
     */
    decided?: WhatTheGateDecided,
    /** Set when somebody asked for this conversation's running turn to be stopped to read these words now. */
    interrupting?: AStopAskedFor,
  ): ProviderHandover {
    return this.turnHandover.handToProvider(
      session,
      text,
      handed,
      handing,
      drives,
      about,
      from,
      authorship,
      decided,
      interrupting,
    )
  }

  private handTogetherToProvider(
    session: HostedSession,
    messages: readonly OneMessageOfATurn[],
  ): ProviderHandover {
    return this.turnHandover.handTogetherToProvider(session, messages)
  }

  private theLeadsItsThreadHolds(
    sessionId: string,
    provider: Provider,
    recorded: boolean,
    ordinal: number,
  ): Promise<ReturnType<typeof whatTheThreadHolds>['carried'] | null> {
    return this.turnHandover.theLeadsItsThreadHolds(sessionId, provider, recorded, ordinal)
  }

  private theLeadAReopenOwes(
    sessionId: string,
    provider: Provider,
    launchGave: WhatALaunchGave | null,
    reopenedThreadLeads: readonly ThreadLeadRow[] | null,
  ): { leadOwed?: { readonly text: string; readonly is: LeadInFront['is'] } | null } {
    return this.turnHandover.theLeadAReopenOwes(
      sessionId,
      provider,
      launchGave,
      reopenedThreadLeads,
    )
  }

  private readonly turnWords = new TurnWords(() => this.deps, {
    archived: () => this.archived,
    replacedBy: () => this.replacedBy,
    slots: () => this.slots,
    workReads: () => this.workReads,
    contextSizeOf: (conversation) => this.contextSizeOf(conversation),
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    now: () => this.now(),
    conversationForRead: (conversation) => this.conversationForRead(conversation),
    theIdsItStandsFor: (sessionId) => this.theIdsItStandsFor(sessionId),
    currentRulesOf: (profile) => this.currentRulesOf(profile),
    promptStarter: (parent) => this.promptStarter(parent),
    itIsAService: (conversation) => this.itIsAService(conversation),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    questionConversation: (conversation) => this.questionConversation(conversation),
    theWorkThatNamesUnder: (conversation, piece) => this.theWorkThatNamesUnder(conversation, piece),
    factsForTheTurnBlock: (session, currentPiece) =>
      this.factsForTheTurnBlock(session, currentPiece),
  })

  private withWhatThisLifeOwes(
    session: HostedSession,
    said: string,
    currentPiece: string | null,
    heldNotices: readonly QueuedMessage[],
  ): string {
    return this.turnWords.withWhatThisLifeOwes(session, said, currentPiece, heldNotices)
  }

  private profilePeers(
    profile: string,
    id: string | null,
  ): OtherConversations & { readonly revision: string } {
    return this.turnWords.profilePeers(profile, id)
  }

  private factsForTheTurnBlock(
    session: HostedSession,
    currentPiece: string | null,
  ): {
    readonly helpers: readonly AHelperInTheTurn[]
    readonly helpersIncomplete: boolean
    readonly questions: readonly AQuestionItHasOpen[] | null
    readonly personWait: string | null
    readonly nobodyWaiting: boolean
    readonly replyQuestionTurn: string | null
    readonly current: CurrentWorkInTheTurn
    readonly openHeldCount: number
  } {
    return this.workReads.factsForTheTurnBlock(session.id, currentPiece)
  }

  private whenAPersonLastWroteIn(sessionId: string): number | null {
    return this.turnWords.whenAPersonLastWroteIn(sessionId)
  }

  private theWordsHandedOverFor(
    session: HostedSession,
    words: readonly string[],
  ): { sent?: string } {
    return this.turnWords.theWordsHandedOverFor(session, words)
  }

  private takeWhatItsStopEnded(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void {
    return this.turnWords.takeWhatItsStopEnded(session, event)
  }

  private theQuestionsTheStopOfItsLastTurnEnded(sessionId: string): AQuestionAStopEnded[] {
    return this.turnWords.theQuestionsTheStopOfItsLastTurnEnded(sessionId)
  }

  private whereTheSenderStands(
    sender: ACallerWithAnId,
    receiver: string,
    /**
     * ⚑ The piece THESE words give, which has no row yet on the idle branch, or give a new brief —
     * see `handsYou`.
     */
    handing: ThePieceATurnCarries | null,
    /** ⚑ **F033** — the piece these words drive, when they name one: see `handToProvider`. */
    drives: string | null,
    /** 🔴 **F088** — the piece an agent's note or follow-up names: see `handToProvider`. */
    names: string | null,
    says: AgentMessageKind | undefined,
  ): WhereTheSenderStands {
    return this.turnWords.whereTheSenderStands(sender, receiver, handing, drives, names, says)
  }

  private onePieceAsItStandsNow(piece: string): WorkThatNamesIt | null {
    return this.turnWords.onePieceAsItStandsNow(piece)
  }

  private stampFor(
    origin: TurnOrigin | null,
    handed: readonly HandedPath[],
  ): TurnProvenance | undefined {
    return this.turnWords.stampFor(origin, handed)
  }

  private readonly sendBlock = this.makeSendBlock()

  private makeSendBlock(): SendBlock {
    const readHost = (): RuntimeHost => this
    return new SendBlock({
      takesADeliveryNow: (...args) => this.takesADeliveryNow(...args),
      aPersonsWindowTakesIt: (...args) => this.aPersonsWindowTakesIt(...args),
      sendAs: (...args) => this.sendAs(...args),
      keepThenStart: (...args) => this.keepThenStart(...args),
      requireToMessage: (...args) => this.requireToMessage(...args),
      sessionFor: (...args) => this.sessionFor(...args),
      assertCanTakeTurn: (...args) => this.assertCanTakeTurn(...args),
      originOf: (...args) => this.originOf(...args),
      itStoppedUnder: (...args) => this.itStoppedUnder(...args),
      get homeCopies() {
        return readHost().homeCopies
      },
      aReopenCarriesIt: (...args) => this.aReopenCarriesIt(...args),
      queueAs: (...args) => this.queueAs(...args),
      thePieceTheseWordsDrive: (...args) => this.thePieceTheseWordsDrive(...args),
      get profileOf() {
        return readHost().profileOf
      },
      originalAskPart: (...args) => this.originalAskPart(...args),
      beginImmediateMoveHandoff: (...args) => this.beginImmediateMoveHandoff(...args),
      forgetReplyHandoff: (handoff) => this.offersClosedWithTheReply.delete(handoff),
      closeOffersForRecordedHandoff: (session, handoff) =>
        this.closeOffersForRecordedHandoff(session, handoff),
      aCallersWordsNoLongerGoStraightIn: (...args) =>
        this.aCallersWordsNoLongerGoStraightIn(...args),
      compactBeforeTheNextInput: (...args) => this.compactBeforeTheNextInput(...args),
      get pendingAskRecording() {
        return readHost().pendingAskRecording
      },
      beginAskHandoff: (...args) => this.beginAskHandoff(...args),
      handToProvider: (...args) => this.handToProvider(...args),
      settleUnacceptedAsk: (...args) => this.settleUnacceptedAsk(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      publishOurs: (...args) => this.publishOurs(...args),
      theInputsOf: (...args) => this.theInputsOf(...args),
      get deps() {
        return readHost().deps
      },
      get slots() {
        return readHost().slots
      },
      get caughtSendsAwaitingAStart() {
        return readHost().caughtSendsAwaitingAStart
      },
      deliverWhenItRuns: (...args) => this.deliverWhenItRuns(...args),
      stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
      flushQueued: (...args) => this.flushQueued(...args),
      get aTurnWentIn() {
        return readHost().aTurnWentIn
      },
      now: (...args) => this.now(...args),
      theWordsHandedOverFor: (...args) => this.theWordsHandedOverFor(...args),
      publishRecordedOurs: (...args) => this.publishRecordedOurs(...args),
      recordOurs: (...args) => this.recordOurs(...args),
      recordAcceptedAsk: (...args) => this.recordAcceptedAsk(...args),
    })
  }

  send(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
    facts: FactsAQueueCarries = {},
  ): Promise<WordsKeptForItsStart | void> {
    return this.sendBlock.send(sessionId, text, by, attachments, facts)
  }

  private sendAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    how: Parameters<SendBlock['sendAs']>[4],
  ): Promise<WordsKeptForItsStart | void> {
    return this.sendBlock.sendAs(sessionId, text, by, attachments, how)
  }

  private thePieceTheseWordsDrive(recipient: string, facts: TurnFacts): string | null {
    return this.sendBlock.thePieceTheseWordsDrive(recipient, facts)
  }

  private theInputsOf(
    piece: string,
  ): readonly { readonly resource: string; readonly name: string }[] {
    return this.sendBlock.theInputsOf(piece)
  }

  private itStoppedUnder(session: HostedSession): boolean {
    return this.sendBlock.itStoppedUnder(session)
  }

  noteRefusal(sessionId: string, tool: ToolName, refused: RefusalFacts): void {
    return this.sendBlock.noteRefusal(sessionId, tool, refused)
  }

  private publishOurs(
    session: HostedSession,
    event: Parameters<SendBlock['publishOurs']>[1],
    at?: number,
    moveHandoff?: object,
    personalHandover?: number,
    askReceipt?: AcceptedAskReceipt,
  ): void {
    return this.sendBlock.publishOurs(session, event, at, moveHandoff, personalHandover, askReceipt)
  }

  private readonly pendingAskRecording = new WeakMap<
    HostedSession,
    { retry: () => void; release: () => void }
  >()

  private readonly askRecording = new AskRecording(() => this.deps, {
    slots: () => this.slots,
    now: () => this.now,
    pendingAskRecording: () => this.pendingAskRecording,
    emitOurs: (session, message) => this.emitOurs(session, message),
    rememberLedgerOrdinal: (session, ordinal) => this.rememberLedgerOrdinal(session, ordinal),
    writeRecord: (sessionId, table, write) => this.writeRecord(sessionId, table, write),
    tellWhoeverGaveTheWork: (holder) => this.tellWhoeverGaveTheWork(holder),
    takeLedgerOrdinal: (session) => this.takeLedgerOrdinal(session),
    record: (session, write, table) => this.record(session, write, table),
    aScheduleRowWasKept: (conversation, ordinal, event, at) =>
      this.aScheduleRowWasKept(conversation, ordinal, event, at),
    noteItsLaunchedRow: (session, ordinal) => this.noteItsLaunchedRow(session, ordinal),
  })

  private retryAskRecording(session: HostedSession, beforeAnotherRow: boolean): boolean {
    return this.askRecording.retryAskRecording(session, beforeAnotherRow)
  }

  private publishRecordedOurs(
    session: HostedSession,
    written: RuntimeEventMessage,
    moveHandoff?: object,
    personalHandover?: number,
  ): void {
    const event = written.event
    if (event.type === 'user_turn' && personalHandover === session.personalHandover) {
      const parts = theMessagesOf(event)
      if (
        parts.some((part) =>
          TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || part[key] === undefined),
        )
      ) {
        session.personalWorkTurn = this.deps.store.theOpenTurn(session.id)?.id ?? null
      }
    }
    if (moveHandoff !== undefined && session.moveRequestHandoff === moveHandoff) {
      session.moveRequestTurn = null
      session.moveRequestRowPending = false
      const turn = this.deps.store.theOpenTurn(session.id)
      if (
        event.type === 'user_turn' &&
        turn !== null &&
        event.parts === undefined &&
        TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || event[key] === undefined)
      ) {
        session.moveRequestTurn = { id: turn.id }
      }
    }
    this.emitOurs(session, written)
    if (event.type === 'user_turn') this.closeOffersForRecordedHandoff(session, moveHandoff)

    // 🔴 **D-033 · a turn whose `working` status came before its words: compared again, now the words
    // name what it drives** ({@link HostedSession.itsWorkWasReadBeforeItsWords}) — once, and
    // announced only when a piece moved ({@link sayWhenItsWorkMoved}). ⛔ One more read of what it
    // holds, once per turn of ours and never per row; a conversation that holds nothing reads
    // nothing. Never a scan.
    if (event.type === 'user_turn' && session.itsWorkWasReadBeforeItsWords) {
      session.itsWorkWasReadBeforeItsWords = false
      try {
        this.sayWhenItsWorkMoved(session.id, this.whatItHolds(session.id))
      } catch (error) {
        console.warn(
          `runtime host could not read what ${session.id} holds as its words landed: ${errorMessage(error)}`,
        )
      }
    }
    // 🔴 **729 · PM ruling R89 — a held ANSWER that ends without being sent is a lost answer**, and
    // the record is written HERE and not at each caller, for `318`'s reason two blocks up: every
    // ending of a held message this host writes comes through this door — a stop that cut its
    // handover ({@link handOnWhatItHeld}), a path refused, a Cancel at its door
    // ({@link takeQueuedBack}) — so a later writer cannot come to forget it. ⚑ The crash's ending is the
    // store's, and it writes the same row (`SessionStore.settleStrandedMessages`).
    if (event.type === 'message_unqueued' && event.reason !== 'sent') {
      this.recordAnAnswerItsGiverNeverGot(session, event)
      // 🔴 **D-005a · F019 — and the stall a turn's end held for this queue may be owed now** — see
      // {@link askOnceTheQueueLeftItUndriven}.
      queueMicrotask(() => this.askOnceTheQueueLeftItUndriven(session))
    }
  }

  private askOnceTheQueueLeftItUndriven(session: HostedSession): void {
    return this.askRecording.askOnceTheQueueLeftItUndriven(session)
  }

  private recordAskRows(
    session: HostedSession,
    events: (generation: number, ordinal: number) => readonly TranscriptEvent[],
  ): RuntimeEventMessage[] {
    return this.askRecording.recordAskRows(session, events)
  }

  private recordAcceptedAsk(
    session: HostedSession,
    event: TranscriptEvent,
    receipt: AcceptedAskReceipt,
  ): { turn: RuntimeEventMessage; endings: readonly RuntimeEventMessage[] } | null {
    return this.askRecording.recordAcceptedAsk(session, event, receipt)
  }

  private originalAskPart({
    asks,
  }: Pick<TurnFacts, 'asks'>): Pick<UserTurnEvent, 'originalOpening'> {
    return this.askRecording.originalAskPart({
      asks,
    })
  }

  private beginAskHandoff(
    session: HostedSession,
    originals: readonly AskHandoffInput[],
  ): RecordedAskAttempt {
    return this.askRecording.beginAskHandoff(session, originals)
  }

  private settleUnacceptedAsk(
    session: HostedSession,
    attempt: RecordedAskAttempt | undefined,
    error: unknown,
  ): void {
    return this.askRecording.settleUnacceptedAsk(session, attempt, error)
  }

  private recordOurs(
    session: HostedSession,
    event:
      | WorkReconciliationEvent
      | ProviderFailureReconciliationEvent
      | WorkRecoveryEvent
      // ⚑ **439's sender-side receipt** — see {@link MessageSentEvent}.
      | MessageSentEvent
      | UserTurnEvent
      | UserDecisionEvent
      | QueuedMessageEvent
      | UnqueuedMessageEvent
      | UserCommandEvent
      | MemoryNoteEvent
      // ⚑ **332's launch row goes through this door like every other row this app authors.** It is
      // the one caller that publishes BEFORE the pump — see `createSession` — so it takes ordinal 0
      // and no other event's window can contain it.
      | MemoryLoadedEvent
      // ⚑ **A piece's reply is the same shape one verb over**: recorded and published like anything
      // else this app authors, and never with an ordinal taken inside another event's window.
      | WorkRepliedEvent
      // ⚑ **429's take-back, written like the row above it** — see {@link WorkTakenBackEvent}.
      | WorkTakenBackEvent
      // ⚑ **D-016 · `update_work`'s rows** — see {@link RuntimeHost.publishOurs}.
      | WorkRetitledEvent
      | ConversationTitledEvent
      | CurrentRulesSetEvent
      | PendingCompactionEvent
      | WorkStatusSetEvent
      | WorkRebriefedEvent
      | WorkClosedEvent
      // ⚑ **D-047 · the giver's own record of a give or a new brief** — see {@link WorkSentEvent}.
      | WorkSentEvent
      // ⚑ **394's routing row, the same shape one subject over** — recorded where the request it
      // describes was raised, so the two are adjacent in one ledger and no reader has to join.
      | RequestRoutedEvent
      // ⚑ **437's question row, recorded beside the routing above for that row's reason exactly.**
      | QuestionAskedEvent
      // ⚑ **582's rows**, recorded inside the write they belong to and shown once it is kept
      // (`InstructionDecisions`' publisher); an ask settled offline is the store's own row.
      | InstructionProposedEvent
      | InstructionChangedEvent
      | InstructionSettledEvent
      // An agent's request to register an MCP server — see {@link RuntimeHost.publishOurs}.
      | McpServerRequestedEvent
      // 🔴 **395's ask, and it is written BEFORE the provider is touched** — see
      // {@link WorkInterruptedEvent}. The ordinal it takes is inside the turn it stops, which is
      // what lets `events.turn_id` carry it and `lastTurnStop` narrow to it.
      | WorkInterruptedEvent
      // ⚑ **723's** — that ask unanswered, inside the turn it was about; see {@link StopUnansweredEvent}.
      | StopUnansweredEvent
      // ⚑ **397's ending for a card that ask threw away**, written in the same synchronous stretch
      // and immediately after it, so *what was stopped* and *who stopped it* are neighbouring rows.
      | RequestInterruptedEvent
      // ⚑ **D-009 · F012** — a question its asker withdrew, and one its recipient never answered.
      | QuestionWithdrawnEvent
      // ⚑ **398's deadline row**, the only one that arrives carrying a time of its own.
      | RequestEscalatedEvent
      // ⚑ **400's launch row**, stamped at the launch like everything around it — see
      // {@link WorkRestartedEvent}. It is written by `SessionStore.settleRestartedWork` and never
      // through here; the arm exists so a live host CAN say it if a later dispatch needs to.
      | WorkRestartedEvent
      // 🔴 **404's receipt, and it is the one row this app writes into a conversation ABOUT ANOTHER
      // ONE** — see {@link WorkStallTold}. It is recorded immediately after the notice it is a
      // receipt for, so the two are adjacent in the parent's ledger and no reader has to join.
      | WorkStallTold
      // ⚑ **405's refusal** — see {@link noteRefusal}.
      | ToolRefusedEvent
      // 🔴 **415's record that a reply landed nowhere** — see {@link ReplyUndeliveredEvent}. ⚠️ It
      // is written into the ledger of the conversation that REPLIED, immediately after its
      // `work_replied` when the delivery refused it — or, since `729` (R89), LATER, when an answer
      // held for its giver ended unsent ({@link recordAnAnswerItsGiverNeverGot}); either way it is in
      // the replier's own ledger, so no reader has to join.
      | ReplyUndeliveredEvent
      // ⚑ **673 · the reopen, said by the host** — see {@link ReopenedEvent}.
      | ReopenedEvent
      | LaunchedEvent
      // ⚑ **D-017 · R10** — this conversation took the place of one that can never be reopened, and
      // the old one's last row, written while something still holds it.
      | ReplacesEvent
      | ReplacedByEvent
      | QuestionRecipientEndedEvent
      | QuestionEndedWithItsPieceEvent
      | RestoredFromTheArchiveEvent
      // ⚑ **A level this app states**: what its plan lists, as a receipt or a provider's level
      // changes it ({@link sayWhatIsScheduled}).
      | Extract<RuntimeEvent, { type: 'scheduled_work' }>,
    /** See {@link publishOurs} — a deadline's moment, when it is not this one. */
    stamped?: number,
  ): RuntimeEventMessage {
    return this.askRecording.recordOurs(session, event, stamped)
  }

  /**
   * Send a row this app authored, if there is anyone to send it to.
   *
   * ⚠️ **Separate from {@link recordOurs} so the CALLER chooses the moment.** Every caller but one
   * wants both at once and goes through {@link publishOurs}; {@link deliver} is the one that must
   * record first and send after the event whose window it is inside.
   */
  private emitOurs(session: HostedSession, message: RuntimeEventMessage): void {
    if (!this.aWindowSeesIt(session)) return
    this.emit(session, message)
  }

  /**
   * Whether a window is shown this conversation's rows: the one holding it, or one that draws it
   * from its ledger ({@link lookingAtItsRecord}).
   */
  private aWindowSeesIt(session: HostedSession): boolean {
    return session.sink.alive || this.lookingAtItsRecord.has(session.id)
  }

  /** Carry the current projection without querying a ledger on streaming frames. */
  private withCurrentAgentState(message: RuntimeEventMessage): RuntimeEventMessage {
    if (this.deps.statesMoved === undefined || this.launches.closed) return message
    let known = this.stateSaid.get(message.sessionId)
    if (known === undefined || this.statesToAsk.has(message.sessionId)) {
      if (known?.state !== null) {
        known = { state: null }
        this.stateSaid.set(message.sessionId, known)
        this.publicationSeq++
      }
      if (!this.statesToAsk.has(message.sessionId)) this.stateMayHaveMoved(message.sessionId)
    }
    return {
      ...message,
      agentState: known?.state ?? null,
      published: { epoch: this.publicationEpoch, seq: this.publicationSeq },
    }
  }

  /**
   * 🔴 **The one door every ordinal-bearing message leaves by — and the place that notices when one
   * leaves out of turn** (320 §4.1).
   *
   * ⚠️ **This exists because a count was low.** The dispatch asked for every caller that could
   * publish from inside another event's window. `main` had **thirteen** callers of
   * {@link publishOurs} — not the twelve I first counted — and one of them WAS the defect, so twelve
   * are left here. ⚑ Enumerating them properly turned up a SECOND disorder nobody had reported:
   * A write-failure notice takes its ordinal at SEND time and used to fire from inside
   * `publishOurs`, so a turn-ending status on a broken database put **182, 183, 181** on the wire.
   * Both are closed. ⛔ **But that is a walk of a call graph, not a mechanism.** `runFinalize`
   * publishes a `message_unqueued` as its FIRST statement, ahead of its own first `await`, and it is
   * safe today for one reason only: nothing calls `finalize` synchronously from inside `deliver`.
   * The day something does, it is 320 again through a different door — and nobody would know until
   * a user photographed two more of them.
   *
   * ⚠️ **No test reaches this branch, and saying so is the point** (074). Every path that could
   * trip it has been closed, so it is a tripwire for a defect that does not exist yet; a mutation row
   * for it would record as a survivor and mean nothing. It is four lines and one integer compare,
   * and it is deliberately uncovered rather than covered by a test that proves only itself.
   *
   * ⚑ **So the invariant is checked rather than argued.** One integer compare per event, and its
   * failure mode is a line in the log naming the session and both ordinals — not silence (092 §4),
   * and not a reordering buffer, which would hide the defect instead of reporting it. The person is
   * told by a different instrument: `session-record.ts` draws the arrival on the transcript, and
   * 320 made that sentence true in both directions.
   *
   * ⚠️ **Against the HIGHEST sent, not the last one**, for the reason the renderer's `nextOrdinal`
   * learned the same day: comparing with the previous value makes one reorder report itself again on
   * the next event that arrives perfectly in sequence.
   */
  private emit(session: HostedSession, message: RuntimeEventMessage): void {
    if (session.sentOrdinal !== null && message.ordinal < session.sentOrdinal) {
      console.error(
        `runtime session ${session.id}: ordinal ${message.ordinal} went out after ` +
          `${session.sentOrdinal} — something published from inside another event's window, and ` +
          'this conversation will report it as arriving out of order',
      )
    }
    session.sentOrdinal = Math.max(session.sentOrdinal ?? message.ordinal, message.ordinal)
    const outgoing =
      message.event.type === 'reopened'
        ? {
            ...message,
            workAncestry: {
              update: true as const,
              agents: [],
              tools: [],
              dispatches: [],
              after: session.workAncestryAfter,
              ...session.workAncestry.context(),
            },
          }
        : message
    const shown = transcriptMessageForDisplay(
      this.withCurrentAgentState(outgoing),
      session.provider,
    )
    session.sink.send(shown)
    this.ledgerWrites.showTheWindowsThatDoNotHoldIt(session.id, session.sink.ownerId, shown)
  }

  private readonly sendAndQueue = new SendAndQueue(() => this.deps, {
    interruptWaitMs: () => this.interruptWaitMs,
    slots: () => this.slots,
    aPersonsWindowTakesIt: (sessionId, window) => this.aPersonsWindowTakesIt(sessionId, window),
    aReopenCarriesIt: (error, by, session) => this.aReopenCarriesIt(error, by, session),
    askTheWorkToStop: (session, by, reason) => this.askTheWorkToStop(session, by, reason),
    assertCanTakeTurn: (session, verb, content) => this.assertCanTakeTurn(session, verb, content),
    beginImmediateMoveHandoff: (session, by, turn) =>
      this.beginImmediateMoveHandoff(session, by, turn),
    forgetReplyHandoff: (handoff) => this.offersClosedWithTheReply.delete(handoff),
    compactBeforeTheNextInput: (session) => this.compactBeforeTheNextInput(session),
    deliverWhenItRuns: <T>(
      sessionId: string,
      text: string,
      by: Caller,
      attachments: readonly HandedPath[],
      _says: AgentMessageKind | null,
      deliver: (to: string) => Promise<T>,
      messageAct?: string,
    ) => this.deliverWhenItRuns<T>(sessionId, text, by, attachments, _says, deliver, messageAct),
    ensureRunning: (sessionId, window) => this.ensureRunning(sessionId, window),
    flushQueued: (session) => this.flushQueued(session),
    handToProvider: (
      session,
      text,
      handed,
      handing,
      drives,
      about,
      from,
      authorship,
      decided,
      interrupting,
    ) =>
      this.handToProvider(
        session,
        text,
        handed,
        handing,
        drives,
        about,
        from,
        authorship,
        decided,
        interrupting,
      ),
    inLineWithItsRails: <T>(
      address: string,
      text: string,
      by: Caller,
      attachments: readonly HandedPath[],
      messageAct: string | undefined,
      atItsTurn: (to: string, runs: boolean) => Promise<T>,
    ) => this.inLineWithItsRails<T>(address, text, by, attachments, messageAct, atItsTurn),
    itJoinsWhatWaits: (session, text, from) => this.itJoinsWhatWaits(session, text, from),
    itStoppedUnder: (session) => this.itStoppedUnder(session),
    keptUntilItStarts: (to, text, facts, kind, left) =>
      this.keptUntilItStarts(to, text, facts, kind, left),
    messageDestination: (address) => this.messageDestination(address),
    nonPersonStopRefusal: (session, by) => this.nonPersonStopRefusal(session, by),
    noteUserCommand: (sessionId, command, by, target) =>
      this.noteUserCommand(sessionId, command, by, target),
    originOf: (by) => this.originOf(by),
    profileOf: (conversation) => this.profileOf(conversation),
    publishOurs: (session, event, at, moveHandoff, personalHandover) =>
      this.publishOurs(session, event, at, moveHandoff, personalHandover),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    queueAs: (sessionId, text, by, attachments, kind, facts, says, mode, onAStop) =>
      this.queueAs(sessionId, text, by, attachments, kind, facts, says, mode, onAStop),
    requireToMessage: (sessionId, by, messageAct) =>
      this.requireToMessage(sessionId, by, messageAct),
    runsNow: (sessionId) => this.runsNow(sessionId),
    sayWhenTheStopGoesUnanswered: (session, stopping, by) =>
      this.sayWhenTheStopGoesUnanswered(session, stopping, by),
    send: (sessionId, text, by, attachments, facts) =>
      this.send(sessionId, text, by, attachments, facts),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    stateOfARecordedMessage: (owner, id) => this.stateOfARecordedMessage(owner, id),
    takesADeliveryNow: (sessionId) => this.takesADeliveryNow(sessionId),
    tellWhoeverGaveTheWork: (holder) => this.tellWhoeverGaveTheWork(holder),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    waitForIdle: (session) => this.waitForIdle(session),
    whatTheseWordsAre: (session, content) => this.whatTheseWordsAre(session, content),
    settledWithin: (promise, ms) => settledWithin(promise, ms),
  })

  sendInterrupting(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
  ): Promise<WordsKeptForItsStart | void> {
    return this.sendAndQueue.sendInterrupting(sessionId, text, by, attachments)
  }

  queueMessage(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
    kind: MailboxKind = 'work',
    facts: FactsAQueueCarries = {},
    says: AgentMessageKind = WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome> {
    return this.sendAndQueue.queueMessage(
      sessionId,
      text,
      by,
      attachments,
      kind,
      facts,
      says,
      onRecipient,
    )
  }

  private keepThenStart(
    address: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    straightIn: (to: string) => Promise<QueueOutcome>,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome> {
    return this.sendAndQueue.keepThenStart(
      address,
      text,
      by,
      attachments,
      kind,
      facts,
      says,
      straightIn,
      onRecipient,
    )
  }

  /** Keep the recipient's message before opening a stopped conversation. */
  holdAgentMessageForStart(
    sessionId: string,
    text: string,
    by: Caller,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
  ): Promise<RecordedAgentMessage | null> | null {
    const destination = this.theOneInItsPlace(sessionId)
    if (this.takesADeliveryNow(destination) || this.deps.store.recordedOne(destination) === null) {
      return null
    }
    return this.afterWhatArrivedFirst(destination, async () => {
      const next = this.theOneInItsPlace(destination)
      if (this.runsNow(next)) return null
      const { to, kept, noteSending } = await this.keepMessageForTheNextStart(
        next,
        text,
        by,
        [],
        'work',
        facts,
        says,
      )
      const id = kept.messageId
      return startRecordedMessage(
        { id, to, ...(noteSending === undefined ? {} : { noteSending }) },
        {
          start: () => this.ensureRunning(to, null),
          waitForFlush: () => this.slots.get(to)?.session?.flushing,
          state: () => this.stateOfARecordedMessage(to, id),
          failedStart: (error) => this.sendFailedAfterRecording(error),
        },
      )
    })
  }

  private readonly stopAsks = new StopAsks(() => this.deps, {
    slots: () => this.slots,
    interruptWaitMs: () => this.interruptWaitMs,
    cardReads: () => this.cardReads(),
    isCurrentLife: (session) => this.isCurrentLife(session),
    itIsAService: (conversation) => this.itIsAService(conversation),
    itsNextPieceWaitsForTheStop: (session, stop) => this.itsNextPieceWaitsForTheStop(session, stop),
    mayInterrupt: (sessionId) => this.mayInterrupt(sessionId),
    oneLedgerReadPerAnswer: (unread) => this.oneLedgerReadPerAnswer(unread),
    originOf: (by) => this.originOf(by),
    publishOurs: (session, event) => this.publishOurs(session, event),
    queueMessage: (sessionId, text, by, attachments, kind, facts, says, onRecipient) =>
      this.queueMessage(sessionId, text, by, attachments, kind, facts, says, onRecipient),
    sessionFor: (sessionId, gate) => this.sessionFor(sessionId, gate),
    stateOf: (sessionId, reads, unread, ledger, workOut, owedBy) =>
      this.stateOf(sessionId, reads, unread, ledger, workOut, owedBy),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    theReachOfACallersWords: (sessionId, queued) => this.theReachOfACallersWords(sessionId, queued),
    whatItIsStoppedOn: (sessionId, ledger, permissionOnly) =>
      this.whatItIsStoppedOn(sessionId, ledger, permissionOnly),
    whatStillRunsIn: (sessionId) => this.whatStillRunsIn(sessionId),
    whyItWaitsForItsSignIn: (sessionId) => this.whyItWaitsForItsSignIn(sessionId),
    reopenWhatItsBackgroundWorkHolds: (session, notice) =>
      this.reopenWhatItsBackgroundWorkHolds(session, notice),
  })

  messageAgentNow(
    sessionId: string,
    text: string,
    by: Caller,
    says: AgentMessageKind,
    facts: FactsAQueueCarries = {},
  ): Promise<MessageNowOutcome> {
    return this.stopAsks.messageAgentNow(sessionId, text, by, says, facts)
  }

  private heldBehindATurn(messageId: string): boolean {
    return this.stopAsks.heldBehindATurn(messageId)
  }

  private aTurnRunsIn(session: HostedSession): boolean {
    return this.stopAsks.aTurnRunsIn(session)
  }

  private theStopForAHeldAnswer(
    asker: string,
    /** `null` while the words are still on their way to being held. */
    messageId: string | null,
    stopAs: Caller | null,
  ): { readonly stop: TheStopItsWordsAsked | null; readonly held: boolean } {
    return this.stopAsks.theStopForAHeldAnswer(asker, messageId, stopAs)
  }

  private stopTheTurnItWaitsBehind(
    session: HostedSession,
    waiting: QueuedMessage,
    by: Caller,
    personEndingMayStop = false,
  ): TheStopItsWordsAsked {
    return this.stopAsks.stopTheTurnItWaitsBehind(session, waiting, by, personEndingMayStop)
  }

  private withWhatItsStopLeft<T extends { readonly stop: TheStopItsWordsAsked | null }>(
    asked: T,
  ): Promise<T> {
    return this.stopAsks.withWhatItsStopLeft(asked)
  }

  /**
   * ⚑ **D-017 · R1 — does a delivery go straight in?** Running, registered, not on its way out and
   * not over, and nothing that arrived before it is still waiting for its start.
   */
  private takesADeliveryNow(sessionId: string): boolean {
    return !this.arrivals.has(sessionId) && this.runsNow(sessionId)
  }

  /** A local life the restart recovery can join instead of starting another. */
  private runsOrStartsHere(sessionId: string): boolean {
    const slot = this.slots.get(sessionId)
    return (
      this.runsNow(sessionId) ||
      this.startsInFlight.has(sessionId) ||
      (slot !== undefined && slot.session === null && !onItsWayOut(slot))
    )
  }

  /** ⚑ **D-017 · R1 — running, registered, not on its way out and not over.** */
  private runsNow(sessionId: string): boolean {
    const slot = this.slots.get(sessionId)
    if (slot === undefined || slot.session === null || onItsWayOut(slot)) return false
    const status = slot.session.handle.status()
    return status !== 'ended' && status !== 'errored'
  }

  // ── the give (D-016) ──────────────────────────────────────────────────────────────────────────

  /**
   * 🔴 **D-016 · the GIVE — a piece of work, to an agent, by its profile** (plan §3.5; R2, R3, R4).
   *
   * ⚑ **It goes to the one conversation this giver has with that agent** — woken if it has
   * stopped, replaced if it can never be reopened (R10) — and a conversation is STARTED only when
   * the giver has none. ⛔ **One conversation per helper per giver holds with no rule of its own**:
   * this is the one door that starts a child, and it starts one only when its lookup found none.
   *
   * ## ⛔ One synchronous stretch, from the rails to the reservation
   *
   * ⚠️ **Nothing is awaited from {@link admitGive} until {@link createSession} has reserved its slot,
   * or the brief has gone into {@link queueAs} or taken its place in {@link deliverWhenItRuns}' line**
   * (R2 step 5): two gives in one tick — Codex makes parallel tool calls — find one conversation,
   * the second finding the first one's reservation. ⚑ The files it hands over are its LAST rail —
   * kept inside the stretch, before anything is written (R2). ⚑ Inside the stretch and after every
   * rail: a new agent's identity row (R3), then the number (R4) — so the owner is told its label in
   * the brief's own sender line.
   *
   * ## ⚠️ What is written, and when
   *
   * ⛔ **The piece — its `work` row, its inputs' rows and its `work_given` row — once the brief is
   * sent or held**, in the conversation it actually reached ({@link recordTheGive}, from
   * {@link queueAs}). A refused or failed send leaves no piece; the number it took is burned, which
   * is honest — numbers never repeat. The same write records the giver's `work_sent` receipt with the title
   * and brief.
   *
   * ⚠️ **A launch or a delivery that fails after admission still THROWS**, and that is not a rail:
   * `give_work` classifies it, as `message_agent` and a start do.
   *
   * ## 🔴 D-042 · R4 — the giver may choose what the conversation runs on
   *
   * ⚑ **A give naming a model or an effort reads that provider's list BEFORE the stretch**
   * ({@link theListAGiveChoosesFrom}), and is judged inside it, after the rails, by the one seam
   * (`model-rails.ts`: the list, then the model's efforts) — so nothing awaits between the rails and
   * the reservation. ⚑ **A start runs on the pair judged; a conversation it has SWITCHES from this
   * piece on** — applied as the brief is handed over ({@link switchedFor}), and
   * taken back if the brief then does not arrive — and the provider never changes: ⛔ a conversation
   * that took its place on ANOTHER provider takes none of it. A give never writes an agent's
   * default (R2).
   */
  private grantsOf(conversation: string): readonly HeldGrant[] {
    return grantsOf(this.deps, conversation)
  }

  private theWorkFoldersFor(
    session: HostedSession,
    carrying: readonly ThePieceATurnCarries[],
  ): string[] {
    return theWorkFoldersFor(this.deps, session, carrying)
  }

  private theWorkFoldersALaunchCarries(conversation: string): string[] {
    return theWorkFoldersALaunchCarries(this.deps, conversation)
  }

  private whatAGrantReaches(conversation: string): 'writes' | 'reads' | 'already' {
    return whatAGrantReaches(this.deps, conversation)
  }

  giveWork(input: unknown, by: Caller): Promise<GiveOutcome> {
    return this.giveWorkRunner.give(input, by)
  }

  private taskForSendAttachment(sender: string, piece?: string): string | undefined {
    const held = this.heldBy(sender)
    return (
      held.find((one) => one.piece === piece)?.piece ??
      this.thePieceItIsOn(sender)?.piece ??
      held.find((one) => one.received)?.piece
    )
  }

  async prepareFilesForSend(
    sender: string,
    paths: readonly string[],
    piece?: string,
  ): Promise<PreparedSendFiles> {
    if (paths.length === 0) return { ok: true, files: [] }
    const task = this.taskForSendAttachment(sender, piece)
    if (task === undefined) {
      const offered = this.filesForKeeping(sender, paths)
      return offered.ok ? keepTasklessSendFiles(offered.root, offered.files) : offered
    }
    const kept = this.keepFilesForSend(sender, paths)
    if (!kept.ok) return kept
    const made = await this.writeTheRecord(sender, 'work_resource', () =>
      this.recordMadeFiles(task, kept.files, sender, this.now()),
    )
    return { ok: true, files: made.map(({ resource, name }) => ({ resource, name })) }
  }

  async prepareTextForSend(
    sender: string,
    field: string,
    text: string,
    piece?: string,
  ): Promise<PreparedSendText> {
    if (text.length <= INLINE_TEXT_LIMIT) return { ok: true, text }
    const on = this.taskForSendAttachment(sender, piece)
    const root = this.deps.resourcesRoot?.()
    if (on === undefined) {
      return root === undefined
        ? { ok: false, refusal: refuseResource('resource-store-unavailable') }
        : keepTasklessSendText(root, field, text)
    }
    const kept = keepSendOverflow(root, field, text)
    if (!kept.ok) return kept
    const overflow = kept.overflow
    if (overflow === null) return { ok: true, text }
    const actual = await this.writeTheRecord(sender, 'work_resource', () =>
      this.keptFiles.keepOverflow(on, overflow, sender, this.now()),
    )
    return {
      ok: true,
      text: textWithOverflowResource(kept.inline, actual.resource),
      preview: kept.inline,
      overflow: { ...overflow, file: { ...overflow.file, resource: actual.resource } },
    }
  }

  receiptForSend(facts: SendFacts): ReturnType<typeof sendReceipt> {
    const service = this.theServiceOf(facts.to) !== null
    if (!('profile' in facts)) {
      const delivery = { ...facts, heldBehindTurn: this.heldBehindATurn(facts.recorded.id) }
      return sendReceipt(delivery, this.deps.store, service)
    }
    let context: ContextReading | null = null
    if (facts.state.kind === 'cannot-run' && facts.state.cause.code === 'could-not-start') {
      context = this.slots.get(facts.to)?.session?.latestContext ?? null
    } else {
      try {
        context = this.contextOfConversation(facts.to)
      } catch (error) {
        console.warn(`give_work: could not read context for ${facts.to}: ${errorMessage(error)}`)
      }
    }
    return sendReceipt({ ...facts, context, readAt: this.now() }, this.deps.store, service)
  }

  private contextOfConversation(
    sessionId: string,
    live = this.slots.get(sessionId)?.session ?? null,
  ): ContextReading | null {
    if (live !== null) return live.latestContext
    const store = this.deps.store
    const reading = store.newestOfType?.(sessionId, 'context_reading')
    if (reading?.event.type !== 'context_reading') return null
    return hasCompactionAfter(store, sessionId, reading.ordinal, compactionClearsContext)
      ? { kind: 'unknown' }
      : reading.event.reading
  }

  stateOfARecordedMessage(owner: string, id: string): SendRecipientState {
    const behind = this.deps.store.messagesWaitingIn(owner).findIndex((one) => one.messageId === id)
    return behind === -1 ? { kind: 'started' } : { kind: 'queued', behind }
  }

  private sendFailedAfterRecording(
    error: unknown,
  ): Extract<SendRecipientState, { kind: 'cannot-run' }> {
    const cause = cannotRunOf(error, whyItWasNotDelivered(error))
    const problem = aWakeThatDidNotHappen(error)?.what
    const needsPerson =
      cause.code === 'could-not-start' &&
      (problem === 'sign-in' ||
        problem === 'no-sign-in-to-copy' ||
        problem === 'settings' ||
        problem === 'program' ||
        problem === 'folder' ||
        problem === 'gone-folder')
    return { kind: 'cannot-run', cause, ...(needsPerson ? { needsPerson: true } : {}) }
  }

  private itsProvider(profileSlug: string): ItsProvider {
    return this.modelCatalogues.itsProvider(profileSlug)
  }

  /**
   * ⚑ An agent keeps the provider a give first starts it on: saved as the start is reserved, when
   * nothing was saved for it — its conversations' provider, or this start's when it has none. ⛔ Not
   * when its conversations ran on both: that is a person's to choose. ⛔ Never for a person's own
   * launch, which runs where they chose and records no choice of theirs for the agent.
   *
   * ⚠️ Best-effort: a save that fails leaves the start to go on, and says so. ⚠️ Not announced: the
   * start's registration announces the roster ({@link register}), and a start that fails leaves it to
   * the next read.
   */
  private async saveItsProvider(profileSlug: string, starting: Provider): Promise<void> {
    try {
      const its = this.itsProvider(profileSlug)
      if (its.from === 'saved' || its.from === 'its-conversations-differ') return
      await this.creationBook.keepItsFirstProvider(profileSlug, its.provider ?? starting)
    } catch (error) {
      console.warn(`runtime host could not keep ${profileSlug}'s provider: ${errorMessage(error)}`)
    }
  }

  /**
   * ⚑ **D-042 · the provider a conversation runs on** — its running session's, reservation's,
   * else its row's; `null` when none is known.
   */
  private theProviderOfConversation(conversation: string): Provider | null {
    return (
      this.slots.get(conversation)?.session?.provider ??
      this.slots.get(conversation)?.provider ??
      this.deps.store.recordedOne(conversation)?.provider ??
      null
    )
  }

  /**
   * ⚑ **The pieces that stalled in a conversation, each with its cause**, given by `giver`
   * or by a conversation it took the place of, so what is named is what it holds from them.
   * Composed with the waits, so a piece waiting on an answer, a person or a child it gave is not
   * stalled. ⚑ A stop changes nothing: a piece stalled before its holder stopped is named
   * all the same.
   */
  private stallsIn(
    conversation: string,
    giver: string,
    stalledWhenRecorded: readonly AStallAGiveNames[] = [],
  ): readonly AStallAGiveNames[] {
    const fromIt = new Set<string | null>(this.theIdsItStandsFor(giver))
    const readWaits = this.oneWaitReadPerAnswer()
    const pieces = this.deps.store.openPiecesOf(conversation)
    return pieces.flatMap((piece) => {
      if (!fromIt.has(piece.giver) || piece.state !== 'stalled' || piece.stalledBecause === null) {
        return []
      }
      const waits = readWaits(conversation)
      const stalledBeforeStart = stalledWhenRecorded.some(
        (one) => one.label === piece.label && one.cause === piece.stalledBecause,
      )
      const [current] = composeWhatEachPieceIsWaitingOn([piece], () =>
        stalledBeforeStart && waits.aPerson ? { ...waits, aPerson: false } : waits,
      )
      return current?.state === 'stalled'
        ? [{ label: piece.label, cause: piece.stalledBecause }]
        : []
    })
  }

  /**
   * ⚑ **D-042 · the pair a conversation runs on now** — what its next turn asks for when it runs,
   * else its row's — or `null` when nothing is selected for it yet.
   */
  private thePairItRunsOn(conversation: string): ModelAndEffort | null {
    const running = this.slots.get(conversation)?.session ?? null
    if (running !== null) {
      const { model, reasoningEffort } = running.handle.settings
      return model.requested === undefined
        ? null
        : { model: model.requested, effort: reasoningEffort.requested ?? null }
    }
    const row = this.deps.store.findLive(conversation)
    return row?.model == null ? null : { model: row.model, effort: row.reasoningEffort }
  }

  /**
   * 🔴 **D-042 · R4 — a give's choice, applied to the conversation the brief is handed to** — as it
   * is handed over, so it holds from this piece on: the running handle asks for it from its next
   * turn, and the row records it for every later start. ⚑ **A pair it already runs is `unchanged`**,
   * asked first. The choice was judged against the list of the provider the brief was meant for.
   */
  private switchedFor(conversation: string, choice: ModelAndEffort): WhatItRunsOn['how'] {
    const now = this.thePairItRunsOn(conversation)
    if (now !== null && sameModel(now.model, choice.model) && now.effort === choice.effort) {
      return 'unchanged'
    }
    this.thePairSetOn(conversation, choice)
    return 'switched'
  }

  /**
   * ⚑ **D-042 · R4 — a give's switch taken back**: its brief did not arrive. ⛔ **Only while the pair
   * is still the one the give wrote** — a person's change, or a later give's, made since is theirs.
   */
  private switchedBack(
    conversation: string,
    wrote: ModelAndEffort,
    was: ModelAndEffort | null,
  ): void {
    const now = this.thePairItRunsOn(conversation)
    if (now === null || now.model !== wrote.model || now.effort !== wrote.effort) return
    this.thePairSetOn(conversation, was)
  }

  /**
   * ⚑ **D-042 · a pair set on a conversation by a give** — the running handle asks for it from its
   * next turn, and the row records it for every later start; a stopped one's row alone. ⚠️ `null`
   * is a row that named none, put back — a running handle always names one, so it is never asked
   * to stop.
   */
  private thePairSetOn(conversation: string, pair: ModelAndEffort | null): void {
    const running = this.slots.get(conversation)?.session ?? null
    if (running === null) {
      this.deps.store.setModel(conversation, pair?.model ?? null)
      this.deps.store.setReasoningEffort(conversation, pair?.effort ?? null)
      return
    }
    if (pair === null) return
    // ⚑ Both record synchronously, and are adopted at the turn boundary the brief's turn starts.
    void running.handle.setModel(pair.model).catch((error: unknown) => {
      console.warn(`give_work: ${conversation} did not take the model: ${errorMessage(error)}`)
    })
    void running.handle.setReasoningEffort(pair.effort ?? undefined).catch((error: unknown) => {
      console.warn(`give_work: ${conversation} did not take the effort: ${errorMessage(error)}`)
    })
    this.record(
      running,
      () => this.deps.store.setModel(conversation, pair.model),
      'provider_session',
    )
    this.record(
      running,
      () => this.deps.store.setReasoningEffort(conversation, pair.effort),
      'provider_session',
    )
  }

  /**
   * ⚑ **D-042 · what the give's answer says it runs on** — read after the brief was handed over, so a
   * start reports the pair its launch named, the provider's default by its name included. ⚑ Its
   * effort is marked as what its provider REPORTS only when the provider last reported that very
   * effort (R5) — else it is a request: a pair just switched or started has run no turn yet, and
   * Claude states its effort only as a turn ends.
   */
  private whatItRunsOnNow(
    conversation: string,
    /** The provider the give judged for — the conversation's own, when its row says nothing. */
    judged: Provider,
    how: WhatItRunsOn['how'],
    from: WhereItCameFrom | null,
    named: WhatItRunsOn['named'],
  ): WhatItRunsOn {
    const { selected, reported } = this.whatACardSaysItRunsOn(conversation)
    return {
      provider: this.theProviderOfConversation(conversation) ?? judged,
      model: selected?.model ?? null,
      effort: selected?.effort ?? null,
      effortReported:
        selected?.effort != null && reported !== null && reported.effort === selected.effort,
      how,
      from,
      named,
    }
  }

  /** Take personal work under an owned anchor after its request was recorded. */
  async takeOnWork(input: unknown, by: Caller): Promise<TakeOnWorkOutcome> {
    const parsed = takeOnWorkRequestSchema.safeParse(input)
    const malformed = (problems: readonly string[]): TakeOnWorkOutcome => ({
      ok: false,
      rail: 'malformed-request',
      detail: { problems },
    })
    if (!parsed.success) {
      return {
        ok: false,
        rail: 'malformed-request',
        detail: workRequestRefused(
          parsed.error.issues,
          input,
          Object.keys(takeOnWorkRequestSchema.shape),
        ),
      }
    }
    const asked = parsed.data
    const speaking = sessionSpeakingAs(by)
    const session = speaking === null ? null : (this.slots.get(speaking)?.session ?? null)
    if (
      session === null ||
      session.personalWorkTurn === null ||
      (session.handle.status() !== 'working' && session.handle.status() !== 'waiting_permission')
    )
      return { ok: false, rail: 'no-work-of-your-own', detail: {} }
    let parent: WorkRow | null
    let giver: string | null
    try {
      const opening = this.deps.store.recordedTurnOpening(session.id, session.personalWorkTurn)
      if (
        opening === null ||
        !theMessagesOf(opening).some((part) =>
          TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || part[key] === undefined),
        )
      )
        return { ok: false, rail: 'no-work-of-your-own', detail: {} }
      const unread = rowsUnreadOnce()
      const owned = this.deps.store.piecesOwnedBy(session.id, unread)
      if (unread.count > 0 || unread.ledgersSkipped > 0) throw new Error('unread work')
      const root = this.deps.store.rootOf(session.id)
      if (asked.piece !== undefined) {
        if (this.startupRepairs.size > 0) await this.settlePieceBeforeUse(asked.piece)
        parent = this.pieceNamed(asked.piece)
        if (parent === null || parent.owner !== session.id)
          return malformed(['That parent is not work you hold.'])
      } else if (this.itIsAService(session.id)) {
        const active = owned.filter(
          (piece) => TASK_IS_OPEN[piece.state] && !this.queuedAtAService(piece),
        )
        if (active.length > 1)
          return malformed(['Your current work is unclear. Name the parent in piece.'])
        parent = active.length === 1 ? this.deps.store.workById(active[0]!.piece) : root
      } else {
        // A request from a person hangs under the work its turn drives, else the one piece it was
        // given, else its own root.
        const personParts = theMessagesOf(opening).filter((part) =>
          TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || part[key] === undefined),
        )
        const driven = new Set(personParts.flatMap((part) => part.drives ?? part.piece ?? []))
        const explicit =
          driven.size === 1
            ? owned.find((piece) => driven.has(piece.piece) && piece.briefHandedOver === true)
            : undefined
        const open = owned.filter(
          (piece) => TASK_IS_OPEN[piece.state] && piece.briefHandedOver === true,
        )
        const given = open.filter((piece) => piece.giver !== null)
        if (explicit !== undefined) parent = this.deps.store.workById(explicit.piece)
        else if (given.length > 1)
          return malformed([
            `Say which of your pieces this is for (${labelsSaid(given.map((piece) => piece.label))}): name it in piece.`,
          ])
        else if (given.length === 1) parent = this.deps.store.workById(given[0]!.piece)
        else if (root !== null) parent = root
        else if (open.length > 1)
          return malformed(['Your current work is unclear. Name the parent in piece.'])
        else parent = open.length === 1 ? this.deps.store.workById(open[0]!.piece) : null
      }
      giver =
        parent !== null && parent.parent !== null
          ? parent.givenBy
          : this.itIsAService(session.id)
            ? null
            : this.theParentInItsPlace(session.id)
    } catch {
      return { ok: false, rail: 'work-record-unavailable', detail: {} }
    }
    const kept = this.keptFor(session.id, asked.inputs ?? [])
    if (!kept.ok) return { ok: false, resourceRefusal: kept.refusal }
    const brief = keepSendOverflow(this.deps.resourcesRoot?.(), 'brief', asked.brief)
    if (!brief.ok) return { ok: false, resourceRefusal: brief.refusal }
    const done = keepSendOverflow(
      this.deps.resourcesRoot?.(),
      'definition_of_done',
      asked.definition_of_done,
    )
    if (!done.ok) return { ok: false, resourceRefusal: done.refusal }
    const overflow = [brief.overflow, done.overflow].filter((one) => one !== null)
    const queued = this.itIsAService(session.id)
    const rootAt = parent === null ? this.now() : null
    const at = this.now()
    const inputs = inputsWithOverflow(kept.files, overflow)
    const briefText = textWithOverflowResource(brief.inline, brief.overflow?.file.resource)
    const taken = await this.workRecords.takeOnWork({
      owner: session.id,
      under: parent,
      piece: newWorkId(),
      title: asked.title,
      brief: briefText,
      definitionOfDone: done.inline,
      inputs,
      messageId: queued ? newQueuedMessageId() : null,
      ordinalAtLeast: session.ordinal,
      rootAt,
      at,
    })
    parent = taken.under
    const taking: Omit<ThePieceWrittenDown, 'inputBytes'> = {
      piece: taken.event.piece,
      parent: taken.under.piece,
      number: taken.number,
      label: taken.label,
      giver: null,
      title: asked.title,
      brief: briefText,
      definitionOfDone: done.inline,
      folder: null,
      givenFolder: null,
      inputs,
    }
    const entry = { sessionId: session.id, ordinal: taken.ordinal, at, event: taken.event }
    session.ordinal = Math.max(session.ordinal, entry.ordinal + 1)
    this.emitOurs(session, entry)
    this.theWorldMoved('work')
    let notice: 'sent' | 'held' | 'not-delivered' | null = null
    if (giver !== null) {
      try {
        const delivery = await this.queueMessage(
          this.theOneInItsPlace(giver),
          `The person gave ${this.whatToCallTheConversation(session.id)} new work: ${taking.title}.`,
          THE_APP_ITSELF,
          [],
          'notice',
          { appNotice: 'a-person-gave-new-work' },
        )
        notice = delivery.outcome === 'sent' ? 'sent' : 'held'
      } catch (error) {
        // ⚑ Card 103 · kept before a start that failed: the giver's next start reads it.
        notice = error instanceof AStartAfterItsWordsWereKept ? 'held' : 'not-delivered'
      }
    }
    if (queued) this.aServiceMayTakeItsNext(session.id)
    return {
      ok: true,
      piece: taking.piece,
      label: taking.label,
      title: taking.title,
      root: parent!.label,
      notice,
      queued,
      ...(overflow.length === 0 ? {} : { overflow }),
    }
  }

  /**
   * ⚑ **D-016 · a give's brief, delivered as any message is** — {@link queueMessage}'s two
   * branches: straight in when the conversation takes a delivery now, and a stop under the handover
   * waited out and the conversation started again, the brief handed again to `deliver` (D-017 · R1:
   * *still closing* is never the answer); otherwise {@link deliverWhenItRuns} — woken, replaced,
   * held or sent. ⚑ A delivery that fails says so by type ({@link ABriefThatDidNotArrive}), so
   * `give_work` never answers it as a launch.
   *
   * ⚠️ **Either branch is ENTERED before this method's first `await`**, so a give that finds a
   * conversation has handed its brief over, or taken its place in that conversation's line, inside
   * the give's synchronous stretch.
   */
  private async theBriefTo(
    conversation: string,
    giving: ThePieceWrittenDown,
    by: Caller,
    onRecorded: (to: string) => void,
    deliver: (to: string, onAStop?: (to: string) => Promise<QueueOutcome>) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome> {
    const recordAndStart = async (to: string): Promise<QueueOutcome> => {
      const live = this.slots.get(to)?.session ?? null
      if (live !== null && !this.itStoppedUnder(live)) return deliver(to)
      const queued = this.briefForTheNextStart(giving, by)
      this.recordTheGive(live ?? to, giving, queued.messageId, null, { queued })
      onRecorded(to)
      await this.ensureRunning(to, null)
      return (await this.aRecordedBriefWasDelivered(to, giving.piece))
        ? { outcome: 'sent' }
        : { outcome: 'queued', messageId: queued.messageId }
    }
    const inArrivalOrder = (address: string): Promise<QueueOutcome> =>
      this.afterWhatArrivedFirst(address, async () => {
        const to = this.theOneInItsPlace(address)
        if (this.startupRepairs.has(to)) await this.settleBeforeUse(to)
        return this.runsNow(to) ? deliver(to, recordAndStart) : recordAndStart(to)
      })
    try {
      return await (this.takesADeliveryNow(conversation)
        ? deliver(conversation, inArrivalOrder)
        : inArrivalOrder(conversation))
    } catch (error) {
      if (error instanceof RecordWriteFailed) throw error
      // The reservation may have disappeared before it recorded a conversation.
      const vanished =
        !(error instanceof AStartThatDidNotHappen) &&
        this.slots.get(conversation) === undefined &&
        this.deps.store.recordedOne(conversation) === null
      throw new ABriefThatDidNotArrive(
        conversation,
        vanished
          ? new AStartThatDidNotHappen(
              new SessionUnavailable('not-recorded', `no resumable session: ${conversation}`),
            )
          : error,
      )
    }
  }

  private briefForTheNextStart(
    piece: ThePieceWrittenDown,
    by: Caller,
  ): QueuedMessageEvent & { readonly messageId: string } {
    return {
      type: 'message_queued',
      kind: 'work',
      messageId: newQueuedMessageId(),
      text: piece.brief,
      piece: piece.piece,
      label: piece.label,
      forItsNextStart: true,
      ...whoseWordsTheseAre(by, this.profileOf),
    }
  }

  private async aRecordedBriefWasDelivered(owner: string, piece: string): Promise<boolean> {
    await this.slots.get(owner)?.session?.flushing
    return this.deps.store
      .piecesOwnedBy(owner)
      .some((one) => one.piece === piece && one.briefHandedOver === true)
  }

  private workerTerminalAgreesWithRouting(birth: string, terminal: string): boolean {
    return [birth, terminal].every(
      (seen) => !this.replacedBy.has(seen) || this.theOneInItsPlace(seen) === terminal,
    )
  }

  /**
   * 🔴 **D-016 · the pieces one conversation HOLDS** — its root, when it owns one, then its open
   * pieces, in the order they were given, each saying whether it is the root. ⛔ **The conversation
   * itself and never its predecessors**: a piece never changes owner, and a replaced root owner has
   * its own new root (R11). ⚑ **D-022 · R4 — and whether each has reached it**: its root always
   * has; a piece has unless its give still waits to be sent to it ({@link itsGiveStillWaits}).
   */
  private heldBy(conversation: string): readonly HeldPiece[] {
    const root = this.deps.store.rootOf(conversation)
    return [
      ...(root === null
        ? []
        : [{ piece: root.piece, label: root.label, giver: null, root: true, received: true }]),
      ...this.deps.store.openPiecesOf(conversation).map((one) => ({
        piece: one.piece,
        label: one.label,
        giver: one.giver,
        root: false,
        received: !this.itsGiveStillWaits(one),
      })),
    ]
  }

  private heldTaskLines(held: readonly HeldPiece[], limit: number): readonly string[] {
    return held
      .slice(0, limit)
      .map((task) => pieceLine(task.label, this.deps.store.workById(task.piece)?.title ?? null))
  }

  private missingTaskChoice(held: readonly HeldPiece[]): string {
    return aTaskChoiceSaid(this.heldTaskLines(held, 5), held.length)
  }

  replyTaskChoice(caller: string): string | undefined {
    const held = this.heldBy(caller).filter((task) => task.received && !task.root)
    return held.length > 1 ? this.missingTaskChoice(held) : undefined
  }

  private async settlePieceBeforeUse(spelled: string): Promise<void> {
    const row = this.pieceNamed(spelled)
    if (row !== null) await this.settleBeforeUse(row.owner)
  }

  /**
   * ⚑ **D-016 · the piece a caller spelled — by its label (`W1.2`) or its id (`work_…`)** — or `null`.
   * ⛔ It answers what exists; whether the caller may name it is each door's own question.
   */
  pieceNamed(spelled: string): WorkRow | null {
    return this.deps.store.workByLabel(spelled) ?? this.deps.store.workById(spelled)
  }

  /**
   * ⚑ **D-016 · what a piece a message names is to its sender and that agent** — see
   * {@link WhatAPieceIsToIt}. ⚠️ The agent id is read through the one in its place (R10), as every
   * door that takes one reads it.
   */
  whatAPieceIsTo(sender: string, agent: string, spelled: string): WhatAPieceIsToIt {
    const row = this.pieceNamed(spelled)
    if (row === null) return { is: 'none' }
    const there = this.theOneInItsPlace(row.owner) === this.theOneInItsPlace(agent)
    if (there && this.itWaitsQueuedThere(row)) {
      return { is: 'queued-there', piece: row.piece, label: row.label, title: row.title }
    }
    if (row.givenBy !== null && this.theIdsItStandsFor(sender).includes(row.givenBy)) {
      return { is: there ? 'given-to-it' : 'given-to-another', piece: row.piece, label: row.label }
    }
    if (this.heldBy(sender).some((one) => one.piece === row.piece)) {
      return { is: row.parent === null ? 'its-root' : 'held', piece: row.piece, label: row.label }
    }
    // 🔴 **F086 · …and one it holds that has ended** — the piece's row names its owner whatever
    // became of it, as the giver's own branch above reads it. ⛔ **The conversation itself, never one
    // it took the place of**, as {@link heldBy} reads what it holds: a piece never changes owner.
    if (row.owner === sender) {
      return { is: 'held-and-ended', piece: row.piece, label: row.label }
    }
    return { is: 'known', piece: row.piece, label: row.label }
  }

  /**
   * What a wait `asked` names, for the piece `row` that `caller` marks: an open piece other than
   * this one, an open question, a future time, or a scheduled job or background task in
   * the conversation holding the piece.
   */
  private whatAWaitIsOn(
    asked: WaitOnAsked,
    row: WorkRow,
    caller: string,
  ): { readonly ok: true; readonly on: WaitOn } | { readonly ok: false; readonly problem: string } {
    const no = (problem: string) => ({ ok: false as const, problem })
    // ⚑ A question its holder raised, or the caller: a giver may mark its piece waiting on a
    // question it asked for the holder.
    const itsRequest = (id: string): RoutedRequest | null => {
      for (const one of new Set([
        ...this.theIdsItStandsFor(caller),
        ...this.theIdsItStandsFor(row.owner),
      ])) {
        const found = this.deps.store.routedRequestsOf(one).find((each) => each.requestId === id)
        if (found !== undefined) return found
      }
      return null
    }
    if (asked.agent !== undefined) {
      const named = this.pieceNamed(asked.agent)
      if (named !== null) {
        if (named.piece === row.piece)
          return no('on.agent names this piece: a piece cannot wait on itself')
        const folded =
          named.parent === null
            ? null
            : this.deps.store.piecesOwnedBy(named.owner).find((one) => one.piece === named.piece)
        if (folded !== null && (folded === undefined || !TASK_IS_OPEN[folded.state])) {
          return no(
            `on.agent names ${named.label}, which has ended: say what the piece waits on now`,
          )
        }
        return { ok: true, on: { kind: 'agent', piece: named.piece, label: named.label } }
      }
      const request = itsRequest(asked.agent)
      if (request === null) {
        return no(
          `on.agent names no open piece and no question you asked: name a piece by its label, or ask with ask_question and name the question's id`,
        )
      }
      if (request.went.to === 'a-person') {
        return no(`on.agent names a question that waits on a person: name it as on.person`)
      }
      if (!REQUEST_IS_OPEN[request.state]) {
        return no(
          `on.agent names a question that is no longer open: say what the piece waits on now`,
        )
      }
      return { ok: true, on: { kind: 'agent', request: request.requestId } }
    }
    if (asked.person !== undefined) {
      const request = itsRequest(asked.person)
      if (request === null) {
        return no(
          'on.person names no question you asked: a question in your reply is not a request, so ask with ask_question(who_answers: a-person), or ask them to do something with request_action, first and name its id',
        )
      }
      if (request.went.to !== 'a-person') {
        return no(`on.person names a question that waits on an agent: name it as on.agent`)
      }
      if (!REQUEST_IS_OPEN[request.state]) {
        return no(
          `on.person names a question that is no longer open: say what the piece waits on now`,
        )
      }
      return { ok: true, on: { kind: 'person', request: request.requestId } }
    }
    if (asked.time !== undefined) {
      const at = Date.parse(asked.time)
      const now = this.now()
      if (!/^\d{4}-\d{2}-\d{2}T/.test(asked.time) || Number.isNaN(at)) {
        return no('on.time must be a date and time, such as 2026-10-15T09:00:00Z')
      }
      if (at <= now) return no('on.time is not ahead: name a time that is still to come')
      return { ok: true, on: { kind: 'time', at } }
    }
    const event = asked.event
    if (event === undefined) return no('on must name agent, person, time or event')
    const session = this.slots.get(row.owner)?.session ?? null
    const background = session?.background ?? NOTHING_IN_THE_BACKGROUND
    const scheduled = session?.scheduled ?? this.wakeUps.get(row.owner)?.level ?? NOTHING_SCHEDULED
    if (background.running.some((one) => one.id === event)) {
      return { ok: true, on: { kind: 'event', background: event } }
    }
    if (scheduled.jobs.some((one) => one.id === event)) {
      return { ok: true, on: { kind: 'event', job: event } }
    }
    return no(
      'on.event names no scheduled job or background task running in the conversation holding the piece: name one of its ids',
    )
  }

  /**
   * 🔴 **D-016 · name a piece, say where it stands, give it a new brief, close it, or keep files for
   * it** — `update_work` (plan ruling 7; R1, R2).
   *
   * A caller can edit a named task. An open child can also be closed, with a reason and evidence.
   * An ended piece accepts only a title edit.
   *
   * ⛔ **Every refusal is asked before anything is written**: a close asks take back's rails
   * ({@link whereItsHolderStands}), and the files are read and kept last of all — a kept file a
   * refusal left behind is harmless. ⚑ **Written into the OWNER's ledger**, whatever state that
   * conversation is in, in the order title, status line, files, new brief, close — so a status line
   * set with a close is written first, and a close writes `work_closed` BEFORE it takes back the
   * held messages that carry the piece: a held brief's `cancelled` ending, landing first, would fold
   * the piece `withdrawn`. 🔴 **D-047 · a new brief goes into the giver's own ledger too**, whole
   * ({@link noteWhatItGave}).
   *
   * ⚑ **Then the owner is told, once at most**: a new brief as a turn in the giver's words, naming
   * the piece's inputs — ⚑ **D-022 · R1 · a new brief riding a give that still waits queues
   * nothing**: the give goes out with it ({@link itsGiveStillWaits}); a close if its first brief
   * reached it, or files its giver added, as an app notice. The answer says what reached it
   * (D-022 · R3). A title, a status line and files the owner made are sent to nobody.
   * ⛔ **A root's lines are read by nothing that folds**
   * (R1): `rootLines` reads its newest two.
   *
   * ⚑ **D-022 · R4 — a piece is inferred only among those whose brief has reached the caller**: one
   * still held in its mailbox is one it cannot mean. ⛔ No turn-drive tiebreak, unlike `give_work`'s:
   * a status line landing on the wrong one of several known pieces is worse than a refusal that
   * names them.
   */
  async updateWork(
    input: {
      /**
       * A label or an id — `null`: the one piece the caller holds that has reached it, when exactly
       * one has (its root counts; D-022 · R4).
       */
      readonly piece: string | null
      readonly title: string | null
      readonly status: string | null
      /**
       * What the status line marks the piece as waiting on, as the caller named it ({@link
       * WaitOnAsked}) — `null`: no wait.
       */
      readonly on: WaitOnAsked | null
      /** A new brief, kept verbatim as said — `null`: none. */
      readonly brief: string | null
      readonly definitionOfDone?: string | null
      readonly close: boolean
      /** Files to keep, as spelled — relative to the caller's own folder. `[]`: none. */
      readonly resources: readonly string[]
    },
    by: Caller,
  ): Promise<UpdateWorkOutcome> {
    const invalid = (problems: readonly string[]): UpdateWorkOutcome => ({
      ok: false,
      rail: 'malformed-request',
      detail: { problems },
    })
    if (input.brief !== null) {
      const read = workBriefText.safeParse(input.brief)
      if (!read.success) return invalid(read.error.issues.map((issue) => issue.message))
    }
    if (input.definitionOfDone != null) {
      const read = doneConditionText.safeParse(input.definitionOfDone)
      if (!read.success) return invalid(read.error.issues.map((issue) => issue.message))
    }
    if (input.close && (input.brief !== null || input.definitionOfDone != null))
      return invalid([
        input.brief !== null
          ? 'close and brief contradict each other: a piece you close is given no new brief'
          : "close and definition_of_done can't go together: a closed piece takes no new done condition.",
      ])
    const caller = sessionSpeakingAs(by)
    const waiting =
      input.close && input.piece !== null && caller !== null
        ? this.untilTheCopiesCanBeEnded(this.theNamedChildPiece(input.piece))
        : null
    if (waiting !== null) await waiting
    const refused = (
      rail: Exclude<ToolRefusal, 'that-piece-has-ended' | TheCopiesRefusal>,
      detail: Readonly<Record<string, unknown>> = {},
    ): UpdateWorkOutcome => ({ ok: false, rail, detail })
    const notFound = refused('no-piece-by-that-name', {
      ...(input.piece === null ? {} : { piece: input.piece }),
    })
    if (caller === null) return notFound
    let row: WorkRow | null
    if (input.piece !== null) {
      if (this.startupRepairs.size > 0) await this.settlePieceBeforeUse(input.piece)
      row = this.pieceNamed(input.piece)
    } else {
      const held = this.heldBy(caller).filter((one) => one.received)
      if (held.length !== 1 || held[0] === undefined) {
        return refused('malformed-request', {
          problems: ['piece must name one task'],
          taskChoice: this.missingTaskChoice(held),
        })
      }
      row = this.deps.store.workById(held[0].piece)
    }
    if (row === null) return notFound
    const itsGiver = row.givenBy !== null && this.theIdsItStandsFor(caller).includes(row.givenBy)
    const itsOwner = row.owner === caller
    const root = row.parent === null
    const named = { piece: row.piece, label: row.label }
    const condition = input.definitionOfDone ?? null
    const revises = input.brief !== null || condition !== null
    const rebriefs = input.brief !== null
    const keeps = input.resources.length > 0
    const newStatus = input.status
    if (root && (rebriefs || input.close)) return refused('that-is-your-own-work', named)
    const aRootOrNothingButATitle =
      root || (newStatus === null && !revises && !input.close && !keeps)
    const folded = aRootOrNothingButATitle
      ? undefined
      : this.deps.store.piecesOwnedBy(row.owner).find((one) => one.piece === row.piece)
    if (folded !== undefined && !TASK_IS_OPEN[folded.state]) {
      return {
        ok: false,
        rail: 'that-piece-has-ended',
        detail: {
          ...this.howThePieceEnded(folded, caller, itsGiver || (itsOwner && row.givenBy === null)),
          yoursToRetitle: true,
        },
        readAt: this.now(),
      }
    }
    // ⚑ **What a wait is on is checked before anything is written**, and after an ended piece and
    // whose act it is: a wait names something that will end it, and that something is still open.
    let waitsOn: WaitOn | null = null
    if (input.on !== null) {
      const read = this.whatAWaitIsOn(input.on, row, caller)
      if (!read.ok) return refused('malformed-request', { problems: [read.problem] })
      waitsOn = read.on
    }
    // ⛔ **A new brief and a close are about the piece's life**, and its opening row is unreadable.
    if (!root && (revises || input.close) && folded === undefined) return notFound
    // 🔴 **D-022 · R1 — a new brief of a piece whose give still waits rides that give**: its send
    // reads the newest brief, so nothing of its own is queued. ⚑ Asked here, before anything is
    // written, and this call's writes follow in the same tick — no handover can begin between the
    // question and the row.
    const withItsGive = rebriefs && folded !== undefined && this.itsGiveStillWaits(folded)
    // ⛔ A piece queued at a service is changed in its ledger alone: the service is neither started
    // nor told, and its brief, its files and its close go with it when its turn comes.
    const queued = folded !== undefined && this.queuedAtAService(folded)
    // ⛔ **…and its owner takes the row now**: a launch in flight takes it only once it lands
    // ({@link writeIntoItsLedger}), after its start may already have handed the give over with the
    // brief before — close's and take back's word for a launch in flight; the identical call acts
    // once it lands.
    const owning = this.slots.get(row.owner)
    if (withItsGive && owning !== undefined && owning.session === null) {
      return onItsWayOut(owning) ? notFound : refused('that-conversation-has-not-started', named)
    }
    // ⚑ **A close asks what a take-back asks, in its order**, before anything is written — and, at
    // a service, reads the turn working on the piece, asked to stop once it is closed.
    let held: TheHeldMessagesCarrying | null = null
    let itsTurn: TheTurnOnAPiece | null = null
    if (input.close && folded !== undefined && queued) {
      const stands = this.whereTheQueuedPieceStands(folded)
      if (!stands.ok) return refused(stands.because, named)
      held = stands.held
    } else if (input.close && folded !== undefined) {
      const stands = this.whereItsHolderStands(folded, by)
      if (!stands.ok) {
        return stands.because === 'out-of-its-reach' ? notFound : refused(stands.because, named)
      }
      held = stands.held
      itsTurn = this.theTurnOnThePieceItIsOn(folded, stands.held.session)
    }
    // ⚑ The copies passed up of its questions, which end with a close: read before anything is
    // written.
    const copies =
      input.close && held !== null
        ? this.theCopiesToEnd(row.owner, row.piece)
        : ({ ok: true, copies: [] } as const)
    if (!copies.ok)
      return { ok: false, rail: copies.because, detail: { ...named, ...copies.detail } }
    // ⚑ **R2 · the files, read, hashed and kept — the last thing that can refuse.**
    const kept = this.keptFor(caller, input.resources)
    if (!kept.ok) return { ok: false, resourceRefusal: kept.refusal }
    const brief =
      input.brief === null
        ? null
        : keepSendOverflow(this.deps.resourcesRoot?.(), 'brief', input.brief)
    if (brief !== null && !brief.ok) return { ok: false, resourceRefusal: brief.refusal }
    const done =
      input.definitionOfDone == null
        ? null
        : keepSendOverflow(
            this.deps.resourcesRoot?.(),
            'definition_of_done',
            input.definitionOfDone,
          )
    if (done !== null && !done.ok) return { ok: false, resourceRefusal: done.refusal }
    const overflow = brief?.overflow ?? null
    const doneOverflow = done?.overflow ?? null
    const closeReason =
      input.close && newStatus !== null
        ? keepSendOverflow(this.deps.resourcesRoot?.(), 'close_reason', newStatus)
        : null
    if (closeReason !== null && !closeReason.ok) {
      return { ok: false, resourceRefusal: closeReason.refusal }
    }
    const closeOverflow = closeReason?.overflow ?? null
    const statusLine =
      closeReason === null
        ? newStatus
        : closeReason.inline.slice(0, headOf(closeReason.inline, REPLY_SUMMARY_LIMIT))
    // A long done condition keeps its first part on the row and its whole text as the kept file.
    const newCondition = done === null ? null : done.inline

    if (input.title !== null) {
      this.writeIntoItsLedger(row.owner, {
        type: 'work_retitled',
        piece: row.piece,
        title: input.title,
        by: caller,
      })
    }
    if (statusLine !== null) {
      this.writeIntoItsLedger(row.owner, {
        type: 'work_status_set',
        piece: row.piece,
        line: statusLine,
        by: caller,
        ...(waitsOn === null ? {} : { waiting: true, on: waitsOn }),
      })
    }
    // ⚑ **R2 · their rows, in one transaction, with no ledger row of their own** (D-016 · R3): an
    // input when its giver hands it over, and what was made when its owner keeps it. ⚑ **D-026 ·
    // every window is told**, on `runtime:states`, once they are down.
    const role: ResourceRole = itsGiver && !input.close ? 'input' : 'made'
    const at = this.now()
    const written =
      kept.files.length === 0 &&
      overflow === null &&
      doneOverflow === null &&
      closeOverflow === null
        ? { rows: [], overflowRow: null, doneOverflowRow: null, closeOverflowRow: null }
        : await this.keptForAPiece(named.piece, role, kept.files, caller, at, [
            overflow === null ? null : { overflow, role: 'input' },
            doneOverflow === null ? null : { overflow: doneOverflow, role: 'input' },
            closeOverflow === null ? null : { overflow: closeOverflow, role: 'made' },
          ])
    const rows = written.rows
    // The holder reads the brief's start with a pointer; the whole text is the kept file.
    const newBrief =
      brief === null ? null : textWithOverflowResource(brief.inline, written.overflowRow?.resource)
    if (revises) {
      this.writeIntoItsLedger(row.owner, {
        type: 'work_rebriefed',
        piece: row.piece,
        ...(newBrief === null ? {} : { brief: newBrief }),
        ...(newCondition === null ? {} : { definitionOfDone: newCondition }),
        by: caller,
        // ⚑ **D-022 · R1 — the held give it rides**, said once, as the row is written.
        ...(withItsGive && folded?.messageId != null ? { messageId: folded.messageId } : {}),
        ...(newBrief !== null &&
        folded !== undefined &&
        givenByAConversation(folded) &&
        !withItsGive &&
        !queued
          ? { held: true as const }
          : {}),
      })
    }
    let closed: { readonly tookBackTheMessage: boolean; readonly endedQuestions: number } | null =
      null
    if (held !== null && folded !== undefined) {
      // 🔴 **591 · the owner's questions about it end with it**, counted before the row that ends
      // them — take back's count exactly.
      const endedQuestions =
        openQuestionsByWork(
          this.deps.store.routedRequestsOf(row.owner),
          this.deps.store.questionsRaisedIn(row.owner),
        ).get(row.piece)?.length ?? 0
      this.endThePiece(
        row.owner,
        { type: 'work_closed', piece: row.piece, by: caller },
        'work-closed',
        copies.copies,
      )
      // ⛔ **After `work_closed`, never before** — see this method's docblock.
      const tookBackTheMessage = this.takeBackTheHeldMessages(folded, held)
      // 🔴 **703 · what its giver still holds about it is false now.**
      if (givenByAConversation(folded)) this.takeBackWhatALaterFactMadeFalse(folded, 'closed')
      closed = { tookBackTheMessage, endedQuestions }
    }
    if (input.on !== null) this.reconcileWork(new Set([row.owner]))
    this.theWorldMoved('work')
    const live = this.slots.get(row.owner)?.session ?? null
    if (live !== null) this.publishStateIfChanged(live)

    // ⚑ **The piece as it now stands**, for the words that tell its owner.
    const title = input.title ?? folded?.title ?? row.title
    let told: Told<NewBriefDelivery> | null = null
    // ⚑ Only its giver gives a new brief, so `folded` was given by a conversation: the guard narrows.
    if (newBrief !== null && folded !== undefined && givenByAConversation(folded)) {
      const rebriefed = {
        ...folded,
        title: input.title ?? folded.title,
        ...(newCondition === null ? {} : { definitionOfDone: newCondition }),
      }
      // 🔴 **D-047 · its giver keeps the brief it gave, whole, in its own ledger** — before the
      // words go, so the row is down before this call answers.
      if (itsGiver)
        this.noteWhatItGave(caller, {
          piece: folded.piece,
          label: folded.label,
          as: 'rebriefed',
          to: folded.owner,
          title: rebriefed.title,
          brief: newBrief,
        })
      told = queued
        ? { delivery: 'with-its-give' }
        : await this.tellItsOwnerItsNewBrief(rebriefed, newBrief, by, withItsGive)
    } else if (closed !== null && folded !== undefined) {
      const endedPiece = { ...folded, title: input.title ?? folded.title }
      const reason =
        closeReason === null
          ? undefined
          : textWithOverflowResource(closeReason.inline, written.closeOverflowRow?.resource)
      told =
        queued || folded.briefHandedOver !== true
          ? { delivery: 'not-delivered', whyNotTold: QUEUED_NEVER_TOLD }
          : await this.tellItsOwnerItWasClosed(endedPiece, caller, whoDidIt(by), reason)
      void this.tellItsGiverThePieceEnded(
        endedPiece,
        'closed',
        sessionSpeakingAs(by),
        whoDidIt(by),
        reason,
      )
    } else if (role === 'input' && rows.length > 0) {
      told = queued
        ? { delivery: 'not-delivered', whyNotTold: QUEUED_NEVER_TOLD }
        : await this.tellItsOwnerOfItsInputs(
            { piece: row.piece, label: row.label, title, owner: row.owner },
            caller,
            rows,
          )
    }
    return {
      ok: true,
      piece: row.piece,
      label: row.label,
      owner: row.owner,
      title: input.title,
      status: statusLine,
      rebriefed: input.brief !== null,
      definitionOfDone: newCondition,
      kept: rows.map((one) => ({ resource: one.resource, name: one.name, role })),
      ...overflowsKept([
        [overflow, written.overflowRow],
        [doneOverflow, written.doneOverflowRow],
        [closeOverflow, written.closeOverflowRow],
      ]),
      closed,
      // ⚑ At a service, its close notice asks the turn working on it to stop, as a take-back's does.
      askedItsTurnToStop:
        closed !== null &&
        itsTurn !== null &&
        folded !== undefined &&
        this.itsNoticeAsksItsTurnToStop(folded, 'a-piece-closed', by, itsTurn),
      atAService: closed !== null && this.itIsAService(row.owner),
      ...(told ?? { delivery: null }),
    }
  }

  retitleForAPerson(spelled: string, title: string, by?: Caller): WorkRetitled {
    const refused = (rail: RetitleRail): WorkRetitled => ({
      ok: false,
      rail,
      reason: RETITLE_SAID[rail],
    })
    const trimmed = title.trim()
    if (trimmed === '') return refused('a-title-is-one-line')
    const row = this.pieceNamed(spelled)
    if (row === null) return refused('no-piece-by-that-name')
    this.writeIntoItsLedger(
      row.owner,
      {
        type: 'work_retitled',
        piece: row.piece,
        title: trimmed,
        by: by === undefined ? null : sessionSpeakingAs(by),
        ...(by !== undefined && sessionSpeakingAs(by) === null && !aPersonTypedIt(by)
          ? { actor: whoDidIt(by) }
          : {}),
      },
      () => this.theWorldMoved('work'),
    )
    return { ok: true, piece: row.piece, label: row.label, title: trimmed }
  }

  private readonly deliveryAndWindow = this.makeDeliveryAndWindow()

  private makeDeliveryAndWindow(): DeliveryAndWindow {
    return new DeliveryAndWindow({
      aPersonsWindowMayTakeIt: (...args) => this.aPersonsWindowMayTakeIt(...args),
      aRefusalAPersonReads: (...args) => this.aRefusalAPersonReads(...args),
      acceptedWithoutReceipt: () => this.acceptedWithoutReceipt,
      appendIntoItsLedger: (...args) => this.appendIntoItsLedger(...args),
      arrivals: () => this.arrivals,
      askAgainOnceItArrived: () => this.askAgainOnceItArrived,
      assertMayMessage: (...args) => this.assertMayMessage(...args),
      attachHeldSession: (...args) => this.attachHeldSession(...args),
      cleanUpAFailedStart: (...args) => this.cleanUpAFailedStart(...args),
      closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
      deps: () => this.deps,
      flushQueued: (...args) => this.flushQueued(...args),
      heldAtAStop: () => this.heldAtAStop,
      itsCallerMessagesAService: (...args) => this.itsCallerMessagesAService(...args),
      launches: () => this.launches,
      messageDestination: (...args) => this.messageDestination(...args),
      now: (...args) => this.now(...args),
      outboundQuestionWords: (...args) => this.outboundQuestionWords(...args),
      profiles: (...args) => this.profiles(...args),
      publishOurs: (...args) => this.publishOurs(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      rebuiltFromItsRow: (...args) => this.rebuiltFromItsRow(...args),
      refusalTranslated: (...args) => this.refusalTranslated(...args),
      refusalsTranslated: (...args) => this.refusalsTranslated(...args),
      replacedBy: () => this.replacedBy,
      reserve: (...args) => this.reserve(...args),
      resumeSession: (...args) => this.resumeSession(...args),
      runsNow: (...args) => this.runsNow(...args),
      settleBeforeUse: (...args) => this.settleBeforeUse(...args),
      settleTeardown: (...args) => this.settleTeardown(...args),
      settledWithin,
      slots: () => this.slots,
      startSessionInProfile: (...args) => this.startSessionInProfile(...args),
      startable: (...args) => this.startable(...args),
      startingForADelivery: () => this.startingForADelivery,
      startingForADeliveryWithNoWindow: () => this.startingForADeliveryWithNoWindow,
      startsInFlight: () => this.startsInFlight,
      startupRepairs: () => this.startupRepairs,
      stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
      tellGiverOfItsUnstartedBrief: (...args) => this.tellGiverOfItsUnstartedBrief(...args),
      tellWhoeverGaveTheWork: (...args) => this.tellWhoeverGaveTheWork(...args),
      theServiceOf: (...args) => this.theServiceOf(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
      wakingForItsJobs: () => this.wakingForItsJobs,
      withinMessagingReach: (...args) => this.withinMessagingReach(...args),
    })
  }

  private deliverWhenItRuns<T>(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    /**
     * ⚑ What the caller said these words are — `null`: a brief or a new brief, which names its
     * piece.
     */
    _says: AgentMessageKind | null,
    /** ⚑ **D-017 · R10** — handed the conversation it goes to: the one that took its place, if any. */
    deliver: (to: string) => Promise<T>,
    messageAct?: string,
  ): Promise<T> {
    return this.deliveryAndWindow.deliverWhenItRuns(
      sessionId,
      text,
      by,
      attachments,
      _says,
      deliver,
      messageAct,
    )
  }

  private inLineWithItsRails<T>(
    address: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    messageAct: string | undefined,
    atItsTurn: (to: string, runs: boolean) => Promise<T>,
  ): Promise<T> {
    return this.deliveryAndWindow.inLineWithItsRails(
      address,
      text,
      by,
      attachments,
      messageAct,
      atItsTurn,
    )
  }

  private theOneInItsPlace(sessionId: string): string {
    return this.deliveryAndWindow.theOneInItsPlace(sessionId)
  }

  tookItsPlace(sessionId: string): string | null {
    return this.deliveryAndWindow.tookItsPlace(sessionId)
  }

  private theIdsItStandsFor(sessionId: string): readonly string[] {
    return this.deliveryAndWindow.theIdsItStandsFor(sessionId)
  }

  private commandedNow(target: {
    readonly ownerId: string | null
    readonly commandedBy: string | null
  }): { readonly ownerId: string | null; readonly commandedBy: string | null } {
    return this.deliveryAndWindow.commandedNow(target)
  }

  private theParentInItsPlace(sessionId: string): string | null {
    return this.deliveryAndWindow.theParentInItsPlace(sessionId)
  }

  private afterWhatArrivedFirst<T>(sessionId: string, deliver: () => Promise<T>): Promise<T> {
    return this.deliveryAndWindow.afterWhatArrivedFirst(sessionId, deliver)
  }

  private refuseBeforeAStart(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    messageAct?: string,
  ): Promise<void> {
    return this.deliveryAndWindow.refuseBeforeAStart(sessionId, text, by, attachments, messageAct)
  }

  private ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string> {
    return this.deliveryAndWindow.ensureRunning(sessionId, window)
  }

  private startForADelivery(sessionId: string, window: RuntimeEventSink | null): Promise<string> {
    return this.deliveryAndWindow.startForADelivery(sessionId, window)
  }

  private startTheRecordedConversation(
    conversation: string,
    window: RuntimeEventSink | null,
    reopen?: { launchKey: string | null },
  ): Promise<CreatedSession> {
    return this.deliveryAndWindow.startTheRecordedConversation(conversation, window, reopen)
  }

  /** A recorded conversation with no thread to resume, started as a first message starts it. */
  private async startItAfresh(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey: string | null,
    page: 'handed-on' | 'not-read',
  ): Promise<ResumedSession> {
    const started = await this.startTheRecordedConversation(sessionId, sink, { launchKey })
    const attached =
      page === 'handed-on' && sink !== null
        ? this.attachHeldSession(sessionId, sink, 'attach')
        : null
    return (
      attached ?? {
        ...started,
        handover: 'attached',
        history:
          page === 'not-read'
            ? noPageBefore(this.deps.store.nextOrdinal(sessionId))
            : this.historyWindow(sessionId, {}),
      }
    )
  }

  private canFirstStartAsANormalConversation(row: RecordedSession): boolean {
    return this.deliveryAndWindow.canFirstStartAsANormalConversation(row)
  }

  private aPersonsWindowTakesIt(
    sessionId: string,
    window: RuntimeEventSink | null,
  ): ResumedSession | null {
    return this.deliveryAndWindow.aPersonsWindowTakesIt(sessionId, window)
  }

  private readonly queuedDeliveries = new QueuedDeliveries(() => this.deps, {
    slots: () => this.slots,
    deliveryWaitMs: () => this.deliveryWaitMs,
    profileOf: () => this.profileOf,
    homeCopies: () => this.homeCopies,
    requireToMessage: (sessionId, by, messageAct) =>
      this.requireToMessage(sessionId, by, messageAct),
    sessionFor: (sessionId, gate) => this.sessionFor(sessionId, gate),
    assertCanTakeTurn: (session, verb, content) => this.assertCanTakeTurn(session, verb, content),
    originOf: (by) => this.originOf(by),
    itStoppedUnder: (session) => this.itStoppedUnder(session),
    aReopenCarriesIt: (error, by, session) => this.aReopenCarriesIt(error, by, session),
    somethingIsOnItsWayTo: (session) => this.somethingIsOnItsWayTo(session),
    theWorkOnItsWayTo: (session, giveUpAt) => this.theWorkOnItsWayTo(session, giveUpAt),
    howItsQuestionEnded: (asker, requestId) => this.howItsQuestionEnded(asker, requestId),
    itTakesAMessageStraightIn: (session, mode) => this.itTakesAMessageStraightIn(session, mode),
    itWaitsForItsLimit: (session, aPersonsOwn) => this.itWaitsForItsLimit(session, aPersonsOwn),
    theReceiverOf: (to, facts) => this.theReceiverOf(to, facts),
    workSetsOffTo: (session) => this.workSetsOffTo(session),
    sendAs: (sessionId, text, by, attachments, how) =>
      this.sendAs(sessionId, text, by, attachments, how),
    noteTheSending: (origin, target, kind, about, messageId, toProfile, words, receiver) =>
      this.noteTheSending(origin, target, kind, about, messageId, toProfile, words, receiver),
    assertAcceptsMessages: (session, verb) => this.assertAcceptsMessages(session, verb),
    thePieceTheseWordsDrive: (recipient, facts) => this.thePieceTheseWordsDrive(recipient, facts),
    forgetTheMoveHandoff: (session, by) => this.forgetTheMoveHandoff(session, by),
    closeMoveOffersForReply: (session, by) => this.closeMoveOffersForReply(session, by),
    publishOurs: (session, event) => this.publishOurs(session, event),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    copyHomeWhenIdle: (provider, profileId) => this.copyHomeWhenIdle(provider, profileId),
    reopenForWhatWaits: (session) => this.reopenForWhatWaits(session),
    flushQueued: (session) => this.flushQueued(session),
    takeLedgerOrdinal: (session) => this.takeLedgerOrdinal(session),
    writeRecord: (sessionId, table, write) => this.writeRecord(sessionId, table, write),
    keepAgain: (files) => this.keptFiles.keepAgain(files),
    showTheWindowsLookingAt: (sessionId, message) =>
      this.showTheWindowsLookingAt(sessionId, message),
    emitOurs: (session, message) => this.emitOurs(session, message),
    rememberLedgerOrdinal: (session, ordinal) => this.rememberLedgerOrdinal(session, ordinal),
    restoreArchiveForNewWork: (owner) => this.restoreArchiveForNewWork(owner),
    theWorldMoved: (what) => this.theWorldMoved(what),
    writeIntoItsLedger: (sessionId, row) => this.writeIntoItsLedger(sessionId, row),
    now: () => this.now(),
  })

  private aPersonsWindowMayTakeIt(sessionId: string, window: RuntimeEventSink): boolean {
    return this.queuedDeliveries.aPersonsWindowMayTakeIt(sessionId, window)
  }

  private queueAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: TurnFacts,
    /**
     * ⚑ What the caller said these words are — `null`: a brief or a new brief, which names its
     * piece.
     */
    says: AgentMessageKind | null,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
    /**
     * ⚑ **D-017 · R1 — a delivery that went straight in, and the conversation stops under it before
     * the words are sent or held**: the caller's own start path, handed this conversation — the
     * same one it takes when the conversation does not take a delivery now. *Still closing* is never
     * the answer. ⛔ Absent inside that path, which a second entry would wait on for ever.
     */
    onAStop?: (to: string) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome> {
    return this.queuedDeliveries.queueAs(
      sessionId,
      text,
      by,
      attachments,
      kind,
      facts,
      says,
      mode,
      onAStop,
    )
  }

  private recordTheGive(
    target: HostedSession | string,
    piece: ThePieceWrittenDown,
    messageId: string | null,
    /** The model and effort a give to a service asked for, kept for its turn. */
    pairAsked?: ModelAndEffort | null,
    opening?: {
      readonly conversation?: NewSessionRecord
      readonly queued: QueuedMessageEvent
      readonly mailboxEntry?: QueuedMessage
    },
  ): void {
    return this.queuedDeliveries.recordTheGive(target, piece, messageId, pairAsked, opening)
  }

  private noteWhatItGave(
    giver: string,
    sent: Omit<WorkSentEvent, 'type' | 'givenFolder'> & {
      readonly givenFolder?: GivenFolder | null
    },
  ): void {
    return this.queuedDeliveries.noteWhatItGave(giver, sent)
  }

  private readonly sendNotices = this.makeSendNotices()

  private makeSendNotices(): SendNotices {
    const readHost = (): RuntimeHost => this
    return new SendNotices({
      get slots() {
        return readHost().slots
      },
      writeIntoItsLedger: (...args) => this.writeIntoItsLedger(...args),
      headOf,
      get deps() {
        return readHost().deps
      },
      sessionFor: (...args) => this.sessionFor(...args),
      get heldAtAStop() {
        return readHost().heldAtAStop
      },
      whatWaitsForItsStart: (...args) => this.whatWaitsForItsStart(...args),
      takeQueuedBack: (...args) => this.takeQueuedBack(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
      nameByItsWork: (...args) => this.nameByItsWork(...args),
      holdANoticeForItsNextInput: (...args) => this.holdANoticeForItsNextInput(...args),
    })
  }

  private noteTheSending(
    origin: TurnOrigin | null,
    target: Pick<HostedSession, 'id'>,
    kind: AgentMessageKind,
    about: { readonly piece: string; readonly label: string } | null,
    messageId: string | null,
    toProfile: string | null,
    words: string,
    receiver: {
      readonly messageAct?: string
      readonly addressedAs?: string
      readonly toLabel?: string
    },
  ): ((delivery: 'sent' | 'queued') => void) | undefined {
    return this.sendNotices.noteTheSending(
      origin,
      target,
      kind,
      about,
      messageId,
      toProfile,
      words,
      receiver,
    )
  }

  private readonly profileOf = (conversation: string): string | null =>
    this.sendNotices.profileOf(conversation)

  private originOf(by: Caller): TurnOrigin | null {
    return this.sendNotices.originOf(by)
  }

  cancelQueuedMessage(sessionId: string, messageId: string, by: Caller): Promise<void> {
    return this.sendNotices.cancelQueuedMessage(sessionId, messageId, by)
  }

  /**
   * Take a held message back and stop the turn, as one press: a person's held "stop" means stop,
   * and its words must never go.
   *
   * The message leaves the mailbox before the stop is asked. If cancellation refuses, nothing
   * is stopped.
   */
  async takeBackAndStop(sessionId: string, messageId: string, by: Caller): Promise<void> {
    await this.cancelQueuedMessage(sessionId, messageId, by)
    // The same breadcrumb a Stop writes, before the ask, so it lands on the turn it stops.
    this.noteUserCommand(sessionId, 'interrupted', by)
    const session = this.sessionFor(sessionId, () => {})
    await this.interruptLiveSession(session, by, 'Message cancelled. ')
  }

  private readonly turnGate = new TurnGate({
    commandListWaitMs: () => this.commandListWaitMs,
    now: () => this.now(),
    queueANewerHomeCopy: (provider, profileId, stillWanted) =>
      this.queueANewerHomeCopy(provider, profileId, stillWanted),
    providersMoved: (message) => this.providersMoved(message),
    noteASignInChange: (provider, lifeSince, profileId) =>
      this.noteASignInChange(provider, lifeSince, profileId),
    whatWaitedForTheSignInBeforeGoes: (provider) => this.whatWaitedForTheSignInBeforeGoes(provider),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
  })

  private assertAcceptsMessages(session: HostedSession, verb: 'send' | 'queue'): void {
    return this.turnGate.assertAcceptsMessages(session, verb)
  }

  private assertCanTakeTurn(
    session: HostedSession,
    verb: 'send' | 'queue',
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided> {
    return this.turnGate.assertCanTakeTurn(session, verb, content)
  }

  private whatTheseWordsAre(
    session: HostedSession,
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided> {
    return this.turnGate.whatTheseWordsAre(session, content)
  }

  private assertSignInCurrent(session: HostedSession, verb: 'send' | 'queue'): Promise<void> {
    return this.turnGate.assertSignInCurrent(session, verb)
  }

  /**
   * # ⛔ The invariant: **a queued message has exactly one ending, and only whoever still HOLDS it
   * may publish one** (234 §1, from `231`).
   *
   * `UnqueuedMessageEvent` states the property in its own first line — *"always emitted, exactly
   * once, for every `message_queued`"* — and three writers can end a queued message: the user
   * ({@link cancelQueuedMessage}), the flush ({@link runFlush}), and teardown
   * ({@link handOnWhatItHeld}). ⚠️ **More take one back through {@link takeQueuedBack}** —
   * `withdraw_task` (429), which refuses while a flush is in flight (`that-work-is-being-sent`),
   * and, since `690`, this app retracting its own notices (R32): ⚠️ **`703`'s later facts** — the
   * giver's question or new brief, a closing, an answer — **take everything but what a flush is
   * handing over** ({@link theNoticesItWillStillRead}), and {@link holdsQueued} asks by identity, so
   * a message being handed over keeps its one ending — ⚑ and one taken back before its flush's
   * handover is left out of that turn (D-027).
   * ⚠️ **Two of them can be inside the same message at once**, because {@link runFlush} suspends
   * three times — the path re-check, the turn gate, and the handover — and the mailbox is a list
   * anybody may move entries out of while it is suspended.
   *
   * ⛔ **Unguarded, the outcome was a transcript holding BOTH `abandoned` and `sent` for one
   * message**, plus a `user_turn` — so `045` opened a turn row for a message the ledger had already
   * accounted for, in the conversation that was at that moment being torn down.
   *
   * ## ⚑ Why this is not `cancelQueuedMessage`'s guard a second time
   *
   * That method REFUSES while a flush is in flight, and it can: a person is standing there to be
   * told *"too late to cancel"*. ⛔ **Finalization cannot refuse** — the session is ending whether or
   * not the flush is mid-handover — so the ending has to be DECIDED rather than deferred.
   *
   * ⚑ **The decision is ownership, and it needs no waiting.** Whoever takes the message out first
   * has taken the ending; everyone else discovers it and publishes nothing. That is safe because the
   * flush's post-handover block is synchronous from `await handle.send` through the last publish, so
   * the two cannot interleave inside it: either teardown got there first and the flush finds the
   * message gone, or the flush got there first and teardown finds nothing to abandon.
   *
   * ⚠️ **What it costs, stated plainly.** An ending that lands inside the handover records
   * `abandoned` for a message that may have reached the provider. That is the honest word —
   * `abandoned` means *"the conversation ended underneath it"*, and it did: on the Close door the
   * provider has ALREADY been stopped by the time this runs (`tearDown` awaits `stopProvider` and
   * the drain before it finalizes), and on the stream-ended door it is stopped moments later. Either
   * way no answer can come back. ⚑ {@link handOnWhatItHeld} says so in `detail`, and it says it only
   * for the window {@link HostedSession.handingOver} names, rather than letting the bare reason
   * imply we know it never left.
   *
   * ⛔ **The alternative was to WAIT for the handover**, which buys a truer word in the common case
   * at the price of a third `closeDrainTimeoutMs` on every teardown and a wedged `send` able to hold
   * the whole quit open.
   */
  private holdsQueued(session: HostedSession, queued: QueuedMessage): boolean {
    // ⛔ **Identity, not the id** (394). The mailbox holds several now, and `includes` on the object
    // asks the same question the `===` asked: *is THIS record still the one the mailbox is holding*.
    // ⚠️ Comparing ids instead would answer yes for a message that had been taken out and — on the
    // one path where that matters — a re-queued one with the same id could never exist, which is
    // exactly the kind of *cannot happen today* this guard was written not to rest on.
    return session.mailbox.includes(queued)
  }

  /**
   * ⚑ **Take one message out of the mailbox, whoever got here first** (394).
   *
   * ⛔ **The ownership claim {@link holdsQueued} reads**, extracted because three callers make it and
   * a fourth spelling of `splice` is a fourth place the index can be wrong. It answers whether THIS
   * call was the one that took it, which is what makes an ending decidable without waiting.
   */
  private takeQueued(session: HostedSession, queued: QueuedMessage): boolean {
    const index = session.mailbox.indexOf(queued)
    if (index === -1) return false
    session.mailbox.splice(index, 1)
    return true
  }

  /**
   * 🔴 **657 · a work message is on its way to this conversation** — registered by
   * `queueMessage`'s idle branch for the length of its handover. See {@link deliveriesInFlight}.
   * ⚑ `arrived` is idempotent, so the branch can settle it early (a lost race) and again in its
   * `finally` without a second waiter ever being released twice.
   */
  private workSetsOffTo(session: HostedSession): { arrived: () => void } {
    let release = (): void => {}
    const onItsWay = new Promise<void>((resolve) => {
      release = resolve
    })
    const inFlight = this.deliveriesInFlight.get(session) ?? new Set<Promise<void>>()
    inFlight.add(onItsWay)
    this.deliveriesInFlight.set(session, inFlight)
    let arrived = false
    return {
      arrived: () => {
        if (arrived) return
        arrived = true
        inFlight.delete(onItsWay)
        release()
        // ⚑ **D-018 · a handover that started no turn leaves it idle** — counted again.
        this.stateMayHaveMoved(session.id)
      },
    }
  }

  /** ⚑ **657 · is anything on its way here right now** — a work handover, or a flush. Synchronous. */
  private somethingIsOnItsWayTo(session: HostedSession): boolean {
    return (this.deliveriesInFlight.get(session)?.size ?? 0) > 0 || session.flushing !== null
  }

  /**
   * Arming and expiry both use the live session. Ledger-held questions and work can outlive a stop.
   * Provider-held cards, in-flight deliveries and plans still need the running session.
   */
  private idleEnoughToStop(conversation: string): boolean {
    if (this.startsInFlight.has(conversation) || this.arrivals.has(conversation)) return false
    const slot = this.slots.get(conversation)
    if (slot === undefined || slot.session === null || onItsWayOut(slot)) return false
    const session = slot.session
    const planning = session.handle.settings.planMode
    return (
      !somethingRunning(session.background) &&
      !scheduleHeld(session.scheduled) &&
      session.handle.status() === 'idle' &&
      !somethingRunnableIsHeld(session) &&
      !this.somethingIsOnItsWayTo(session) &&
      session.holdingQueue === 0 &&
      !planning.effective &&
      !planning.requested
    )
  }

  /**
   * ⚑ **657 · wait for what is on its way here, until `giveUpAt` at the latest** (standing rule 13).
   * ⛔ The caller loops and re-asks {@link somethingIsOnItsWayTo} synchronously, so a handover that
   * sets off while this one is awaited is waited for too; this only waits.
   */
  private async theWorkOnItsWayTo(session: HostedSession, giveUpAt: number): Promise<void> {
    const onItsWay: Promise<unknown>[] = [...(this.deliveriesInFlight.get(session) ?? [])]
    if (session.flushing !== null) onItsWay.push(session.flushing)
    const left = giveUpAt - Date.now()
    if (onItsWay.length === 0 || left <= 0) return
    await withDeadline(Promise.allSettled(onItsWay), left, 'work on its way').catch(() => {
      console.warn(
        `runtime session ${session.id} waited ${this.deliveryWaitMs}ms for work on its way and decided anyway`,
      )
    })
  }

  /**
   * ⚑ **Would a message sent now go straight in, rather than be held?** — `queueAs`'s `idle`, read
   * ONCE there (415), and asked by the wake since `698`.
   *
   * ⛔ **Never on a second attempt** (`657`), which is what stops a lost race recurring, nor for
   * words that join what waits (D-027, {@link itJoinsWhatWaits}); and ⚠️ **never while a person's
   * interrupt-and-send holds the queue** (`670`): an arriving message waits behind the replacement
   * like the queue does.
   */
  private itTakesAMessageStraightIn(
    session: HostedSession,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
  ): boolean {
    this.compactBeforeTheNextInput(session)
    return (
      mode === 'as-it-finds-it' &&
      session.handle.status() === 'idle' &&
      !session.holdingQueue &&
      session.explicitCompaction === undefined &&
      session.compactionWhenIdle === undefined &&
      session.mailbox.every(isRunnableHeldMessage)
    )
  }

  /**
   * Send the queued message now that the turn it was waiting for has ended (077).
   *
   * ⚠️ **TWO doors keep a queued message away from an open card (acceptance 6), and it is worth
   * being exact about which one does the work.** The first is the call site: the pump calls this on
   * a `status: idle` event, and none is emitted while a card is open, so on that path the flush is
   * never even attempted. The second is the check below, which asks the handle what the session is
   * doing NOW instead of trusting the event that woke us. ⚠️ **Three call sites do not wait for an
   * event**: {@link sendInterrupting}'s `finally`; since `657`, every hold `queueAs` makes, which
   * flushes at once in case the conversation is already free; and since `670`, this method's own
   * repeat after a flush that ended what it took without a turn. On those, the second door alone
   * keeps a held message away from an open card.
   *
   * ⛔ **The first door's claim was FALSE until 122, and two reviewers measured it.** A turn could
   * terminalize while a card was still open — the provider's `result` arrives on its own schedule,
   * and a background workflow makes that ordinary — and the old lease, latched at a count it never
   * brought to zero, let `completeTurn` publish `idle` straight over the open card. Both doors then
   * opened in the same instant, because the second reads the same derivation as the first. The
   * machine now keeps the session on `waiting_permission` until the card is answered, so the
   * sentence above is true rather than merely intended. See `SessionMachine.takeTurn`.
   *
   * The second is defence in depth and it stays, because the two can disagree — the handle's status
   * is live, the event stream lags it. Mutation-testing found that the first door alone satisfied
   * every assertion, which is precisely how a guard like this gets deleted by a later refactor as
   * "unreachable"; there is a test now that pins it by making the two disagree.
   */
  private flushQueued(session: HostedSession): void {
    if (
      this.pendingAskRecording.has(session) &&
      (session.flushing !== null || !this.retryAskRecording(session, false))
    )
      return
    if (somethingRunnableIsHeld(session)) this.compactBeforeTheNextInput(session)
    if (session.explicitCompaction !== undefined || session.compactionWhenIdle !== undefined) return
    const copy = this.homeCopies.get(session.provider)?.get(session.profileId)
    if (copy?.state === 'pending' && (copy.newerOnly !== true || copy.stillWanted !== undefined)) {
      void this.copyHomeWhenIdle(session.provider, session.profileId)
      if (this.homeCopyJobs.has(profileSignInKey(session.provider, session.profileId))) return
    }
    // A reopen for the tools a person approved goes before anything held: what is held goes in as
    // the conversation starts again.
    if (
      (session.itsToolsMoved !== undefined || session.reopeningForItsTools === true) &&
      this.reopenWhenItsToolsMoved(session)
    ) {
      return
    }
    // ⚑ **One turn per turn boundary, still** (394). 🔴 **D-027 · and it carries everything held**,
    // oldest first, up to a person's command, which goes alone ({@link theTurnItTakes}): ONE prompt
    // with each message under its own heading and sender line, which `045`'s one-prompt-per-turn row
    // records with the words joined. ⚑ What is left waits for the `idle` that ends this turn.
    if (session.mailbox.length === 0 || session.flushing) return
    // 🔴 **A continuation of a cut turn goes in the life its account was confirmed on, and no
    // other** ({@link continueOnItsLife}): one handed on to a later life is ended unsent.
    this.dropObsoleteReconciliationNotices(session)
    this.letGoOfAContinuationNotForThisLife(session)
    if (!somethingRunnableIsHeld(session)) return
    // 🔴 **The first words of a life started to continue a cut turn wait for its account check**, so
    // the continuation goes with them as one turn ({@link cutHoldsTheFirstBatch}). ⛔ A person's own
    // words never wait for it: they go, and the continuation does not follow them.
    if (this.cutHoldsTheFirstBatch.has(session.id) && !session.mailbox.some(aPersonsOwn)) return
    // 🔴 **F074 — at its provider's usage limit, what is held waits for the reset** — and a
    // person's own words go, ahead of it ({@link itWaitsForItsLimit}, {@link theTurnItTakes}).
    // ⚑ **W4.172 · asked before whether it is free**, so the reset and its looks are armed while
    // what waits is held behind a turn or a card too: the receipt promises them.
    const atItsLimit = this.itWaitsForItsLimit(session, false)
    // The host is deliberately putting a turn on this session right now, so the queue waits its
    // place in the order the user asked for. See {@link sendInterrupting}.
    if (session.holdingQueue) return
    if (session.handle.status() !== 'idle') return
    // ⛔ A caller's words held for a service whose queue can't be read wait, and what is held with
    // them, but a person's own words, which go: whether those words still reach it can't be told.
    const itsQueueIsUnread = this.aCallersWordsWaitForItsQueue(session)
    if (atItsLimit && !session.mailbox.some(aPersonsOwn)) {
      // ⚑ **W4.172 · a sign-in that moved on is reopened all the same**, when nothing is in its
      // way ({@link reopenForWhatWaits}): what is held then waits for the limit on the current one,
      // as the receipt says ({@link whyItWaitsForItsSignIn}).
      this.reopenForWhatWaits(session)
      return
    }
    // 🔴 **670 · and a flush that ended what it took WITHOUT starting a turn flushes again** (`657`
    // F-d, `394`'s multi-entry hazard). ⛔ A vanished attachment removes what it took and starts
    // nothing, so no `idle` follows it — and a message held behind it, on a conversation that is
    // free, waited for a turn boundary that was never coming. ⚑ **Bounded by
    // the mailbox**: each repeat follows a flush whose messages all LEFT it, and it stops at the
    // first that starts a turn, stays waiting, or finds nothing.
    //
    // ⚠️ **`then` with both arms rather than `finally`**, so `flushing` is cleared in the same job it
    // always was; ⛔ the rejection is re-thrown, which is what `finally` did with it.
    //
    // ⚑ **D-018 · a flush that settles marks**: one that started no turn leaves the conversation
    // idle with no status row behind it, so its idle minutes are counted again
    // ({@link idleEnoughToStop}).
    session.flushing = this.runFlush(session, atItsLimit || itsQueueIsUnread).then(
      (endedWhatItTookWithoutATurn) => {
        session.flushing = null
        this.stateMayHaveMoved(session.id)
        if (endedWhatItTookWithoutATurn) this.flushQueued(session)
        // ⚑ **What a sign-in that moved on left held goes at its reopen** — now, if nothing is in
        // its way ({@link reopenForWhatWaits}, which asks).
        else this.reopenForWhatWaits(session)
      },
      (error: unknown) => {
        session.flushing = null
        this.stateMayHaveMoved(session.id)
        throw error
      },
    )
  }

  /**
   * 🔴 **708 · a held person's command that met its flush with files on it — ENDED, with the
   * sentence** — see {@link ACommandTakesNoAttachments}. ⚑ The vanished-path ending's shape: one
   * `abandoned`, the words and paths on the row so it can offer them back, and the authorship whole.
   * ⚠️ **A person's message carries no task**, so there is no task band to move. ⛔ The caller has
   * already asked {@link holdsQueued}.
   */
  private endAHeldCommandThatCarriesFiles(
    session: HostedSession,
    queued: QueuedMessage,
    said: string,
  ): void {
    this.takeQueued(session, queued)
    this.publishOurs(session, {
      type: 'message_unqueued',
      messageId: queued.id,
      reason: 'abandoned',
      text: queued.text,
      detail: said,
      ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
      ...queued.authorship,
    })
    this.publishStateIfChanged(session)
  }

  /**
   * 🔴 **D-027 · a person's command goes ALONE, as typed** (`R42`; `R59`: a person's `/compact` on
   * an adapter that compacts on request is that request) — so no turn of several carries one.
   *
   * ⚑ **Asked of the words' SHAPE, synchronously**: whatever MIGHT be a person's command on this
   * provider ({@link mightBeAPersonsCommand}) goes alone, and {@link handToProvider} decides there,
   * from the list this life holds, whether it is one. ⚠️ So a person's words that only look like a
   * command go in a turn of their own, as every held message went before D-027, and a list that
   * arrives between the cut and the handover cannot make a message already inside a turn of several
   * into a command.
   */
  private goesAlone(session: HostedSession, text: string, from: TurnOrigin | null): boolean {
    return (
      mightBeAPersonsCommand(text, from, PROVIDER_COMMAND_PREFIX[session.provider]) ||
      aPersonsCompaction(text, from) !== null
    )
  }

  /** Records identity at launch or provider events, never during a limits read. */
  private recordLimitAccount(session: HostedSession): void {
    let identity: string | null
    try {
      const known = this.identityKnown.get(session)
      if (known != null) identity = known
      else
        identity = this.identityFromFacts(
          session.provider,
          providerAuthPolicies[session.provider].identity.limit(session.handle),
        )
    } catch {
      identity = null
    }
    const lives = this.limitAccountLives.get(session.id) ?? new Map<number, string | null>()
    if (
      lives.has(session.lifeSince) &&
      (lives.get(session.lifeSince) === identity ||
        (lives.get(session.lifeSince) !== null && identity === null))
    )
      return
    lives.set(session.lifeSince, identity)
    const floor = session.lifeSince - PROVIDER_WALL_LOOKBACK_MS
    const previous = Math.max(-Infinity, ...[...lives.keys()].filter((since) => since < floor))
    for (const since of lives.keys()) if (since < previous) lives.delete(since)
    this.limitAccountLives.set(session.id, lives)
    const life = this.providerLimitLives.get(session.id)?.life
    if (life !== undefined) this.providerLimitFacts.bindAccount(session.id, life, identity)
    this.wallsForTheHold = null
    this.invalidateProviderLimitFacts()
  }

  private limitAccountSnapshot(): ProviderLimitAccountLife[] | undefined {
    const lives = new Map<string, ProviderLimitAccountLife>()
    const keep = (sessionId: string, since: number, account: string | null) =>
      lives.set(JSON.stringify([sessionId, since]), { sessionId, since, account })
    for (const [sessionId, life] of Object.entries(this.cutsKept.lives))
      keep(sessionId, life.since, life.identity)
    for (const [sessionId, history] of this.limitAccountLives)
      for (const [since, account] of history) keep(sessionId, since, account)
    // Incomplete identities retain the provider-wide gate rather than lifting every hold.
    if (lives.size > LIMITS_READ_BOUNDS.rows) return undefined
    return [...lives.values()]
  }

  /** The account of a recorded life; unknown identities keep provider-wide behavior. */
  private limitAccountOf(conversation: string, at: number): string | null {
    let latest = -Infinity
    let identity: string | null = null
    for (const [since, account] of this.limitAccountLives.get(conversation) ?? []) {
      if (since <= at && since > latest) {
        latest = since
        identity = account
      }
    }
    if (latest !== -Infinity) return identity
    const kept = this.cutsKept.lives[conversation]
    return kept !== undefined && at >= kept.since ? kept.identity : null
  }

  /** The latest future reset for this account, or for the provider when its account is unknown. */
  private theResetItWaitsFor(provider: Provider, account: string | null = null): number | null {
    const now = this.now()
    if (this.wallsForTheHold === null || now - this.wallsForTheHold.at > WALLS_READ_FOR_MS) {
      try {
        const epoch = this.providerLimitEpoch
        const walk = this.deps.store.providerLimitsSeen(
          now,
          this.signInChangedAt,
          this.limitAccountSnapshot(),
        )
        this.wallsForTheHold = { at: now, rows: walk.rows }
        this.prepareProviderLimitFacts(walk, now, epoch)
      } catch (error) {
        this.invalidateProviderLimitFacts()
        console.warn(`runtime host could not read the providers' limits: ${errorMessage(error)}`)
        return null
      }
    }
    let until: number | null = null
    let providerUntil: number | null = null
    for (const wall of this.wallsForTheHold.rows) {
      if (wall.provider !== provider || wall.standing !== 'stopped') continue
      if (wall.resetsAt === null || wall.resetsAt <= now) continue
      if (providerUntil === null || wall.resetsAt > providerUntil) providerUntil = wall.resetsAt
      if (account !== null && wall.account !== undefined && wall.account !== account) continue
      if (until === null || wall.resetsAt > until) until = wall.resetsAt
    }
    if (this.providerLimitFacts.gate(provider, providerUntil, now))
      this.publishProviderLimitFactsSoon()
    this.armProviderLimitExpiry()
    return until
  }

  /**
   * 🔴 **F074 — does a turn the app would start in this conversation wait for its provider's usage
   * limit to reset?** ⚑ Yes while {@link theResetItWaitsFor} names a reset and none of the words
   * are a person's own: the app's notices, deliveries and wake-ups, and agents' messages and
   * replies, wait — a turn started at the limit is refused at once, and nothing would carry what it
   * held to the provider after the reset. ⛔ **A person's own message goes**, ahead of what waits
   * ({@link theTurnItTakes}): the person reads the limit on the limits warning and chose to send.
   *
   * ⚑ The reset is armed ({@link goAtTheReset}), so a hold always has its end; and the provider
   * clearing the limit lets it go sooner ({@link lookAtTheLimitAgain}).
   */
  private itWaitsForItsLimit(session: HostedSession, aPersonsOwn: boolean): boolean {
    if (aPersonsOwn) return false
    const until = this.theResetItWaitsFor(
      session.provider,
      this.limitAccountOf(session.id, this.now()),
    )
    if (until === null) return false
    this.goAtTheReset(session.provider, until)
    return true
  }

  /**
   * ⚑ **F074 — at the reset, what waits for it goes**: every running conversation of this provider
   * is flushed again, which asks {@link itWaitsForItsLimit} afresh — so a limit that moved on re-arms
   * here, and one that ended lets each held turn go. ⚑ One timer per provider, never longer than
   * {@link LOOK_AT_THE_LIMIT_AGAIN_MS}, and a sooner one replaces it; ⛔ never while the app quits.
   */
  private goAtTheReset(provider: Provider, until: number): void {
    const now = this.now()
    const at = now + Math.min(until - now + this.afterALimitResetsMs, this.lookAtTheLimitAgainMs)
    const set = this.theResets.get(provider)
    if (set !== undefined && set.at <= at) return
    if (set !== undefined) clearTimeout(set.timer)
    const timer = setTimeout(
      () => {
        this.theResets.delete(provider)
        this.wallsForTheHold = null
        this.invalidateProviderLimitFacts()
        this.letWhatWaitsGo(provider)
        // ⚑ …and the turns the limit cut are continued, after what waited.
        this.wakeTheLimitsCuts(provider)
        // ⚑ **W4.172** — and whether the sign-in moved under what waits ({@link noticeAMovedSignIn}).
        void this.noticeAMovedSignIn(provider)
      },
      Math.max(0, at - now),
    )
    timer.unref?.()
    this.theResets.set(provider, { at, timer })
  }

  /**
   * ⚑ **F074 — the provider cleared a limit**: when no wall is left to wait for, the reset's timer
   * goes and what waited goes now.
   */
  private lookAtTheLimitAgain(provider: Provider): void {
    this.wallsForTheHold = null
    this.invalidateProviderLimitFacts()
    if (this.theResetItWaitsFor(provider) === null) {
      const set = this.theResets.get(provider)
      if (set !== undefined) clearTimeout(set.timer)
      this.theResets.delete(provider)
    }
    this.letWhatWaitsGo(provider)
    this.wakeTheLimitsCuts(provider)
  }

  /**
   * When the Mac's Claude sign-in changes, stop applying limits reached by the previous sign-in. Observe the change at {@link assertSignInCurrent} and {@link reopenOnARenewedSignIn}; `SessionStore.providerLimitsSeen` excludes the old limits and {@link lookAtTheLimitAgain} releases what waited for them. Conversations still using the old login reopen through {@link reopenForWhatWaits}.
   *
   * ⛔ **Not at a sign-in, re-copy or key in this app** ({@link providerLoginChanged}): a conversation
   * already running keeps what it started with and nothing refuses it, so its held words would meet
   * the old limit and be spent. Any turn the new login completes retracts the walls (`retractedBy`).
   *
   * ⛔ **One change, however many lives report it**: a life that began before the last noted change
   * holds the login from before it, and reports that same change ({@link HostedSession.lifeSince}) —
   * moving the moment on would erase a limit the new login reached since.
   *
   * ⚠️ **What it costs when the account did not change.** A renewal reads the same (the Keychain
   * carries no account, {@link assertSignInCurrent}'s note). At a limit that still stands, every
   * running Claude conversation with something held then sends it, and each turn is refused: its
   * words are spent, and the refusals record the limit again, which holds what is left. ⚑ Bounded by
   * the conversations holding words at that moment, once per renewal. ⚠️ **W4.172 · and every
   * renewal while a limit holds is found** ({@link noticeAMovedSignIn} asks at each look), so at a
   * limit that lasts days, that is once per token life — about every 8 hours. `HO-080`'s asymmetry,
   * taken knowingly: the timid side held a team for two days on an account it had left.
   *
   * ⚑ **W4.172 · kept across a restart** ({@link noteASignInChange}): every life of a later run
   * starts on the current login, so no door would report a change made before it, and an old wall
   * would hold again until a turn of the provider completed after it. ⚠️ **A change made while this
   * app was closed, or before every life running here started, is not found at all**
   * ({@link noticeAMovedSignIn}): an old wall holds until a turn of the provider completes after it
   * (`selectTurnsCompletedSince`), or until its reset. ⚑ The usage readings do not: each is held
   * with the sign-in it was read on, and a reading from a conversation on another one replaces them
   * ({@link takeTheUsage}); kept across a restart, they raise no warning until one arrives.
   */
  private aSignInChanged(provider: Provider, lifeSince: number, profileId?: string): void {
    if (this.noteASignInChange(provider, lifeSince, profileId)) {
      this.whatWaitedForTheSignInBeforeGoes(provider)
    }
  }

  /**
   * ⚑ **The noting half of {@link aSignInChanged}** — whether the moment moved. ⚑ **W4.172 · kept
   * across a restart** (`deps.signInChanges`, `main/sign-in-changes.ts`): a run after this one starts
   * every life on the current sign-in, so none could report this change again, and an old wall would
   * otherwise hold until a turn completed after it. ⚠️ A moment that cannot be written is this run's
   * only, and said so.
   */
  private noteASignInChange(provider: Provider, lifeSince: number, profileId?: string): boolean {
    this.deps.limitsReader?.signInChanged()
    // ⚑ A sign-in that belongs to one profile (Codex's) moves that profile's conversations only, and
    // no moment for the whole provider: the other profiles' accounts, limits and usage are as they were.
    const itsProfile = providerDescriptor(provider).signIn.profileScoped ? profileId : undefined
    // Lives that began no later than the reporter used the previous login. Later lives can match
    // a confirmed native account tag. Claude has no tag, so its later lives are marked only by
    // their own turn gate when they next send (assertSignInCurrent).
    const olderLogins = new Set<string>()
    for (const { session } of this.slots.values()) {
      if (
        session?.provider === provider &&
        session.lifeSince <= lifeSince &&
        (itsProfile === undefined || session.profileId === itsProfile)
      ) {
        session.runsOnAnOlderLogin = true
        const tag = session.handle.signInTag?.() ?? null
        if (tag !== null) olderLogins.add(tag)
      }
    }
    for (const { session } of this.slots.values()) {
      if (
        session?.provider === provider &&
        (itsProfile === undefined || session.profileId === itsProfile) &&
        olderLogins.has(session.handle.signInTag?.() ?? '')
      ) {
        session.runsOnAnOlderLogin = true
      }
    }
    const changed = [...this.slots.values()].flatMap(({ session }) =>
      session?.provider === provider &&
      session.runsOnAnOlderLogin === true &&
      (itsProfile === undefined || session.profileId === itsProfile)
        ? [session.id]
        : [],
    )
    this.providerLimitEpoch++
    this.providerLimitFacts.signInChanged(changed)
    this.publishProviderLimitFactsSoon()
    if (providerDescriptor(provider).signIn.profileScoped) return false
    const noted = this.signInChangedAt.get(provider)
    if (noted !== undefined && lifeSince < noted) return false
    this.signInChangedAt.set(provider, this.now())
    // ⚑ **F096 — the readings may be the account before's**: they are forgotten, or held in doubt
    // when they carry the account this computer was last seen on ({@link doubtTheUsage}).
    this.doubtTheUsage(provider)
    this.wallsForTheHold = null
    this.invalidateProviderLimitFacts()
    try {
      this.deps.signInChanges?.write(this.signInChangedAt)
    } catch (error) {
      console.warn(`runtime host could not keep the sign-in change: ${errorMessage(error)}`)
    }
    return true
  }

  /** ⚑ **The releasing half of {@link aSignInChanged}**: what waited for a limit goes, if none is left. */
  private whatWaitedForTheSignInBeforeGoes(provider: Provider): void {
    if (this.theResets.has(provider)) this.lookAtTheLimitAgain(provider)
  }

  /**
   * 🔴 **W4.172 · F095 — at each look at a limit, whether this Mac's sign-in moved under it**, so a
   * switch made while everything waits for a limit is found within one look, though nothing new is
   * sent: what waits holds no flush that would ask.
   *
   * ⚑ **One conversation is asked, one Keychain read**: the oldest running one of the provider that
   * started on or after the last change noted ({@link HostedSession.lifeSince}), whatever it holds —
   * every Claude child shares the one sign-in, so if the oldest still holds the current one, every
   * later one does too. ⛔ One that began before that change holds the sign-in from before it, and
   * could only report that change again ({@link aSignInChanged}); so a change made before every
   * running conversation started is not found here — the limit's receipt says so
   * ({@link whatItsLimitHolds}).
   *
   * ⚑ The one that answers is marked and published as any moved sign-in is
   * ({@link assertSignInCurrent}), and reopened for what is held for it ({@link reopenForWhatWaits}).
   * ⛔ Never while the app quits.
   */
  private async noticeAMovedSignIn(provider: Provider): Promise<void> {
    if (this.launches.closed) return
    const noted = this.signInChangedAt.get(provider)
    let oldest: HostedSession | null = null
    for (const slot of this.slots.values()) {
      const session = slot.session
      if (session === null || session.provider !== provider) continue
      if (session.itsSignInMovedOn === true || session.handle.checkSignIn === undefined) continue
      if (noted !== undefined && session.lifeSince < noted) continue
      if (oldest === null || session.lifeSince < oldest.lifeSince) oldest = session
    }
    if (oldest === null) return
    try {
      await this.assertSignInCurrent(oldest, 'send')
    } catch (error) {
      if (error instanceof ItsSignInMovedOn) this.reopenForWhatWaits(oldest)
      else console.warn(`runtime host could not ask ${oldest.id}'s sign-in: ${errorMessage(error)}`)
    }
  }

  /** ⚑ **F074** — each running conversation of this provider is flushed again; ⛔ never while the app quits. */
  private letWhatWaitsGo(provider: Provider): void {
    if (this.launches.closed) return
    for (const slot of this.slots.values()) {
      const session = slot.session
      if (session !== null && session.provider === provider) this.flushQueued(session)
    }
  }

  /**
   * ⚑ **F074 — why words held for this conversation wait for its provider's usage limit**, in an
   * agent's words — or `null`: they do not. ⚑ For a receipt that says a delivery is held, beside
   * {@link whyItWaitsForItsSignIn}. ⚑ `behindAPerson`: the turn is stopped on a person's answer,
   * which the receipt already says ({@link whyItWaitsForAPerson}), so the turn is not said again.
   */
  private whyItWaitsForItsLimit(sessionId: string, behindAPerson = false): string | null {
    const session = this.slots.get(this.theOneInItsPlace(sessionId))?.session ?? null
    // ⚑ Only where something the app or an agent sent is held there: a person's own words go.
    if (session === null || session.mailbox.every(aPersonsOwn)) return null
    const limit = this.whatItsLimitHolds(
      session.provider,
      false,
      this.limitAccountOf(session.id, this.now()),
    )
    // ⚑ **W4.172** — and behind a turn, a card in one, or a person's turn about to replace it, it
    // waits for that too: the receipt says so in place of *"until it is free"*
    // ({@link whyWhatIsHeldWaits}), so it says both.
    const status = session.handle.status()
    const aTurn =
      status === 'working' || status === 'waiting_permission' || session.holdingQueue > 0
    return limit === null || !aTurn || behindAPerson
      ? limit
      : `${limit} It also waits for the turn this conversation is running to end.`
  }

  /**
   * 🔴 **W4.172 · F095 — what holding at a provider's usage limit really means, in an agent's
   * words** — or `null`: no limit holds. ⛔ **The reset is the latest it waits, never the only way
   * out** (W1 read *"until Oct 7"* on words that went eleven minutes later): ⚑ at once when the
   * provider says that limit has cleared ({@link lookAtTheLimitAgain}); ⚑ at the next look — every
   * {@link lookAtTheLimitAgainMs} at most — after one of its conversations here completes a turn
   * (the fold counts it as the provider taking work again); ⚑ for Claude, at once when this app
   * finds this Mac's sign-in changed ({@link aSignInChanged}) — ⚠️ which it can only under a
   * conversation running here that started on the sign-in before the change, asked at every look
   * ({@link noticeAMovedSignIn}): a change made before every one of them started is not found.
   *
   * ⚑ `afterAReopen`: the words wait for a reopen on the current sign-in first
   * ({@link whyItWaitsForItsSignIn}), and this says what they wait for after it — a change of
   * sign-in is behind them then, so it is not offered as a way out.
   */
  private whatItsLimitHolds(
    provider: Provider,
    afterAReopen = false,
    account: string | null = null,
  ): string | null {
    const until = this.theResetItWaitsFor(provider, account)
    if (until === null) return null
    const name = PROVIDER_NAME[provider]
    const minutes = Math.max(1, Math.ceil(this.lookAtTheLimitAgainMs / 60_000))
    const look = `within ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`
    const at = clockTimeFrom(until, this.now())
    const turn = `${look} when a ${name} conversation here completes a turn`
    if (afterAReopen) {
      return `After the reopen, what is held for it waits for ${name}’s usage limit too: until the limit resets, at ${at}, or sooner — at once when ${name} says that limit has cleared, and ${turn}.`
    }
    const sooner = providerDescriptor(provider).limitClearsOnSignInChange
      ? `It goes sooner if ${name} takes work again first: at once when ${name} says that limit has cleared, or when this app finds this computer’s ${name} sign-in changed under a ${name} conversation running here that started on the sign-in before — which it asks at least every ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'} while something waits; and ${turn}. If the change was only a renewal of the same sign-in, which reads the same, or the new sign-in has reached a limit too, it may be sent while that limit holds, and that turn is refused.`
      : `It goes sooner if ${name} takes work again first: ${turn}.`
    return `${name}’s usage limit is reached, so it waits until the limit resets, at ${at}. ${sooner}`
  }

  /**
   * 🔴 **What the next turn delivers**: everything waiting goes together, as one turn,
   * oldest first — every held message up to the first that {@link goesAlone}, and at
   * most {@link MAX_TURN_PARTS}; ⛔ or that one alone, when it is the oldest. ⚑ What is left waits for
   * the end of that turn, in order.
   */
  private theTurnItTakes(
    session: HostedSession,
    /**
     * ⚑ **F074 — at its provider's usage limit, a person's own words alone**, in their order: what
     * the app and agents sent waits for the reset ({@link itWaitsForItsLimit}), and a person's
     * words never wait behind it.
     */
    onlyAPersons = false,
  ): readonly QueuedMessage[] {
    const taking: QueuedMessage[] = []
    for (const queued of session.mailbox) {
      if (onlyAPersons && !aPersonsOwn(queued)) continue
      if (
        this.goesAlone(session, queued.text, queued.origin ?? null) ||
        this.aServiceBrief(session, queued) ||
        queued.authorship.movedFrom !== undefined
      ) {
        return taking.length === 0 ? [queued] : taking
      }
      taking.push(queued)
      if (taking.length === MAX_TURN_PARTS) break
    }
    return taking
  }

  /**
   * 🔴 **Do a person's Stop-and-send words go in with what waits?** (Stop-and-send
   * stays for a change that can't wait.) ⚑ Yes when something waits and no flush is
   * already sending it, none of it goes alone, the words do not either ({@link goesAlone}), and the
   * turn has room: they are then its last message, and the one turn delivers everything, oldest
   * first. ⛔ Otherwise they are the replacement, sent at once as they always were, and what waits
   * follows at that turn's end.
   */
  private itJoinsWhatWaits(session: HostedSession, text: string, from: TurnOrigin | null): boolean {
    return (
      session.flushing === null &&
      session.mailbox.length > 0 &&
      session.mailbox.length < MAX_TURN_PARTS &&
      !this.goesAlone(session, text, from) &&
      !session.mailbox.some(
        (queued) =>
          this.goesAlone(session, queued.text, queued.origin ?? null) ||
          this.aServiceBrief(session, queued) ||
          queued.authorship.movedFrom !== undefined,
      )
    )
  }

  /**
   * Held words that no longer go end here, unsent, saying why — the words and their paths on the
   * row, so a surface can offer them back whole.
   */
  private endItUnsent(
    session: HostedSession,
    queued: QueuedMessage,
    why: { readonly reason: 'retracted' | 'abandoned'; readonly detail: string },
  ): void {
    this.takeQueued(session, queued)
    this.publishOurs(session, {
      type: 'message_unqueued',
      messageId: queued.id,
      ...why,
      text: queued.text,
      ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
      ...queued.authorship,
    })
    this.theWorldMoved('work')
    this.publishStateIfChanged(session)
  }

  /**
   * Whether a caller's words, about to go straight in to `sessionId`, a service, no longer reach it:
   * the piece they carry has ended, or whether they reach it can't be read.
   */
  private aCallersWordsNoLongerGoStraightIn(sessionId: string, by: Caller): boolean {
    const from = this.originOf(by)
    if (from === null) return false
    const reach = this.theReachOfACallersWords(sessionId, { origin: from })
    return reach === 'outlived' || reach === 'unknown'
  }

  /**
   * Whether `queued`, held for `session`, still goes, asked of a caller's words held for a service
   * in the tick their handover begins: words whose piece has ended end unsent, on that reading and
   * no other; words whose reach can't be read stay held, and ask nothing. ⚑ `true` for any other
   * words.
   */
  private aCallersWordsGoNow(session: HostedSession, queued: QueuedMessage): boolean {
    const reach = this.theReachOfHeldWords(session.id, queued)
    if (reach === null || reach === 'reaches') return true
    if (reach === 'outlived') this.endItUnsent(session, queued, ITS_PIECE_HAD_ENDED)
    return false
  }

  /**
   * ⚑ **One held message, checked for the turn it is about to go in** — its paths as they are now,
   * or `null`: it ended here, or somebody else ended it meanwhile. ⚑ **D-027 · asked of each message
   * a turn takes, and each ends on its own**: the rest go without it.
   */
  private async readyToGo(
    session: HostedSession,
    queued: QueuedMessage,
  ): Promise<{ readonly paths: HandedPath[] } | null> {
    // ⛔ **D-016 · a brief or a new brief whose piece has ended is not sent** — the question a start
    // asks ({@link whyItNoLongerGoes}), asked here of a message that carries a piece: its owner can
    // answer the piece in the very turn a new brief of it waits behind, and the words would tell it
    // to finish work its reply already ended. ⚑ An ENDING, not a retry, like the vanished path
    // below, and asked before the first await — for every message of the turn, in the tick
    // {@link runFlush} takes them: from there a take-back or a close refuses while it flushes, and
    // an owner between turns answers nothing. ⚑ **And a question's notice whose question has stopped
    // waiting is not sent** either — the same question, asked of a message that carries one. ⚑ And
    // an agent's words held for a service, once the piece its sender gave that service has ended.
    const itNoLongerGoes =
      queued.piece === undefined &&
      queued.asks === undefined &&
      queued.unansweredQuestion === undefined &&
      queued.origin?.who !== 'a-caller-with-an-id'
        ? null
        : this.whyItNoLongerGoes(session.id, queued)
    if (itNoLongerGoes !== null) {
      this.endItUnsent(session, queued, itNoLongerGoes)
      return null
    }
    // ⛔ **Re-checked at the flush too** (216 §3). Queuing and sending can be minutes apart, which
    // is the widest version of §3's vanishing case.
    //
    // ⚠️ **A vanished path is an ENDING, not a retry** (review). Inside the `try` below it threw
    // into a `catch` that leaves the message queued for another attempt at the next turn boundary —
    // right for *"not signed in yet"*, wrong for *"the file is gone"*, and the message sat there
    // forever with no event, no error and nobody told. `abandoned` is the reason `077` built for
    // *"the conversation ended underneath it"*, and this is the same fact from a different cause:
    // it never could be sent. The words and the paths ride the event so the surface can offer them
    // back whole, and `detail` carries the true reason, because `abandoned` on its own renders as
    // a sentence about the conversation ending that did not happen here.
    //
    // ⚑ Ahead of the sign-in gate deliberately: this one cannot be retried, so there is nothing to
    // be gained by discovering it second, and it does not throw — a refusal is a value here.
    const handed = await recheckHandedPaths(queued.attachments, session.cwd)
    // ⛔ **The queue may have moved while we were asking the filesystem** (found reviewing this
    // diff — the re-check became an AWAIT in 232 §3). ⚠️ **`handOnWhatItHeld` can land inside that
    // window** — a Close, a quit, or a stream that ends — and it publishes `abandoned` and nulls the
    // queue itself. Without this line the refusal below published a SECOND `abandoned` for the same
    // message, after `store.terminate`, and the transcript's fold rendered the one never-sent
    // message twice: once with the wrong cause and once with the right one. ⚑ Returning is the
    // whole fix: whoever moved it has already said so.
    //
    // ⚑ **One of three, and {@link holdsQueued} is the rule all three ask** (234 §1). This was the
    // only suspension point that had it.
    if (!this.holdsQueued(session, queued)) return null
    if ('refusal' in handed) {
      this.takeQueued(session, queued)
      this.publishOurs(session, {
        type: 'message_unqueued',
        messageId: queued.id,
        reason: 'abandoned',
        text: queued.text,
        detail: handed.refusal,
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        // ⚑ **406** — see {@link UnqueuedMessageEvent.work}. A window that paged past the queueing
        // rebuilds the row from THIS event, and a rebuild with no subject is drawn as the person's.
        // 🔴 **687 · and the AUTHORSHIP, whole** (R22) — see {@link UnqueuedMessageEvent.attribution}.
        // ⛔ `413` took `attribution` off here (*"nothing was sent, so there is no turn to author"*),
        // and a cancelled go-ahead — whose authorship IS `attribution` — rebuilt as the person's.
        ...queued.authorship,
      })
      this.publishStateIfChanged(session)
      return null
    }
    return handed
  }

  /**
   * ⚑ **Answers whether it ended what it took WITHOUT starting a turn** (670) — see
   * {@link flushQueued}, which is the only reader. ⛔ `false` when a turn started, or when what it
   * took is left waiting for a retry.
   *
   * 🔴 **D-027 · it takes a turn's worth** ({@link theTurnItTakes}) and hands it over as ONE turn:
   * one message exactly as it always went ({@link handToProvider}), several each in its own frame
   * ({@link handTogetherToProvider}). ⚑ Each message is checked and ended on its own
   * ({@link readyToGo}), and gets its own `sent` ending, all of them written just before the one
   * `user_turn` that delivers them.
   */
  private async runFlush(
    session: HostedSession,
    /**
     * ⚑ **F074** — at its provider's usage limit, or while a caller's words wait for its queue: only
     * a person's own words go ({@link theTurnItTakes}).
     */
    onlyAPersons = false,
  ): Promise<boolean> {
    // ⛔ **Oldest first, and order is a fact** (394 §5). Ledger order is arrival order is delivery
    // order; a question that arrives while an earlier message is still waiting goes after it, and
    // `mailboxOf` derives that same order from the ledger so it can be read rather than assumed.
    const took = this.theTurnItTakes(session, onlyAPersons)
    if (took.length === 0) return false
    const checked = await Promise.all(took.map((queued) => this.readyToGo(session, queued)))
    // ⚑ **Still held once every check is back**: one message's await is another's window, and a
    // take-back can land in it ({@link theNoticesItWillStillRead}).
    let going = took.flatMap((queued, at) => {
      const handed = checked[at] ?? null
      return handed !== null && this.holdsQueued(session, queued) ? [{ queued, handed }] : []
    })
    // ⚑ **Nothing of it goes**: each was ended here, or by whoever took it — and what is held
    // after it may go now.
    if (going.length === 0) return true
    let sending: readonly OneMessageOfATurn[] = []
    const personalWorkTurnBefore = session.personalWorkTurn
    let personalHandover: number | undefined
    let moveHandoff: object | undefined
    let askAttempt: RecordedAskAttempt | undefined
    let handover: ProviderHandover
    try {
      // ⚠️ **The one turn that starts without anybody pressing anything, and therefore the one that
      // most needs the gate** (147). A message queued before the machine credential moved would
      // otherwise flush afterwards, onto the old child. Throwing here leaves it queued by the rule
      // below, which is right: the message is still wanted, just not yet.
      // ⚠️ **`handed.paths`, not `queued.attachments`** — this is the list that is about to go out.
      // ⛔ **The two counts are provably EQUAL here and the first version of this comment implied
      // otherwise** (corrected in review). `queueMessage` stores an already-deduped list, and
      // `recheckHandedPaths` refuses whenever a canonical path changed — so no two survivors can
      // collide and the flush's count cannot shrink. Naming a shrink that cannot happen is what
      // would make §3's retry-forever hazard look live when it is not.
      // ⚑ **708 · `from` is the origin the queue door derived** — the one {@link handToProvider} is
      // handed below, so the gate and the handover ask about one sender. 🔴 **D-027 · `null` for a
      // turn of several**: none of them is a person's command ({@link theTurnItTakes} takes each of
      // those alone), so the gate asks only its questions about the conversation.
      const [only] = going
      await this.assertCanTakeTurn(session, 'send', {
        text: going.map(({ queued }) => queued.text).join('\n\n'),
        attached: going.reduce((all, { handed }) => all + handed.paths.length, 0),
        from: going.length === 1 && only !== undefined ? (only.queued.origin ?? null) : null,
      })
      // ⛔ **Two of three** (234 §1). The gate reads the Keychain, so this suspends too — and a
      // teardown landing inside it would otherwise be followed by handing the provider a message the
      // ledger had already called `abandoned`, starting a turn on a session that is going away.
      // ⚠️ `assertCanTakeTurn` refuses a finalizing session on its own, but that is the OTHER
      // fact: this one is about who owns the message. ⚑ **The owner it can find gone is
      // `handOnWhatItHeld`, or — D-027 — a take-back of a notice this turn was to carry**:
      // `cancelQueuedMessage` refuses for the whole life of a flush, and `flushing` is assigned as
      // `runFlush` returns its promise, so it is non-null at every await in this method.
      // ⚑ A cut turn's continuation is asked again after the last wait, before anything is handed
      // over ({@link letGoOfAContinuationNotForThisLife}).
      this.dropObsoleteReconciliationNotices(session)
      this.letGoOfAContinuationNotForThisLife(session)
      going = going.filter(({ queued }) => this.holdsQueued(session, queued))
      if (going.length === 0) return true
      // ⛔ A caller's words held for a service are asked again after the last wait, in the tick the
      // handover begins ({@link aCallersWordsGoNow}): the piece they carried may have ended, or the
      // service's queue gone unread, while the gate read the sign-in.
      // ⚑ …and while any caller's words wait for their queue, only a person's own go with them, so
      // nothing overtakes the words that wait.
      const someWait = going.some(
        ({ queued }) => this.theReachOfHeldWords(session.id, queued) === 'unknown',
      )
      going = going.filter(
        ({ queued }) =>
          this.aCallersWordsGoNow(session, queued) && (!someWait || aPersonsOwn(queued)),
      )
      if (going.length === 0) return true
      // ⛔ **The one window where "it may have reached the agent" is true** (234 §1) — see
      // {@link HostedSession.handingOver}. Cleared in the `finally` so a throw cannot leave the
      // marker standing over a message that never left.
      //
      // 🔴 **D-022 · R1 — and what the words carry, read NOW, in the tick the handover begins**: a
      // held give goes out with its piece's NEWEST brief — a new brief written while it waited rode
      // it (`work_rebriefed.messageId`) and queued nothing of its own — under the piece's newest
      // title. ⛔ **Here and nowhere earlier**: from `handingOver` on, a new brief is a message of its
      // own ({@link itsGiveStillWaits}), held for the next turn's end with whatever else is held
      // then, so this one read is exactly the line between the two. ⚑ A held new brief carries its
      // own words: two of them go in order, the second the newest.
      const pieces = going.some(({ queued }) => queued.piece !== undefined)
        ? this.deps.store.piecesOwnedBy(session.id)
        : []
      sending = going.map(({ queued, handed }) => {
        const now =
          queued.piece === undefined ? undefined : pieces.find((one) => one.piece === queued.piece)
        let words = queued.text
        if (now !== undefined && queued.rebrief !== true) words = now.brief
        // ⚑ **The piece rides the held message** (412; D-016) — see {@link QueuedMessage.piece},
        // and {@link QueuedMessage.authorship} one field over for why a fact left on the queue-time
        // event alone is dropped by exactly the branch a busy owner takes. ⚑ Its title is the one
        // it stands under now (D-022), and its inputs are read off their rows — a held brief's were
        // written beside the message it holds — and {@link QueuedMessage.rebrief} says whether it is
        // a new brief.
        const handing: ThePieceATurnCarries | null =
          queued.piece === undefined || queued.label === undefined
            ? null
            : {
                piece: queued.piece,
                label: queued.label,
                title: now?.title ?? this.deps.store.workById(queued.piece)?.title ?? null,
                definitionOfDone: now?.definitionOfDone ?? undefined,
                as: queued.rebrief === true ? 'rebriefed' : 'given',
                inputs: this.theInputsOf(queued.piece),
                ...grantOf(now?.givenFolder),
              }
        return { queued, words, handed, handing }
      })
      session.handingOver = sending.map(({ queued }) => queued)
      try {
        for (const { queued, handed } of sending) {
          if (queued.authorship.movedFrom === undefined) continue
          const { authorship } = queued
          const event: UnqueuedMessageEvent = {
            type: 'message_unqueued',
            messageId: queued.id,
            reason: 'handover',
            text: queued.text,
            ...authorship,
            ...(handed.paths.length === 0 ? {} : { attachments: handed.paths }),
          }
          // The ordinary recorder may keep a live session after a write fails; a move must not send,
          // so it waits for its row before the handover, and a failed one is said, then throws
          // before it.
          const at = this.now()
          await this.recordCommand(
            session,
            async () => {
              await this.ledgerAppends.appendTheseRows(
                [{ sessionId: session.id, event, at, ordinal: { atLeast: session.ordinal } }],
                ([ordinal]) => {
                  session.ordinal = Math.max(session.ordinal, ordinal! + 1)
                  this.emitOurs(session, { sessionId: session.id, ordinal: ordinal!, at, event })
                },
              )
            },
            'events',
            'The moved request couldn’t be saved. It’s still held here. Send a message and it follows.',
          )
          queued.moveHandoverStarted = true
        }
        const [one] = sending
        personalHandover = session.personalHandover + 1
        moveHandoff = this.beginMoveHandoff(
          session,
          sending.length === 1 &&
            one !== undefined &&
            TURN_ATTRIBUTION_KEYS.every(
              (key) => key === 'movedFrom' || one.queued.authorship[key] === undefined,
            ),
        )
        const originals = sending.flatMap(({ queued }, inputIndex): AskHandoffInput[] =>
          queued.asks?.originalOpening === undefined
            ? []
            : [{ opening: queued.asks.originalOpening, inputIndex, heldMessageId: queued.id }],
        )
        if (originals.length > 0) askAttempt = this.beginAskHandoff(session, originals)
        handover =
          sending.length === 1 && one !== undefined
            ? this.handToProvider(
                session,
                one.words,
                one.handed.paths,
                one.handing,
                one.queued.drives ?? null,
                one.queued.about ?? null,
                one.queued.origin ?? null,
                one.queued.authorship,
                undefined,
                one.queued.interrupting,
              )
            : this.handTogetherToProvider(session, sending)
        await handover.accepted
      } finally {
        session.handingOver = []
      }
    } catch (error) {
      this.settleUnacceptedAsk(session, askAttempt, error)
      if (error instanceof TurnInProgress && session.personalHandover === personalHandover)
        session.personalWorkTurn = personalWorkTurnBefore
      if (session.moveRequestHandoff === moveHandoff) session.moveRequestRowPending = false
      // An opaque handoff may have reached the provider. A move never retries that attempt.
      for (const { queued } of sending) {
        if (queued.moveHandoverStarted) this.takeQueued(session, queued)
      }
      const still = going.filter(({ queued }) => this.holdsQueued(session, queued))
      // 🔴 **708 · a person's command that carries attachments is an ENDING, not a retry** — see
      // {@link ACommandTakesNoAttachments}. ⛔ The same words and the same files meet the same
      // refusal at every boundary, so *"another attempt at the next turn boundary"* would hold it
      // forever with nobody told: the vanished path's reason, above, for a different cause. ⚠️ The
      // queue door refuses it first; this is reached only when the list moved between the two.
      // ⚑ A command always goes alone ({@link theTurnItTakes}), so it is the one message there is.
      const [command] = still
      if (error instanceof ACommandTakesNoAttachments && command !== undefined) {
        this.endAHeldCommandThatCarriesFiles(session, command.queued, error.message)
        return true
      }
      if (!(error instanceof TurnInProgress) && !session.itsSignInMovedOn) {
        const failure = theProviderLostIt(error) ? 'missing-session' : 'handoff-unconfirmed'
        for (const { queued } of sending) {
          if (this.holdsQueued(session, queued))
            this.tellGiverOfItsUnstartedBrief(session.id, queued, queued.id, failure)
        }
      }
      // Left queued on purpose. The realistic reasons this throws are that the session went terminal
      // between the status check and the send — {@link handOnWhatItHeld} then records it as abandoned
      // during teardown — or that the sign-in check above refused it. Anything else gets another
      // attempt at the next turn boundary, which is what "it will send when it can" has to mean.
      // Nothing is dropped either way — and what a turn of several took goes together again then.
      //
      // 🔴 **A sign-in that moved on is never retried here** — `ClaudeSessionHandle.checkSignIn`
      // latches (`643` F1) — **and no longer ENDS what it took** (`648` did, and a parent's answer
      // given at night was lost with it). ⚑ It stays held, whoever wrote it: the words were taken
      // before anybody knew, and the reopen {@link flushQueued} asks for once this flush is over
      // carries them to the new start, which sends them first ({@link reopenForWhatWaits}).
      return false
    }
    // 🔴 **Three of three, and the one the dispatch is about** (234 §1, from `231`). ⛔ **The
    // handover is an await, and `handOnWhatItHeld` can land inside it** — it is reached from
    // finalization, which cannot refuse — so this block used to publish `sent` and `user_turn` over
    // an `abandoned` that had already gone out for the same message.
    //
    // ⚠️ **Losing the race means the messages went and the ledger says otherwise, and that is the
    // chosen cost** — see {@link holdsQueued}. The conversation was being torn down as they left;
    // nothing can come back. Warned rather than silent, because it is the one branch where what is
    // recorded and what happened genuinely differ. ⚑ **All or none** (D-027): while a turn is on
    // the wire a cancel and a take-back refuse, and a notice's retraction passes over it
    // ({@link theNoticesItWillStillRead}), so only the teardown can take them — and it takes all.
    const went = sending.filter(({ queued }) => this.holdsQueued(session, queued))
    const [alone] = went
    if (alone === undefined) {
      console.warn(
        `runtime session ${session.id}: what a turn took from the queue was handed over as the conversation ended — ` +
          'each message is recorded as abandoned, which is the ending the reader gets',
      )
      return false
    }
    const endings = new Map(
      went.flatMap(({ queued }): [string, UnqueuedMessageEvent][] =>
        queued.moveHandoverStarted
          ? []
          : [
              [
                queued.id,
                {
                  type: 'message_unqueued',
                  messageId: queued.id,
                  reason: 'sent',
                  text: queued.text,
                },
              ],
            ],
      ),
    )
    const finish = (committedEndings?: readonly RuntimeEventMessage[] | null): void => {
      if (askAttempt !== undefined) session.handingOver = []
      // The mailbox is updated before each disclosure, so a sent item can no longer be cancelled.
      for (const { queued } of went) {
        this.takeQueued(session, queued)
        const ending = endings.get(queued.id)
        if (committedEndings === undefined && ending !== undefined)
          this.publishOurs(session, ending)
      }
      if (committedEndings === null) return
      if (committedEndings !== undefined)
        for (const ending of committedEndings) this.emitOurs(session, ending)
      if (
        went.some(
          ({ queued }) => queued.authorship.appNotice === 'a-scheduled-job-that-will-not-run',
        )
      ) {
        // ⚑ Saved through the attempt book, which a close drains before the database closes.
        void this.theWordsAboutItsJobsWereSent(session.id)
      }
      for (const { queued } of went) {
        if (queued.authorship.appNotice === 'a-turn-the-app-cut') {
          this.theContinuationWasSent(session, queued.id)
        }
      }
      this.theWorldMoved('work')
      this.publishStateIfChanged(session)
    }
    const askReceipt =
      askAttempt === undefined
        ? undefined
        : {
            attempt: askAttempt,
            endings: [...endings.values()],
            afterCommit: finish,
            releaseUnrecorded: () => {
              const accepted = this.acceptedWithoutReceipt.get(session.id) ?? new Set<string>()
              for (const { queued } of went) accepted.add(queued.id)
              this.acceptedWithoutReceipt.set(session.id, accepted)
              finish(null)
            },
            noteInputRecorded: () => handover.noteInputRecorded?.(),
          }
    if (askReceipt === undefined) finish()
    else session.handingOver = went.map(({ queued }) => queued)
    // ⚑ After its `user_turn`: the input is noted, and the flush answers at once. ⛔ Never later: a
    // flush that settled after the turn it started had ended would miss that turn's end, and what
    // waits behind it would wait for nothing.
    const recorded = (): false => {
      if (askReceipt === undefined) handover.noteInputRecorded?.()
      return false
    }
    // ⚠️ **`user_turn` LAST, and only now.** This is the event 045 opens a turn row from, so it is
    // written at the moment the provider actually has the messages — never when they were queued.
    // 🔴 **D-027 · ONE for the turn, however many messages it delivered** — with each message as a
    // part ({@link UserTurnEvent.parts}) when there were several.
    // ⚑ Of the turn, never of a part: whether its words asked for the turn before to be stopped.
    const askedForTheStop = went.some((one) => one.queued.interrupting !== undefined)
    if (went.length > 1) {
      this.publishOurs(
        session,
        {
          type: 'user_turn',
          ...(askAttempt === undefined ? {} : { askHandoffAttempt: askAttempt.reference }),
          humanInitiated: went.some((one) => one.queued.authorship.humanInitiated === true),
          // ⛔ **The words SENT, each message's, oldest first** — `045`'s turn row, the search and a
          // page's opening line read this; ⚑ who wrote each is on its part and never here.
          text: went.map(({ words }) => words).join('\n\n'),
          // ⚑ **Each part is the turn that one message would have been** — the lines below, spelled
          // once more for each: what was sent, the authorship spread whole (413), its piece and
          // label, and what it drives.
          parts: went.map((one) => ({
            text: one.words,
            ...(one.handed.paths.length > 0 ? { attachments: one.handed.paths } : {}),
            ...one.queued.authorship,
            ...this.originalAskPart(one.queued),
            ...(one.queued.piece === undefined || one.queued.label === undefined
              ? {}
              : { piece: one.queued.piece, label: one.queued.label }),
            ...(one.queued.drives === undefined ? {} : { drives: one.queued.drives }),
          })),
          ...(askedForTheStop ? { askedForTheStop } : {}),
        },
        undefined,
        moveHandoff,
        personalHandover,
        askReceipt,
      )
      return recorded()
    }
    const { queued, words, handed } = alone
    this.publishOurs(
      session,
      {
        type: 'user_turn',
        ...(askAttempt === undefined ? {} : { askHandoffAttempt: askAttempt.reference }),
        // ⛔ **D-022 · R1 — the words SENT**: a held give's newest brief, not the words it was held
        // with — which its `message_unqueued` above repeats, as that row's contract says.
        text: words,
        // ⛔ **What was SENT, not the queue-time copy** (216, review). `runFlush` re-classifies before
        // it sends — a folder that became a file, or a path that moved inside the cwd, is corrected on
        // the wire — so recording the stale list would let the transcript disagree with what the agent
        // was actually told. `handed.paths` is what went on the wire, and is the only honest source.
        ...(handed.paths.length > 0 ? { attachments: handed.paths } : {}),
        // 🔴 **The queue-time copy IS the honest source for this one, and the contrast with the line
        // above is the reason it is spelled out** (406). Attachments are re-classified on the way out
        // because the filesystem can have moved underneath them; a report is a statement about a task
        // made at the moment the app decided to say something, and nothing between here and there can
        // make it truer. ⚑ Same one-writer spread as `send`: authorship and subject, never apart.
        // ⛔ **413 — spread, never rebuilt.** This used to read *"a report is here, so mark it"*, and
        // a held message with no report — a routed question, an agent's task — flushed as the
        // person's. {@link whoseWordsTheseAre} answered that once, at the door, and this is the
        // value it produced.
        ...queued.authorship,
        ...this.originalAskPart(queued),
        // 🔴 **671 · the piece rides the held message to the turn it becomes** (`658` G2; D-016) —
        // see {@link UserTurnEvent.piece}, and {@link QueuedMessage.piece} for why the flush can only
        // read it here: it has no `by` and no `facts` to derive anything from. ⚑ **687 · with its
        // label**, so a page that starts here names the piece without its `work_given` row.
        ...(queued.piece === undefined || queued.label === undefined
          ? {}
          : { piece: queued.piece, label: queued.label }),
        // ⚑ **D-016 · commit 6 · R4 — and what the held words drive**, held with them for the same
        // reason ({@link QueuedMessage.drives}).
        ...(queued.drives === undefined ? {} : { drives: queued.drives }),
        // ⚑ And whether they asked for the turn before to be stopped ({@link UserTurnEvent.askedForTheStop}).
        ...(askedForTheStop ? { askedForTheStop } : {}),
      },
      undefined,
      moveHandoff,
      personalHandover,
      askReceipt,
    )
    return recorded()
  }

  /**
   * ⚑ **D-017 · R3 — what a stopped conversation held is handed on, never ended** (077's acceptance 5
   * kept: every held message gets exactly one ending, and here it is the one it is sent with).
   *
   * ⚑ **The held messages wait for its next start, in order, with their authorship**: a stop other
   * than a quit starts it again at once ({@link heldAtAStop}, then {@link runFinalize}); at a quit
   * their `message_queued` rows stay open and its next start takes them back
   * ({@link putBackWhatWaitedForThisStart}). Nothing is written for them now.
   *
   * ⛔ **Only a message caught mid-handover ends here** — `abandoned`, with the one sentence that is
   * true of it: it may have reached the agent, and nothing can come back either way. ⚠️ **Compared
   * per entry** (394): the messages mid-handover are one turn's (D-027).
   *
   * ⚠️ **The array is emptied FIRST and then walked**, so `publishOurs` — which appends, and can
   * reach a great deal of this file — cannot see a half-emptied mailbox, and a re-entrant teardown
   * finds nothing left to hand on.
   */
  private handOnWhatItHeld(session: HostedSession): void {
    this.retryAskRecording(session, true)
    // A reopen for the tools a person approved that had not happened yet: its words go with what
    // it held, and its next start reads the servers.
    for (const toolsMoved of session.itsToolsMoved ?? []) {
      const { held, row } = this.wordsThisAppHolds(
        session.id,
        toolsMoved.reopened,
        TOLD_ABOUT_A_SERVER_REQUEST,
        'notice',
      )
      this.publishOurs(session, row)
      session.mailbox.push(held)
    }
    delete session.itsToolsMoved
    const held = session.mailbox.splice(0, session.mailbox.length)
    const waiting: QueuedMessage[] = []
    for (const queued of held) {
      if (queued.moveHandoverStarted) continue
      const cut = session.handingOver.includes(queued)
      // ⚑ A continuation of a cut turn belongs to this life alone ({@link continueOnItsLife}): it is
      // ended here, and never starts the conversation again.
      const aContinuation = queued.authorship.appNotice === 'a-turn-the-app-cut'
      if (!cut && !aContinuation) {
        // ⚑ A stop asked for it was this life's; the next start owes it no such sentence.
        delete queued.interrupting
        waiting.push(queued)
        continue
      }
      if (aContinuation) {
        this.aContinuationLetGo(session.id, queued.id, cut ? 'handover-uncertain' : 'stopped')
      }
      this.publishOurs(session, {
        type: 'message_unqueued',
        messageId: queued.id,
        reason: 'abandoned',
        text: queued.text,
        ...(cut
          ? {
              detail:
                'the conversation stopped while this message was already being sent, so it may ' +
                'have reached the agent — nothing can come back either way',
            }
          : {}),
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        // ⚑ **687 · the AUTHORSHIP, whole** (R22) — see {@link UnqueuedMessageEvent.attribution}.
        ...queued.authorship,
      })
    }
    if (waiting.length > 0 && !this.launches.closed) {
      this.heldAtAStop.set(session.id, [...(this.heldAtAStop.get(session.id) ?? []), ...waiting])
    }
    if (held.length > 0) this.theWorldMoved('work')
  }

  /**
   * ⚑ **D-017 · R3 — the messages that waited for this start go first**, in the order they were
   * held: every `message_queued` in its ledger that still has no ending
   * ({@link SessionStore.messagesWaitingIn}) — ⚑ **at every start, however it stopped**: a quit, a
   * stop in this run, a person's End of one a quit left open, or words held for it while nothing ran
   * ({@link holdUntilItStarts}). ⚑ Each is the entry a stop in this run handed on
   * ({@link heldAtAStop}) where there is one, else rebuilt from its row — the same id, words,
   * attachments, authorship and task, and the sender their authorship names.
   *
   * ⛔ **What is no longer true is not sent** ({@link whyItNoLongerGoes}): a message taken back while
   * it waited already has its ending, so it is not among them; and one whose work has ended since —
   * a brief of work that ended, or a notice that the work is not being driven when it has since been
   * answered, withdrawn or closed — is ended here, in words, instead of being sent.
   */
  private putBackWhatWaitedForThisStart(session: HostedSession): void {
    const handedOn = this.heldAtAStop.get(session.id) ?? []
    this.heldAtAStop.delete(session.id)
    try {
      // Card 613 — a send caught on its way to the provider goes first: its start holds the rest.
      for (const hold of this.caughtSendsAwaitingAStart.get(session.id) ?? []) {
        if (hold.session !== null) continue
        hold.session = session
        session.holdingQueue += 1
      }
      const waiting = this.whatWaitedForThisStart(session, handedOn)
      if (waiting.length === 0) return
      session.mailbox.unshift(...waiting)
      this.publishStateIfChanged(session)
      this.flushQueued(session)
    } catch (error) {
      console.warn(
        `runtime host could not put back what waited for ${session.id}: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * ⚑ **D-017 · R3** — {@link putBackWhatWaitedForThisStart}'s list, with the ending written for
   * each one that is no longer true. ⚠️ A ledger that cannot be read hands on what this run holds.
   */
  private whatWaitedForThisStart(
    session: HostedSession,
    handedOn: readonly QueuedMessage[],
  ): QueuedMessage[] {
    const accepted = this.acceptedWithoutReceipt.get(session.id)
    let open: readonly WaitingMessage[]
    try {
      open = this.deps.store.messagesWaitingIn(session.id)
    } catch (error) {
      console.warn(
        `runtime host could not read what waits for ${session.id}'s start: ${errorMessage(error)}`,
      )
      return handedOn.filter((one) => !accepted?.has(one.id))
    }
    const inThisRun = new Map(handedOn.map((one) => [one.id, one]))
    const waiting: QueuedMessage[] = []
    for (const row of open) {
      if (accepted?.has(row.messageId)) continue
      const queued = inThisRun.get(row.messageId) ?? this.rebuiltFromItsRow(row)
      if (isANoticeForItsNextInput(queued)) {
        session.noticesForItsNextInput.push(queued)
        continue
      }
      const gone = this.whyItNoLongerGoes(session.id, queued)
      if (gone === null) {
        waiting.push(queued)
        continue
      }
      this.publishOurs(session, {
        type: 'message_unqueued',
        messageId: queued.id,
        ...gone,
        text: queued.text,
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        ...queued.authorship,
      })
      this.theWorldMoved('work')
    }
    return waiting
  }

  /**
   * ⚑ **D-017 · R3 — why a message that waited for this start is no longer to be sent**, or `null`.
   *
   * ⚑ **A brief or a new brief whose piece has ended some other way than a take-back or a close**
   * — each ends every held message carrying the piece in the same step, so their briefs never wait
   * here; ⚑ its owner's reply does not, so this is asked at a flush too, of a message that carries a
   * piece ({@link runFlush}). ⚑ **A question's notice, when that question has stopped waiting** —
   * answered, declined, withdrawn or ended some other way since it was held: its words would tell
   * the reader to answer a question that is over (`retracted`, with why), asked at a flush too.
   * ⚑ **A notice that a piece of work is still open and not driven, when
   * that work has since been answered, withdrawn or closed** — the 703 take-back, reached at the
   * start when it could not reach the message while it waited (`retracted`, with its words).
   * ⚠️ A reply, and every notice whose report already says the work is closed, is true whatever
   * came after, and goes.
   */
  private whyItNoLongerGoes(
    sessionId: string,
    queued: QueuedMessage,
  ): { readonly reason: 'retracted' | 'abandoned'; readonly detail: string } | null {
    try {
      if (queued.authorship.appNotice === 'a-given-brief-could-not-start') {
        return queued.about !== undefined && this.givenBriefNoticeStillGoes(queued.about, queued.id)
          ? null
          : { reason: 'retracted', detail: 'The task no longer needs this start failure notice.' }
      }
      if (queued.authorship.appNotice === 'a-provider-turn-failed') {
        const holder = queued.providerFailureHolder
        return holder !== undefined &&
          this.providerFailureNoticeStillGoes(sessionId, queued.id, holder)
          ? null
          : {
              reason: 'retracted',
              detail:
                'The app did not deliver this notice because it could not confirm it was still needed.',
            }
      }
      if (queued.piece !== undefined) {
        const piece = this.deps.store
          .piecesOwnedBy(sessionId)
          .find((one) => one.piece === queued.piece)
        if (piece === undefined || TASK_IS_OPEN[piece.state]) return null
        return ITS_PIECE_HAD_ENDED
      }
      // ⛔ At a service, a caller's words go only while the piece it gave is the one the service is
      // on: held past that piece's end, they would reach the next caller's. ⚑ Words whose reach
      // can't be read are not ended here, and no flush takes them while it can't
      // ({@link aCallersWordsWaitForItsQueue}), asked in the same stretch as this, with nothing
      // awaited between.
      if (this.theReachOfHeldWords(sessionId, queued) === 'outlived') return ITS_PIECE_HAD_ENDED
      const question = queued.kind === 'question' ? queued.asks : queued.unansweredQuestion
      if (question !== undefined) {
        const { asker, requestId } = question
        const ended = this.howItsQuestionEnded(asker, requestId)
        if (ended === null) return null
        return {
          reason: 'retracted',
          detail: aQuestionNoticeALaterFactRetracted(ended, this.whatToCallTheConversation(asker)),
        }
      }
      const report = queued.kind === 'notice' ? queued.authorship.work : undefined
      if (report !== undefined && !TASK_IS_OPEN[report.state]) return null
      const about =
        queued.authorship.appNotice === 'a-work-wait-needs-attention' ? queued.about : undefined
      const holder =
        report?.owner ?? (about === undefined ? undefined : this.deps.store.workById(about)?.owner)
      if (holder === undefined) return null
      const piece = this.deps.store
        .piecesOwnedBy(holder)
        .find((one) => one.piece === (report?.piece ?? about))
      if (
        piece === undefined ||
        (piece.state !== 'answered' && piece.state !== 'withdrawn' && piece.state !== 'closed')
      ) {
        return null
      }
      return {
        reason: 'retracted',
        detail: aNoticeALaterFactRetracted(
          piece.endedByActor?.who === 'a-person' ? 'taken-back-by-person' : piece.state,
          this.whatToCallTheConversation(holder),
        ),
      }
    } catch (error) {
      // ⚠️ A read that fails sends it: saying a true thing late beats losing it.
      console.warn(
        `runtime host could not ask whether ${queued.id} is still true: ${errorMessage(error)}`,
      )
      return null
    }
  }

  /**
   * ⚑ **How the question a notice asks stopped waiting, or `null` — it still waits** — off its
   * asker's ledger, or off this run's answer whose row is not down yet ({@link answeredInThisRun}).
   */
  private howItsQuestionEnded(
    asker: string,
    requestId: string,
  ): Exclude<RequestState, 'open'> | null {
    const answered = this.answeredInThisRun.get(aQuestionKey(asker, requestId))
    if (answered !== undefined) return answered
    const request = [...this.deps.store.routedRequestsOf(asker)]
      .reverse()
      .find((one) => one.requestId === requestId)
    // ⛔ Asked of {@link REQUEST_IS_OPEN}, the one table; `open` is named so the type narrows.
    if (request === undefined || REQUEST_IS_OPEN[request.state] || request.state === 'open') {
      return null
    }
    return request.state
  }

  /**
   * ⚑ **D-017 · R3** — a held message rebuilt from its open row, for the mailbox. ⚑ **D-016 · a held
   * brief or new brief keeps its piece**, read off its own row ({@link WaitingMessage.piece}) — so
   * the turn it becomes names the piece, and its sender line says whose brief it is. ⚑ **Commit 6 ·
   * and other words keep the piece they drive** ({@link WaitingMessage.drives}).
   */
  private rebuiltFromItsRow(row: WaitingMessage): QueuedMessage {
    const origin = theSenderItsAuthorshipNames(
      row.authorship,
      row.piece !== undefined,
      (caller) => this.slots.get(caller)?.ownerIsAPerson ?? false,
    )
    return {
      id: row.messageId,
      kind: row.kind,
      text: row.text,
      since: row.at,
      attachments: row.attachments,
      authorship: row.authorship,
      ...(row.piece === undefined ? {} : { piece: row.piece }),
      ...(row.label === undefined ? {} : { label: row.label }),
      ...(row.rebrief === undefined ? {} : { rebrief: row.rebrief }),
      ...(row.drives === undefined ? {} : { drives: row.drives }),
      // ⚑ **F088 · and the piece they name**, so its sender line still says which.
      ...(row.about === undefined ? {} : { about: row.about }),
      ...(row.providerFailureHolder === undefined
        ? {}
        : { providerFailureHolder: row.providerFailureHolder }),
      ...(row.asks === undefined ? {} : { asks: row.asks }),
      ...(row.unansweredQuestion === undefined
        ? {}
        : { unansweredQuestion: row.unansweredQuestion }),
      ...(row.messageAct === undefined ? {} : { messageAct: row.messageAct }),
      ...(origin === null ? {} : { origin }),
    }
  }

  /** Wait until the handle can take input, or let the caller send through a reopen. */
  private async waitForIdle(session: HostedSession): Promise<void> {
    while (session.handle.status() !== 'idle' && !this.itStoppedUnder(session)) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }

  private readonly providerAnswers = new ProviderAnswers(() => this.deps, {
    startupRepairs: () => this.startupRepairs,
    interruptWaitMs: () => this.interruptWaitMs,
    aPersonAnswersAQuestionThisAppAsked: (askedBy, requestId, asked, response, by) =>
      this.aPersonAnswersAQuestionThisAppAsked(askedBy, requestId, asked, response, by),
    aPersonsAnswerComesTooLate: (sessionId, requestId, by) =>
      this.aPersonsAnswerComesTooLate(sessionId, requestId, by),
    isCurrentLife: (session) => this.isCurrentLife(session),
    now: () => this.now(),
    publishOurs: (session, event) => this.publishOurs(session, event),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    record: (session, write, table) => this.record(session, write, table),
    requireToAnswer: (sessionId, by, requestId) => this.requireToAnswer(sessionId, by, requestId),
    settleBeforeUse: (owner) => this.settleBeforeUse(owner),
    theWordsOf: (askedBy, requestId) => this.theWordsOf(askedBy, requestId),
    theWorldMoved: (what) => this.theWorldMoved(what),
  })

  respondPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
    by: Caller,
  ): Promise<ProviderAnswerAck> {
    return this.providerAnswers.respondPermission(sessionId, requestId, decision, by)
  }

  private readonly linkAnswers = new LinkAnswers(
    () => this.windowReads.sample({ kind: 'routes' }),
    () => this.deps.limitsWriterStamp?.() ?? null,
    () => this.now(),
  )

  resolveLink(target: string): LinkResolution {
    const parsed = parseLinkTarget(target)
    if (parsed === null) return unavailableLink(linkKindOf(target))
    return this.linkAnswers.read(target, () => this.readLink(parsed))
  }

  private readLink(parsed: NonNullable<ReturnType<typeof parseLinkTarget>>): ReadLinkAnswer {
    try {
      if (parsed.kind === 'agent') {
        const identity = this.deps.store.agentIdentityNameById(parsed.id)
        if (identity === null) return { answer: deletedLink('agent') }
        return {
          answer: {
            state: 'available',
            kind: 'agent',
            title: Array.from(identity.displayName ?? identity.slug)
              .slice(0, LINK_TITLE_CHARS)
              .join(''),
            status: null,
            opens: { identityId: identity.id },
          },
        }
      }
      if (parsed.kind === 'piece' && 'label' in parsed && pieceNumbersOf(parsed.label) === null)
        return { answer: unavailableLink('piece') }
      const piece =
        parsed.kind === 'piece'
          ? 'label' in parsed
            ? this.deps.store.workByLabel(parsed.label)
            : this.deps.store.workById(parsed.id)
          : null
      if (parsed.kind === 'piece' && piece === null) return { answer: deletedLink('piece') }
      const sessionId = parsed.kind === 'conversation' ? parsed.id : piece!.owner
      if (this.settingAside.has(sessionId)) return { answer: unavailableLink(parsed.kind) }
      if (this.deps.store.recordedOne(sessionId) === null)
        return {
          answer:
            parsed.kind === 'conversation'
              ? deletedLink(parsed.kind)
              : unavailableLink(parsed.kind),
        }
      const names = new Map<string, string>()
      const nameOf = (conversation: string): string => {
        const held = names.get(conversation)
        if (held !== undefined) return held
        const profile = this.profileOf(conversation)
        const identity =
          profile === null
            ? null
            : this.deps.store.agentIdentityNameById(agentIdentityRowId(profile))
        const name = nameTheConversation(
          whoseConversationIs(profile, identity === null ? [] : [identity]),
        )
        names.set(conversation, name)
        return name
      }
      const unread = rowsUnreadOnce()
      // A store that can't read the asks answers unavailable, as any other failed read here does.
      const asks = this.deps.store.instructionAsksWaitingIn(sessionId, rowsUnreadOnce())
      if (asks === null) throw new Error('instruction asks unavailable')
      const state = this.stateOf(
        sessionId,
        {
          roster: [],
          nameOf,
          askingForRules: new Set(asks.map((one) => one.conversation)),
          // Read here for this conversation alone, not from the replay.
          asksUnread: 0,
        },
        unread,
      )
      const named = this.workThatNames(sessionId, unread)
      if (unread.count !== 0 || unread.ledgersSkipped !== 0)
        return { answer: unavailableLink(parsed.kind), cacheable: false }
      return {
        answer: {
          state: this.archived.has(sessionId) ? 'archived' : 'available',
          kind: parsed.kind,
          title: Array.from(named?.title ?? nameOf(sessionId))
            .slice(0, LINK_TITLE_CHARS)
            .join(''),
          status: agentStateWords(state),
          opens: { sessionId },
        },
        state,
      }
    } catch {
      return { answer: unavailableLink(parsed.kind), cacheable: false }
    }
  }

  private moveDestinationAvailable(sessionId: string): boolean {
    return (
      this.deps.store.recordedOne(sessionId) !== null &&
      !this.settingAside.has(sessionId) &&
      this.theOneInItsPlace(sessionId) === sessionId
    )
  }

  private closeOffersForRecordedHandoff(session: HostedSession, handoff?: object): void {
    if (handoff === undefined) return
    const closing = this.offersClosedWithTheReply.get(handoff)
    this.offersClosedWithTheReply.delete(handoff)
    if (closing !== undefined) this.closeMoveOffersForReply(session, closing)
  }

  private closeMoveOffersForReply(session: HostedSession, by: Caller): void {
    if (!aPersonIsAsking(by) || sessionSpeakingAs(by) !== null) return
    const source = session.id
    const offer = this.deps.store.latestMoveOffer?.(source)?.move
    if (offer !== undefined) {
      const show = this.writeRecord(source, 'events', () =>
        rejectOpenMoveOffersForTurn(this.deps.store, source, offer, whoDidIt(by)).map((event) =>
          this.appendInTheTransaction(source, event),
        ),
      )
      for (const row of show) row()
      if (show.length > 0) this.theWorldMoved('work')
    }
  }

  private forgetTheMoveHandoff(session: HostedSession, by: Caller): void {
    if (!aPersonIsAsking(by) || sessionSpeakingAs(by) !== null) return
    // A late provider return cannot make the request eligible again after a queued reply.
    session.moveRequestHandoff = null
    session.moveRequestRowPending = false
    session.moveRequestTurn = null
  }

  async decideMoveRequest(input: DecideMoveRequestInput, by: Caller): Promise<MoveRequestAck> {
    if (!aPersonIsAsking(by) || sessionSpeakingAs(by) !== null)
      return { outcome: 'refused', reason: MOVE_WORDS.personOnly }
    const sourceRecord = this.deps.store.recordedOne(input.sessionId)
    if (sourceRecord === null || sourceRecord.restoredFromBundle || sourceRecord.foundInUserHome)
      return { outcome: 'refused', reason: MOVE_WORDS.noOriginal }
    if (this.startupRepairs.has(input.sessionId)) await this.settleBeforeUse(input.sessionId)
    const asked = this.theWordsOf(input.sessionId, input.requestId)
    if (asked?.move === undefined) return { outcome: 'refused', reason: MOVE_WORDS.ended }
    const request = this.deps.store
      .routedRequestsOf(input.sessionId)
      .find((one) => one.requestId === input.requestId)
    if (request === undefined || aPersonsSince(request) === null)
      return { outcome: 'refused', reason: MOVE_WORDS.personOnly }
    const previous = previousMoveDecision(this.deps.store, input.sessionId, asked.move)
    if (previous !== null) return previous
    if (!REQUEST_IS_OPEN[request.state]) return { outcome: 'refused', reason: MOVE_WORDS.ended }
    const replying = this.slots.get(input.sessionId)?.session?.moveRequestHandoff
    if (replying != null && this.offersClosedWithTheReply.has(replying))
      return { outcome: 'refused', reason: MOVE_WORDS.ended }
    if (input.decision === 'here') {
      const response = await this.respondUserInput(
        input.sessionId,
        input.requestId,
        { kind: 'answer', answers: { answer: DO_IT_HERE } },
        by,
      )
      if (response.outcome === 'taken') return { outcome: 'here' }
      return (
        previousMoveDecision(this.deps.store, input.sessionId, asked.move) ?? {
          outcome: 'refused',
          reason: 'reason' in response ? response.reason : MOVE_WORDS.ended,
        }
      )
    }
    if (input.decision !== 'move') return { outcome: 'refused', reason: MOVE_WORDS.ended }
    const offer = asked.move
    if (offer.destination === input.sessionId)
      return { outcome: 'refused', reason: MOVE_WORDS.hereAlready }
    if (!this.moveDestinationAvailable(offer.destination))
      return { outcome: 'refused', reason: MOVE_WORDS.unavailable }
    const original = originalMoveRequest(
      this.deps.store,
      input.sessionId,
      offer.sourceTurnId ?? offer.sourceOrdinal,
    )
    if (original === null) return { outcome: 'refused', reason: MOVE_WORDS.noOriginal }
    if (this.runsNow(offer.destination)) {
      try {
        this.aPersonsWindowTakesIt(offer.destination, theSurfaceAsking(by))
        const targetSession = this.requireToMessage(offer.destination, by)
        await this.assertCanTakeTurn(targetSession, 'queue', {
          text: original.event.text,
          attached: original.event.attachments?.length ?? 0,
          from: this.originOf(by),
        })
      } catch (error) {
        return { outcome: 'refused', reason: errorMessage(error) }
      }
    }
    if (this.startupRepairs.has(offer.destination)) await this.settleBeforeUse(offer.destination)
    const target = this.deps.store.recordedOne(offer.destination)
    if (target === null) return { outcome: 'refused', reason: MOVE_WORDS.unavailable }
    const handed = await recheckHandedPaths(original.event.attachments ?? [], target.cwd)
    if ('refusal' in handed) return { outcome: 'refused', reason: handed.refusal }
    if (!this.moveDestinationAvailable(offer.destination))
      return { outcome: 'refused', reason: MOVE_WORDS.unavailable }
    if (this.runsNow(offer.destination)) {
      try {
        this.requireToMessage(offer.destination, by)
      } catch (error) {
        return { outcome: 'refused', reason: errorMessage(error) }
      }
    }
    let recorded: Awaited<ReturnType<typeof recordMovedRequest>>
    try {
      const unread = rowsUnreadOnce()
      const named = this.workThatNames(offer.destination, unread)
      if (unread.count !== 0 || unread.ledgersSkipped !== 0) throw new Error(MOVE_WORDS.notRecorded)
      const sourceName = this.nameByItsWork(input.sessionId)
      const at = this.now()
      const forNextStart = !this.runsNow(offer.destination)
      const destinationName = named?.title ?? this.whatToCallTheConversation(offer.destination)
      recorded = await recordMovedRequest(
        this.deps.store,
        input.sessionId,
        input.requestId,
        offer,
        sourceName,
        handed.paths,
        whoDidIt(by),
        at,
        {
          forNextStart,
          destinationTitle: destinationName,
          archived: this.archived,
          commands: this.movedRequests,
          // As the rows commit: each running conversation's counter moves past its rows, and they
          // are shown.
          onRecorded: (entries) => {
            for (const entry of entries) {
              const session = this.slots.get(entry.sessionId)?.session
              if (session != null) session.ordinal = Math.max(session.ordinal, entry.ordinal + 1)
              // A stopped source or destination is drawn from these rows too.
              this.showWhatIsDown(entry, () => {
                if (session != null) this.emitOurs(session, entry)
                else this.showTheWindowsLookingAt(entry.sessionId, entry)
              })
            }
          },
        },
      )
    } catch {
      return { outcome: 'refused', reason: MOVE_WORDS.notRecorded }
    }
    if (recorded.removedFromTheArchive) this.publishArchiveRestoration([offer.destination])
    if (recorded.queued !== null) {
      const queued = recorded.queued
      // Delivered as it was recorded: words kept for the next start start it, even while a stopping
      // conversation still holds its slot.
      const session =
        queued.forItsNextStart === true ? null : this.slots.get(offer.destination)?.session
      if (session != null) {
        if (!session.mailbox.some((one) => one.id === queued.messageId))
          session.mailbox.push({
            id: queued.messageId!,
            kind: 'work',
            text: queued.text,
            attachments: queued.attachments ?? [],
            since: this.now(),
            authorship: { movedFrom: queued.movedFrom },
            origin: THE_PERSON_AT_A_WINDOW,
          })
        this.publishStateIfChanged(session)
        this.flushQueued(session)
      } else {
        void this.deliverWhenItRuns(
          offer.destination,
          original.event.text,
          by,
          handed.paths,
          null,
          async (to) => {
            if (to !== offer.destination) throw new Error(MOVE_WORDS.unavailable)
            const running = this.slots.get(to)?.session
            if (running != null) this.flushQueued(running)
          },
        ).catch((error: unknown) =>
          console.warn(`A moved request is waiting to send: ${errorMessage(error)}`),
        )
      }
    }
    this.theWorldMoved('work')
    return recorded.decision
  }

  respondUserInput(
    sessionId: string,
    requestId: string,
    response: UserInputResponse,
    by: Caller,
  ): Promise<ProviderAnswerAck> {
    return this.providerAnswers.respondUserInput(sessionId, requestId, response, by)
  }

  /**
   * ⚑ **D-017 · R6 — a person answers a question this app asked**, whatever state its asker is in.
   *
   * ⚑ **Authorised by who it is for, never by who owns the asker**: a question asked of a person or
   * passed up to one (or escalated) is any person's to answer ({@link aPersonsSince}); one asked of
   * another conversation is answered here only in the window that holds the asker, as its card is.
   * ⚑ **Admitted by the ledger** ({@link admitAnswer}): one already answered or taken back is
   * refused in this app's own words ({@link A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION}), never the
   * provider's — ⚑ and one answered in this run whose decision has not landed yet is refused the
   * same way ({@link answeredInThisRun}). ⚑ **Then the decision is written into the asker's ledger,
   * which closes it, and the answer is delivered** ({@link deliverAnswer}) — held in that ledger
   * first when the asker is not running, and the asker started, owned by this window (R5).
   * ⚑ `taken` carries a `reason` when that start did not happen: the answer is kept for the next.
   */
  private async aPersonAnswersAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    asked: TheWordsOfAQuestion,
    response: UserInputResponse,
    by: Caller,
  ): Promise<AnswerAck> {
    if (asked.move !== undefined) response = { kind: 'answer', answers: { answer: DO_IT_HERE } }
    const request = [...this.deps.store.routedRequestsOf(askedBy)]
      .reverse()
      .find((one) => one.requestId === requestId)
    if (request === undefined) {
      return { outcome: 'refused', reason: NO_SUCH_QUESTION_TO_ANSWER, stillOpen: false }
    }
    const slot = this.slots.get(askedBy)
    const aPersons = aPersonsSince(request) !== null
    const inTheirWindow =
      slot !== undefined &&
      ((aPersonTypedIt(by) && (by as RuntimeEventSink).aPersonIsBehindIt === true) ||
        mayAnswerAsAHuman(slot, by))
    if (!aPersonIsAsking(by) || (!aPersons && !inTheirWindow)) {
      return {
        outcome: 'refused',
        reason: NOT_A_PERSONS_TO_ANSWER_HERE,
        stillOpen: REQUEST_IS_OPEN[request.state],
      }
    }
    const answeredAlready = this.answeredInThisRun.get(aQuestionKey(askedBy, requestId))
    if (answeredAlready !== undefined) {
      return {
        outcome: 'refused',
        reason: A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION[answeredAlready],
        stillOpen: false,
      }
    }
    if (admitAnswer(request) !== null) {
      return {
        outcome: 'refused',
        reason:
          request.state === 'open'
            ? NO_SUCH_QUESTION_TO_ANSWER
            : A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION[request.state],
        stillOpen: false,
      }
    }
    const parts = new Set(response.kind === 'answer' ? Object.keys(response.answers) : asked.parts)
    const missing = asked.parts.filter((part) => !parts.has(part))
    if (response.kind === 'answer' && missing.length > 0) {
      // ⚑ **`stillOpen: true`** — nothing was written and the same question is still waiting.
      return {
        outcome: 'refused',
        reason: `no answer was given for ${missing.join(', ')}`,
        stillOpen: true,
      }
    }
    const decided = await this.decideAQuestionThisAppAsked(
      askedBy,
      requestId,
      response.kind === 'answer' ? 'answered' : 'rejected',
      // 🔴 **477** — the escalation chain's last step, and now the ledger says a person took it.
      by,
      asked.move,
    )
    if (!decided) {
      return { outcome: 'refused', reason: MOVE_WORDS.ended, stillOpen: false }
    }
    // 🔴 **619 · a STRING is one answer, never its characters** — `UserInputResponse.answers` is
    // `Record<string, string | string[]>`, and a single-select card sends the string.
    const said =
      response.kind === 'answer'
        ? Object.entries(response.answers).map(([part, answer]) => ({
            part,
            answer: typeof answer === 'string' ? [answer] : [...answer],
          }))
        : null
    // ⚑ **`null` for the answerer is a PERSON** — see {@link answerText}. ⚑ **D-017 · R1** — held
    // in the asker's ledger in this same stretch when it is not running, then delivered.
    // ⛔ **It asks no stop of the asker's running turn**, where an agent's answer does by default:
    // every press of a person's says what it does before it is pressed, and the card's Send says
    // nothing of a stop — while Stop, beside it in the same window, asks one in its own words.
    const delivered = this.deliverAnswer(asked, requestId, null, said, null, theSurfaceAsking(by))
    this.theWorldMoved('work')
    const { kept } = await delivered
    return kept === null ? { outcome: 'taken' } : { outcome: 'taken', reason: kept }
  }

  /**
   * ⚑ **D-017 · R6 — the decision on a question this app asked, written into its asker's ledger**
   * whatever state the asker is in — and remembered until the row is down
   * ({@link answeredInThisRun}), so a second answer meets it however soon it comes.
   */
  private async decideAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    outcome: 'answered' | 'rejected',
    by: Caller,
    move?: MoveOffer,
  ): Promise<boolean> {
    const key = aQuestionKey(askedBy, requestId)
    this.answeredInThisRun.set(key, outcome)
    try {
      const slot = this.slots.get(askedBy)
      // The asker's start holds its next ordinal; the decision waits for it to arrive (card 197).
      if (slot !== undefined && slot.session === null) await slot.arrived
      const actor = whoDidIt(by)
      const shows = this.writeRecord(askedBy, 'events', () => {
        if (move !== undefined) {
          if (previousMoveDecision(this.deps.store, askedBy, move) !== null) return null
          return moveOfferDecisions(this.deps.store, askedBy, requestId, move, actor).map((event) =>
            this.appendInTheTransaction(askedBy, event),
          )
        }
        return [
          this.appendInTheTransaction(askedBy, {
            type: 'user_decision',
            requestId,
            outcome,
            by: actor,
          }),
        ]
      })
      if (shows === null) return false
      for (const show of shows) show()
      return true
    } finally {
      this.answeredInThisRun.delete(key)
    }
  }

  private recordPlanPhase(session: HostedSession): void {
    return this.providerAnswers.recordPlanPhase(session)
  }

  interrupt(sessionId: string, by: Caller): Promise<void> {
    return this.stopAsks.interrupt(sessionId, by)
  }

  private interruptLiveSession(
    session: HostedSession,
    by: Caller,
    refusalPrefix = '',
  ): Promise<void> {
    return this.stopAsks.interruptLiveSession(session, by, refusalPrefix)
  }

  private sayWhenTheStopGoesUnanswered(
    session: HostedSession,
    stopping: Promise<void>,
    by: Caller,
  ): void {
    return this.stopAsks.sayWhenTheStopGoesUnanswered(session, stopping, by)
  }

  private askTheWorkToStop(session: HostedSession, by: Caller, reason?: string): Promise<void> {
    return this.stopAsks.askTheWorkToStop(session, by, reason)
  }

  private nonPersonStopRefusal(session: HostedSession, by: Caller) {
    return this.stopAsks.nonPersonStopRefusal(session, by)
  }

  private explicitNoticeFromItsLastTurn(id: string): ExplicitStopNotice | null {
    const carried = this.stopNoticesForTheReopen.get(id)
    if (carried !== undefined) {
      this.stopNoticesForTheReopen.delete(id)
      return carried
    }
    return this.stopAsks.explicitNoticeFromItsLastTurn(id)
  }

  interruptAgent(id: string, by: Caller, reason?: string): Promise<InterruptOutcome> {
    return this.stopAsks.interruptAgent(id, by, reason)
  }

  private readonly compactionRequests = new CompactionRequests(() => this.deps, {
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    slots: () => this.slots,
    stopsOnTheirWay: () => this.stopsOnTheirWay,
    aTurnIsHandedOver: (session, whose, askedForTheStop, nothingRuns) =>
      this.aTurnIsHandedOver(session, whose, askedForTheStop, nothingRuns),
    assertSignInCurrent: (session, verb) => this.assertSignInCurrent(session, verb),
    ensureRunning: (sessionId, window) => this.ensureRunning(sessionId, window),
    flushQueued: (session) => this.flushQueued(session),
    itIsAService: (conversation) => this.itIsAService(conversation),
    keptStopped: (sessionId) => this.keptStopped(sessionId),
    publishOurs: (session, event) => this.publishOurs(session, event),
    runsNow: (sessionId) => this.runsNow(sessionId),
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    wordsThisAppHolds: (sessionId, text, facts, kind, id, left) =>
      this.wordsThisAppHolds(sessionId, text, facts, kind, id, left),
    writeWhileNothingRunsIt: (sessionId, row) => this.writeWhileNothingRunsIt(sessionId, row),
    compactConversation: (input) => this.compactConversation(input),
  })

  compactForAPerson(sessionId: string): Promise<void> {
    return this.compactionRequests.compactForAPerson(sessionId)
  }

  compactConversation(input: CompactConversationInput): Promise<CompactConversationOutcome> {
    return this.compactionRequests.compactConversation(input)
  }

  private compactBeforeTheNextInput(session: HostedSession): void {
    return this.compactionRequests.compactBeforeTheNextInput(session)
  }

  private takeQueuedCompaction(
    session: HostedSession,
    afterRepair = false,
    request?: CompactionRequest | null,
  ): void {
    return this.compactionRequests.takeQueuedCompaction(session, afterRepair, request)
  }

  private requestNativeCompaction(
    session: HostedSession,
    requestedBy: CompactionRequest,
    run: () => Promise<CompactResult>,
    typedHandover?: { whose: WhoseTurnItIs; askedForTheStop: boolean },
  ): Promise<CompactResult> {
    return this.compactionRequests.requestNativeCompaction(session, requestedBy, run, typedHandover)
  }

  private tellItWhatCompactedIt(session: HostedSession, request: CompactionRequest): void {
    return this.compactionRequests.tellItWhatCompactedIt(session, request)
  }

  private noteHeldNoticesSent(session: HostedSession, notices: readonly QueuedMessage[]): void {
    for (const notice of notices) {
      const index = session.noticesForItsNextInput.indexOf(notice)
      if (index < 0) continue
      try {
        this.publishOurs(session, {
          type: 'message_unqueued',
          messageId: notice.id,
          reason: 'sent',
          text: notice.text,
          ...notice.authorship,
        })
        session.noticesForItsNextInput.splice(index, 1)
      } catch (error) {
        console.warn(
          `runtime host could not record a sent compaction notice for ${session.id}: ${errorMessage(error)}`,
        )
      }
    }
  }

  private mayInterrupt(sessionId: string): boolean {
    return this.slots.has(sessionId) || this.deps.store.recordedOne(sessionId) !== null
  }

  /**
   * ⚑ **F084 · what a conversation still has running in the background** — the level
   * {@link stateOf} reads, each row named as the state names it ({@link backgroundWhat}), so an
   * answer and the state beside it never call one row two things.
   *
   * ⚠️ **A stop leaves this running, on both providers, and it is read after one for that reason.**
   * Codex: a stop ends the commands its turn started (`CodexSessionHandle.endWhatTheTurnStarted`)
   * before the turn's ending is written, so what is left is what earlier turns left running — and,
   * after a stop that only made way for words, what this turn moved on from. Claude: the CLI ends
   * the Bash a turn is waiting on and leaves one it sent to the background, measured. ⚠️ A
   * conversation this app is not running, or one on its way out, has none here, as it has none in
   * {@link stateOf}: a close is taking it down.
   */
  private whatStillRunsIn(sessionId: string): string[] {
    const slot = this.slots.get(sessionId)
    if (slot === undefined || onItsWayOut(slot)) return []
    return (slot.session?.background.running ?? []).map((row) => backgroundWhat(row).text)
  }

  stopBackgroundWork(sessionId: string, id: string, _by: Caller): Promise<boolean> {
    return this.stopAsks.stopBackgroundWork(sessionId, id, _by)
  }

  noteUserCommand(
    sessionId: string,
    command: UserCommandEvent['command'],
    by: Caller,
    target?: string,
  ): void {
    return this.stopAsks.noteUserCommand(sessionId, command, by, target)
  }

  private readonly providerCredentials = new ProviderCredentials(() => this.deps, {
    slots: () => this.slots,
    launches: () => this.launches,
    modelCatalogues: () => this.modelCatalogues,
    providerLimitFacts: () => this.providerLimitFacts,
    homeCopyJobs: () => this.homeCopyJobs,
    rejectedMachineLogins: () => this.rejectedMachineLogins,
    now: () => this.now(),
    providersMoved: (message) => this.providersMoved(message),
    forgetTheUsage: (provider) => this.forgetTheUsage(provider),
    publishProviderLimitFactsSoon: () => this.publishProviderLimitFactsSoon(),
    letTheWakeUpsWaitingForItsKeyGo: (provider) => this.letTheWakeUpsWaitingForItsKeyGo(provider),
    aKeyIsSaved: (provider) => this.aKeyIsSaved(provider),
    logAuthDiagnostic: (verb, provider, error) => this.logAuthDiagnostic(verb, provider, error),
    rememberHomeLaunch: (provider, profileId, launch) =>
      this.rememberHomeLaunch(provider, profileId, launch),
    readsAnOlderLogin: (session) => this.readsAnOlderLogin(session),
    withProviderLaunch: (what, run) => this.withProviderLaunch(what, run),
  })
  /**
   * Sign-ins a provider refused, by provider and the login refused: one per provider where its
   * policy names no login a home holds, else one per login ({@link refusedLoginOfSession}).
   */
  private readonly rejectedMachineLogins = new Map<string, object>()

  private refusedLoginOfSession(session: HostedSession): string | null {
    return this.providerCredentials.refusedLoginOfSession(session)
  }

  private refusedLoginOfProfile(provider: Provider, profileId: string): string | null {
    return this.providerCredentials.refusedLoginOfProfile(provider, profileId)
  }

  private forgetARefusedLogin(key: string | null, provider: Provider): boolean {
    return this.providerCredentials.forgetARefusedLogin(key, provider)
  }

  apiKeyStatus(provider: Provider): Promise<ApiKeyStatus> {
    return this.providerCredentials.apiKeyStatus(provider)
  }

  private noteWhatATurnSaysOfTheKey(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void {
    return this.providerCredentials.noteWhatATurnSaysOfTheKey(session, event)
  }

  setApiKey(provider: Provider, key: string): Promise<ApiKeyChanged> {
    return this.providerCredentials.setApiKey(provider, key)
  }

  removeApiKey(provider: Provider): Promise<ApiKeyChanged> {
    return this.providerCredentials.removeApiKey(provider)
  }

  checkApiKey(provider: Provider): Promise<ApiKeyCheck> {
    return this.providerCredentials.checkApiKey(provider)
  }

  providerVersions(): Promise<Readonly<Record<Provider, ProviderVersion>>> {
    return this.providerCredentials.providerVersions()
  }

  keptRules(): Promise<KeptRules> {
    return this.providerCredentials.keptRules()
  }

  removeKeptRule(input: { provider: Provider; file: string; kept: string }): KeptRuleRemoved {
    return this.providerCredentials.removeKeptRule(input)
  }

  providerSetup(): Readonly<Record<Provider, ProviderSetup | null>> {
    return this.providerCredentials.providerSetup()
  }

  private renewalNotice(provider: Provider, renewed: boolean): { readonly loginRenewed?: string } {
    return this.providerCredentials.renewalNotice(provider, renewed)
  }

  private readonly usageReadings = new ProviderUsage(() => this.deps, {
    slots: () => this.slots,
    identityKnown: () => this.identityKnown,
    now: () => this.now(),
    providersMoved: (message) => this.providersMoved(message),
  })

  providerUsage(): Readonly<Record<Provider, readonly ProviderUsageReading[]>> {
    return this.usageReadings.providerUsage()
  }

  private usageInUse(): Record<Provider, ReadingInUse[]> {
    return this.usageReadings.usageInUse()
  }

  providerResources(): Promise<Readonly<Record<Provider, ProviderResources>>> {
    return this.usageReadings.providerResources()
  }

  private takeTheUsage(session: HostedSession, event: ProviderUsageEvent): void {
    return this.usageReadings.takeTheUsage(session, event)
  }

  private noteTheWindowsSeen(provider: Provider, event: ProviderUsageEvent): void {
    return this.usageReadings.noteTheWindowsSeen(provider, event)
  }

  private keepAWindowFirstSeen(): void {
    return this.usageReadings.keepAWindowFirstSeen()
  }

  private takeTheKnownAccount(): void {
    return this.usageReadings.takeTheKnownAccount()
  }

  usageWindowsSeen(): Readonly<Record<Provider, readonly UsageWindowSeen[]>> {
    return this.usageReadings.usageWindowsSeen()
  }

  private takeTheKeptUsage(): void {
    return this.usageReadings.takeTheKeptUsage()
  }

  private keepTheUsage(): void {
    return this.usageReadings.keepTheUsage()
  }

  private providerLoginChanged(provider: Provider, profileId?: string): void {
    return this.providerCredentials.providerLoginChanged(provider, profileId)
  }

  providerSetupCompleted(provider: Provider, kind: 'install' | 'signIn' = 'signIn'): void {
    return this.providerCredentials.providerSetupCompleted(provider, kind)
  }

  /**
   * ⚑ **This life's usage is an older login's, and is not kept**: what it runs on changed after it
   * launched — in this app ({@link providerLoginChanged}) or, F096, on the Mac
   * ({@link aSignInChanged}) — or its own turn gate found its sign-in moved on
   * ({@link HostedSession.itsSignInMovedOn}). ⛔ Without the second and third, a turn still running
   * on the account before would put that account's figures back the moment they were forgotten.
   */
  private readsAnOlderLogin(session: HostedSession): boolean {
    return session.runsOnAnOlderLogin === true || session.itsSignInMovedOn === true
  }

  private doubtTheUsage(provider: Provider): void {
    return this.usageReadings.doubtTheUsage(provider)
  }

  private forgetTheUsage(provider: Provider): void {
    return this.usageReadings.forgetTheUsage(provider)
  }

  /** ⚑ {@link RuntimeHostDeps.providersMoved}, warned rather than thrown. */
  private providersMoved(message: ProvidersChangedMessage): void {
    try {
      this.deps.providersMoved?.(message)
    } catch (error) {
      console.warn(
        `runtime host could not tell the windows a provider fact moved: ${errorMessage(error)}`,
      )
    }
  }

  /** A native operation stays owned even if its conversation or cached reading is removed. */
  private async withProviderLaunch<T>(what: string, run: () => T | Promise<T>): Promise<T> {
    const launch = this.launches.open(what)
    const work = (async () => {
      launch.signal.throwIfAborted()
      return await run()
    })()
    this.launches.finish(launch, work)
    return await work
  }

  checkProviderAuth(provider: Provider, profileId: string, probe = false): Promise<AuthState> {
    return this.providerCredentials.checkProviderAuth(provider, profileId, probe)
  }

  private readonly homeCopies = new Map<
    Provider,
    Map<
      string,
      ProviderHomesReprovision['profiles'][number] & {
        newerOnly?: true
        stillWanted?: () => boolean
      }
    >
  >()
  private readonly homeCopyJobs = new Map<string, Promise<void>>()
  private readonly homeCopyRestarts = new Map<string, Promise<void>>()
  private readonly homeCopyBarriers = new Map<
    string,
    { ready: Promise<boolean>; release(replaced: boolean): void }
  >()
  private readonly homeLaunches = new Map<
    Launch,
    { provider: Provider; profileId: string; uncertain?: boolean }
  >()
  private readonly homeCopyWaitingLaunches = new Set<Launch>()

  private readonly homeLaunchesAndSignIns = new HomeLaunchesAndSignIns(() => this.deps, {
    homeLaunches: () => this.homeLaunches,
    homeCopyWaitingLaunches: () => this.homeCopyWaitingLaunches,
    homeCopyBarriers: () => this.homeCopyBarriers,
    homeCopies: () => this.homeCopies,
    homeCopyRestarts: () => this.homeCopyRestarts,
    homeCopyJobs: () => this.homeCopyJobs,
    slots: () => this.slots,
    signInStops: () => this.signInStops,
    launches: () => this.launches,
    aKeyIsSaved: (provider) => this.aKeyIsSaved(provider),
    profiles: (provider) => this.profiles(provider),
    aTurnRunsIn: (session) => this.aTurnRunsIn(session),
    whatAReopenWaitsFor: (session) => this.whatAReopenWaitsFor(session),
    close: (sessionId, by) => this.close(sessionId, by),
    keptStopped: (sessionId) => this.keptStopped(sessionId),
    resumeSession: (sessionId, sink, launchKey, because, page) =>
      this.resumeSession(sessionId, sink, launchKey, because, page),
    providerLoginChanged: (provider, profileId) => this.providerLoginChanged(provider, profileId),
    forgetModels: (provider) => this.forgetModels(provider),
    runSignIn: (ops, provider, profileId, key, port, credential) =>
      this.runSignIn(ops, provider, profileId, key, port, credential),
  })

  private rememberHomeLaunch(provider: Provider, profileId: string, launch: Launch): void {
    return this.homeLaunchesAndSignIns.rememberHomeLaunch(provider, profileId, launch)
  }

  private queueANewerHomeCopy(
    provider: Provider,
    profileId: string,
    /** A real-401 requester may replace a refused copy once siblings are idle. */
    stillWanted?: () => boolean,
  ): boolean {
    return this.homeLaunchesAndSignIns.queueANewerHomeCopy(provider, profileId, stillWanted)
  }

  reprovisionProviderHomes(
    provider: Provider,
    statusOnly = false,
  ): Promise<ProviderHomesReprovision> {
    return this.homeLaunchesAndSignIns.reprovisionProviderHomes(provider, statusOnly)
  }

  private copyHomeWhenIdle(provider: Provider, profileId: string): Promise<void> {
    return this.homeLaunchesAndSignIns.copyHomeWhenIdle(provider, profileId)
  }

  reprovisionProviderAuth(
    provider: Provider,
    profileId: string,
    newerOnly?: true,
    stillWanted?: () => boolean,
  ): Promise<ReprovisionOutcome> {
    return this.homeLaunchesAndSignIns.reprovisionProviderAuth(
      provider,
      profileId,
      newerOnly,
      stillWanted,
    )
  }

  private startedAfterARefusedCopy(
    provider: Provider,
    profileId: string | null,
    launch: () => Promise<SessionHandle>,
    stillWanted: () => boolean,
  ): Promise<SessionHandle> {
    return this.homeLaunchesAndSignIns.startedAfterARefusedCopy(
      provider,
      profileId,
      launch,
      stillWanted,
    )
  }

  private sayingARefusedCopyIsReplaced(session: HostedSession, event: RuntimeEvent): RuntimeEvent {
    return this.homeLaunchesAndSignIns.sayingARefusedCopyIsReplaced(session, event)
  }

  private theCopyHeldNow(session: HostedSession): unknown | null {
    return this.homeLaunchesAndSignIns.theCopyHeldNow(session)
  }

  private replaceARefusedCopy(
    provider: Provider,
    profileId: string,
    refused: 'at a start' | 'in a turn',
    copy: unknown,
    stillWanted: () => boolean,
  ): Promise<boolean> {
    return this.homeLaunchesAndSignIns.replaceARefusedCopy(
      provider,
      profileId,
      refused,
      copy,
      stillWanted,
    )
  }

  signInProvider(provider: Provider, profileId: string): Promise<ProviderSignInResult> {
    return this.homeLaunchesAndSignIns.signInProvider(provider, profileId)
  }

  private readonly teardown = new Teardown(() => this.deps, {
    homeLaunches: () => this.homeLaunches,
    launches: () => this.launches,
    signIns: () => this.signIns,
    slots: () => this.slots,
    closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
    quitRecorded: () => this.quitRecorded,
    aPersonEndedItsWait: (conversation) => this.aPersonEndedItsWait(conversation),
    forgetARefusedLogin: (key, provider) => this.forgetARefusedLogin(key, provider),
    forgetModels: (provider) => this.forgetModels(provider),
    nonPersonStopRefusal: (session, by) => this.nonPersonStopRefusal(session, by),
    refusedLoginOfProfile: (provider, profileId) => this.refusedLoginOfProfile(provider, profileId),
    runFinalize: (session, ending) => this.runFinalize(session, ending),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    theWorldMoved: (what) => this.theWorldMoved(what),
    settledWithin: (promise, ms) => settledWithin(promise, ms),
  })

  private runSignIn(
    ops: ProviderAuthOps,
    provider: Provider,
    profileId: string,
    key: string,
    port: ResourceClaim,
    credential: ResourceClaim,
  ): Promise<ProviderSignInResult> {
    return this.teardown.runSignIn(ops, provider, profileId, key, port, credential)
  }

  cancelProviderSignIn(provider: Provider, profileId: string): Promise<void> {
    return this.teardown.cancelProviderSignIn(provider, profileId)
  }

  private boundedCancel(signIn: ProviderSignIn, launch?: Launch): Promise<void> {
    return this.teardown.boundedCancel(signIn, launch)
  }

  private logAuthDiagnostic(
    verb: string,
    provider: Provider,
    error: unknown,
  ): Record<never, never> {
    return this.teardown.logAuthDiagnostic(verb, provider, error)
  }

  close(sessionId: string, by: Caller): Promise<void> {
    return this.teardown.close(sessionId, by)
  }

  private settleTeardown(sessionId: string, untilGone = false): Promise<void> {
    return this.teardown.settleTeardown(sessionId, untilGone)
  }

  private settleTheLastLaunch(sessionId: string, untilGone: boolean): Promise<void> {
    return this.teardown.settleTheLastLaunch(sessionId, untilGone)
  }

  private stopProvider(session: HostedSession): Promise<boolean> {
    return this.teardown.stopProvider(session)
  }

  private terminationOf(
    handle: SessionHandle,
    teardown: Promise<void>,
    launch?: Launch,
  ): Promise<void> {
    return this.teardown.terminationOf(handle, teardown, launch)
  }

  private rejectedConnectionTermination(error: unknown, launch: Launch): Promise<void> | undefined {
    return this.teardown.rejectedConnectionTermination(error, launch)
  }

  private finalize(session: HostedSession, ending: SessionEnding): Promise<void> {
    return this.teardown.finalize(session, ending)
  }

  /** How a conversation's life ends on its row, as awaited commands; the store is read when used. */
  private readonly sessionLives: SessionLives = asyncSessionLives(() => this.deps.store)

  private readonly finalizeAndArchive = new FinalizeAndArchive(() => this.deps, {
    archived: () => this.archived,
    bringingBack: () => this.bringingBack,
    heldAtAStop: () => this.heldAtAStop,
    launches: () => this.launches,
    linkAnswers: () => this.linkAnswers,
    owedAsLastRead: () => this.owedAsLastRead,
    reopeningForApprovedTools: () => this.reopeningForApprovedTools,
    reopeningForWhatWaited: () => this.reopeningForWhatWaited,
    settingAside: () => this.settingAside,
    signInReopens: () => this.signInReopens,
    signInRestarts: () => this.signInRestarts,
    signInStops: () => this.signInStops,
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    waitAsLastRead: () => this.waitAsLastRead,
    workOutAsLastRead: () => this.workOutAsLastRead,
    announceTheWorkItHolds: (sessionId) => this.announceTheWorkItHolds(sessionId),
    armItsWakeUp: (conversation, lastLifeEnded, earlierWordsEndBecause, lastKnown, itsLedgerSays) =>
      this.armItsWakeUp(
        conversation,
        lastLifeEnded,
        earlierWordsEndBecause,
        lastKnown,
        itsLedgerSays,
      ),
    armItsWakeUpAtItsStop: (session) => this.armItsWakeUpAtItsStop(session),
    close: (sessionId, by) => this.close(sessionId, by),
    copyHomeWhenIdle: (provider, profileId) => this.copyHomeWhenIdle(provider, profileId),
    ensureRunning: (sessionId, window) => this.ensureRunning(sessionId, window),
    forgetItsWakeUp: (conversation) => this.forgetItsWakeUp(conversation),
    handOnWhatItHeld: (session) => this.handOnWhatItHeld(session),
    moveTheListing: () => this.moveTheListing(),
    moveThePersons: () => this.moveThePersons(),
    now: () => this.now(),
    recordItsMissingSessionWake: (conversation) => this.recordItsMissingSessionWake(conversation),
    recordCommand: (session, command, table) => this.recordCommand(session, command, table),
    sessionLives: () => this.sessionLives,
    settleTheNoticesFor: (session) => this.settleTheNoticesFor(session),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    stopProvider: (session) => this.stopProvider(session),
    theWorldMoved: (what) => this.theWorldMoved(what),
    announceStarredRecordsChanged: (ids) => this.libraryImport.announceStarredRecordsChanged(ids),
    stopTheTree: (tree) => this.stopTheTree(tree),
    aLaunchThatWroteNothing: (session, ending) => this.aLaunchThatWroteNothing(session, ending),
  })

  /**
   * The id a launch asked for, when nothing can have been written under it: its provider never
   * named the conversation and no turn of this life went in, and the CLI writes nothing before a
   * message reaches it. `null` after a close that timed out or a stream that failed, which keep the
   * id, as a launch the app was killed under does: no finalize runs for it.
   */
  private aLaunchThatWroteNothing(session: HostedSession, ending: SessionEnding): string | null {
    if (ending === 'close-timeout' || ending === 'stream-failed') return null
    const asked = session.handle.launchedAs ?? null
    if (asked === null || session.handle.ref !== null || this.aTurnWentIn.has(session)) return null
    return asked
  }

  private runFinalize(session: HostedSession, ending: SessionEnding): Promise<void> {
    return this.finalizeAndArchive.runFinalize(session, ending)
  }

  private startForWhatItHeld(session: HostedSession): Promise<void> {
    return this.finalizeAndArchive.startForWhatItHeld(session)
  }

  private keptStopped(sessionId: string): boolean {
    return this.finalizeAndArchive.keptStopped(sessionId)
  }

  archiveConversation(sessionId: string): Promise<ArchiveOutcome> {
    return this.finalizeAndArchive.archiveConversation(sessionId)
  }

  restoreConversation(sessionId: string): ArchiveOutcome {
    return this.finalizeAndArchive.restoreConversation(sessionId)
  }

  private publishArchiveRestoration(archived: readonly string[]): void {
    return this.finalizeAndArchive.publishArchiveRestoration(archived)
  }

  private restoreArchiveForNewWork(conversation: string): (() => void) | null {
    return this.finalizeAndArchive.restoreArchiveForNewWork(conversation)
  }

  private bringBackFromTheArchive(sessionId: string): BringingBack | null {
    return this.finalizeAndArchive.bringBackFromTheArchive(sessionId)
  }

  private putBackWhatAFailedStartBroughtBack(sessionId: string, back: BringingBack): void {
    return this.finalizeAndArchive.putBackWhatAFailedStartBroughtBack(sessionId, back)
  }

  private finishItsReturnFromTheArchive(sessionId: string): string | undefined {
    return this.finalizeAndArchive.finishItsReturnFromTheArchive(sessionId)
  }

  private carryOnAfterTheStop(
    conversations: readonly string[],
    earlierWordsEndBecause: string,
  ): void {
    return this.finalizeAndArchive.carryOnAfterTheStop(conversations, earlierWordsEndBecause)
  }

  private stopTheTree(tree: readonly string[]): Promise<void> {
    return this.finalizeAndArchive.stopTheTree(tree)
  }

  /**
   * What deleting a conversation would remove, for a person to tick before it does: its records
   * (with the helpers below it, whose rows hang off its own), each conversation's own provider files
   * in its agent's folder, and the memory notes Claude Code stamped as theirs. A helper is deleted
   * only with the conversation at the top of its tree.
   */
  deleteVerdict(sessionId: string): DeleteVerdict {
    const refused = (refusal: string): DeleteVerdict => ({ ok: false, refusal })
    if (this.deps.store.recordedOne(sessionId) === null) {
      return refused('There is no conversation by that name to delete.')
    }
    const name = (conversation: string): string => this.whatToCallTheConversation(conversation)
    const firstParent = this.deps.store.parentOf(sessionId)
    if (firstParent !== null) {
      let top = firstParent
      for (let parent = this.deps.store.parentOf(top); parent !== null;) {
        top = parent
        parent = this.deps.store.parentOf(top)
      }
      const topName = name(top)
      return refused(
        `${name(sessionId)} was started as a helper, so it is deleted only with ${topName}, the ` +
          `conversation at the top of its tree: delete ${topName}, or archive this one.`,
      )
    }
    const tree = this.deps.store.conversationTree(sessionId)
    const parts: DeletePart[] = []
    const helpers = tree
      .slice(1)
      .map((conversation) => ({ conversation, name: name(conversation) }))
    parts.push({
      id: 'records',
      kind: 'records',
      conversation: sessionId,
      says:
        `Its messages, pieces of work and the files kept for them, and its questions` +
        (helpers.length === 0
          ? '.'
          : `, with the same of the ${String(helpers.length)} helper${
              helpers.length === 1 ? '' : 's'
            } below it: ${helpers.map((helper) => helper.name).join(', ')}.`),
      paths: [],
      bytes: null,
    })
    const stays = ['Copies of what it sent to other conversations stay in theirs.']
    const cannot = [
      'The recovery copies in the data folder still hold its records until newer copies replace ' +
        'them; restoring one would bring those records back, but not the files a delete removes. ' +
        'A delete doesn’t remove them: each is a copy of all your conversations, so removing one ' +
        'would take every other conversation’s recovery point with it.',
    ]
    const providers = new Set<Provider>()
    for (const conversation of tree) {
      const row = this.deps.store.recordedOne(conversation)
      if (row === null) continue
      providers.add(row.provider)
      if (row.foundInUserHome) {
        stays.push(
          `${name(conversation)}’s transcript in your own ${PROVIDER_NAME[row.provider]} folder: ` +
            'BroCrew never changes your own folders.',
        )
        continue
      }
      const home = this.deps.providerHomePath(row.provider, row.profileId ?? DEFAULT_PROFILE_ID)
      const sessions = this.deps.store.providerSessionsOf(conversation)
      const files = providerFilesOf(row.provider, home, sessions)
      if (files.length > 0) {
        parts.push({
          id: `files:${conversation}`,
          kind: 'provider-files',
          conversation,
          says:
            `${name(conversation)}’s transcript and what ${PROVIDER_NAME[row.provider]} kept for it ` +
            `in its agent’s folder (${String(files.length)} item${files.length === 1 ? '' : 's'}).`,
          paths: files.map((file) => file.path),
          bytes: files.reduce((total, file) => total + file.bytes, 0),
        })
      }
      for (const note of memoryNotesOf(row.provider, home, sessions)) {
        parts.push({
          id: `note:${note.path}`,
          kind: 'memory-note',
          conversation,
          says:
            `A memory note ${name(conversation)} wrote: “${note.name}”` +
            (note.description === null ? '.' : ` — ${note.description}`),
          paths: [note.path],
          bytes: note.bytes,
        })
      }
    }
    for (const provider of providerSchema.options) {
      if (!providers.has(provider)) continue
      cannot.push(...providerDefinitions[provider].transcripts.whatDeletionLeaves())
    }
    if (parts.some((part) => part.kind === 'provider-files')) {
      stays.push(
        'A transcript you keep while deleting the records is found again as a conversation the ' +
          'next time BroCrew checks its agents’ folders.',
      )
    }
    const ends = [
      ...tree.flatMap((conversation) =>
        this.slots.has(conversation)
          ? [
              `${name(conversation)} is running: it is stopped first if the records or its ` +
                'transcript are ticked.',
            ]
          : [],
      ),
      ...this.questionsOthersAskedOf(sessionId).map(
        ({ asker, recipient }) =>
          `The question ${name(asker)} asked ${recipient === sessionId ? 'it' : name(recipient)} ends unanswered.`,
      ),
    ]
    return {
      ok: true,
      conversation: sessionId,
      name: name(sessionId),
      helpers,
      parts,
      ends,
      stays,
      cannot,
    }
  }

  /**
   * Deletes the parts of a conversation a person ticked, and nothing else. What would be writing
   * them is stopped and held stopped first: the whole tree for its records, each conversation whose
   * transcript goes for its files; a memory note, in a folder its agent shares, stops nothing. The
   * list is read again then, so what is removed is what is there once nothing runs. Files and notes
   * go first; the records go only when every ticked file went, so a file left behind can still be
   * found and deleted. The records' going ends the questions others asked it
   * ({@link QuestionRecipientEndedEvent}); a conversation whose records stay carries on as after
   * any stop. Each piece a conversation outside the tree holds below its work is first taken back,
   * as `by` takes work back, then goes with the records.
   */
  deleteConversation(
    sessionId: string,
    ticked: readonly string[],
    by: Caller,
  ): Promise<DeleteOutcome> {
    if (!ticked.includes('records')) return this.deleteSelectedParts(sessionId, ticked, by)
    let stopWaiting!: () => void
    const quitReachedProviderBound = new Promise<void>((resolve) => {
      stopWaiting = resolve
    })
    const deletion = this.deleteSelectedParts(sessionId, ticked, by, quitReachedProviderBound)
    this.recordDeletions.set(deletion, stopWaiting)
    const settled = () => this.recordDeletions.delete(deletion)
    void deletion.then(settled, settled)
    return deletion
  }

  private readonly recordDeletions = new Map<Promise<DeleteOutcome>, () => void>()

  /** Each piece held outside `tree` below its work waits out what a take-back waits out first. */
  private async untilWhatHangsBelowCanBeTakenBack(
    tree: readonly string[],
    by: Caller,
  ): Promise<void> {
    for (const piece of this.deps.store.piecesHeldOutsideBelow(tree)) {
      if (this.startupRepairs.size > 0) await this.settlePieceBeforeUse(piece)
      const waiting = this.theCopiesATakeBackWaitsFor(piece, by)
      if (waiting !== null) await waiting
    }
  }

  /**
   * Each open piece held outside `tree` below its work, ready for `by` to take back
   * ({@link aTakeBackReady}), deepest first; or, while one cannot be yet, what to wait for before
   * asking again: a holder still starting, a brief on its way, a start a question's copy waits on.
   * ⛔ It writes nothing, and any other refusal throws.
   */
  private whatHangsBelowReady(
    tree: readonly string[],
    by: Caller,
  ): { readonly ready: readonly TakeBackReady[] } | { readonly waits: () => Promise<unknown> } {
    const ready: TakeBackReady[] = []
    for (const piece of this.deps.store.piecesHeldOutsideBelow(tree)) {
      const one = this.aTakeBackReady(piece, by)
      if (one.ok) {
        ready.push(one)
        continue
      }
      const { rail } = one.outcome.refused
      if (
        rail === 'that-piece-was-already-answered' ||
        rail === 'that-piece-was-already-closed' ||
        rail === 'that-piece-was-already-taken-back'
      )
        continue
      const row = this.pieceNamed(piece)
      if (row !== null && rail === 'that-conversation-has-not-started')
        return { waits: () => this.settledForAPersonsWrite(row.owner) }
      if (row !== null && rail === 'that-work-is-being-sent')
        return { waits: () => this.slots.get(row.owner)?.session?.flushing ?? Promise.resolve() }
      const starts =
        row !== null && rail === 'a-conversation-with-its-questions-is-starting'
          ? this.untilTheCopiesCanBeEnded(row)
          : null
      if (starts !== null) return { waits: () => starts }
      throw new Error(`${row?.label ?? piece} below it could not be taken back: ${rail}`)
    }
    return { ready }
  }

  private async deleteSelectedParts(
    sessionId: string,
    ticked: readonly string[],
    by: Caller,
    quitReachedProviderBound?: Promise<void>,
  ): Promise<DeleteOutcome> {
    if (this.startupRepairs.size > 0) {
      for (const owner of this.deps.store.conversationTree(sessionId)) {
        await this.settleBeforeUse(owner)
      }
    }
    const listed = this.deleteVerdict(sessionId)
    if (!listed.ok) return { done: false, refusal: listed.refusal }
    if (ticked.length === 0) {
      return { done: false, refusal: 'Nothing was ticked, so nothing was deleted.' }
    }
    // ⛔ A service's conversation is named in the file as well as the database: one the file
    // cannot name for certain is not deleted.
    const service = ticked.includes('records') ? this.theServiceOf(listed.conversation) : null
    if (service === 'unknown') return { done: false, refusal: A_SERVICE_IT_MAY_BE }
    const changed: DeleteOutcome = {
      done: false,
      refusal: 'What this conversation holds changed since the list was read: read it again.',
    }
    if (!ticked.every((id) => listed.parts.some((part) => part.id === id))) return changed
    const tree = [listed.conversation, ...listed.helpers.map(({ conversation }) => conversation)]
    if (ticked.includes('records')) {
      try {
        this.normalPoolsInTree(tree)
      } catch (error) {
        return {
          done: false,
          refusal:
            errorMessage(error) ===
            'This conversation shares workers with another conversation. Archive it instead.'
              ? errorMessage(error)
              : 'Nothing was deleted: this app could not record which workers it was removing.',
        }
      }
    }
    if (tree.some((conversation) => this.settingAside.has(conversation))) {
      return { done: false, refusal: 'This conversation is already being archived or deleted.' }
    }
    const stopping = ticked.includes('records')
      ? tree
      : tree.filter((conversation) => ticked.includes(`files:${conversation}`))
    const settingAsideFor: SetAsideFor = ticked.includes('records') ? 'delete' : 'its-files'
    this.linkAnswers.invalidate()
    for (const conversation of stopping) this.settingAside.set(conversation, settingAsideFor)
    let recordsDeleted = false
    let normalPoolsMarked = false
    try {
      await this.stopTheTree(stopping)
      // Once quit has finished its bounded provider wait, a still-starting conversation keeps its records.
      const starts = stopping.flatMap((conversation) => this.startsInFlight.get(conversation) ?? [])
      const settled = Promise.allSettled(starts)
      const reachedBound =
        (await (starts.length && quitReachedProviderBound
          ? Promise.race([settled, quitReachedProviderBound])
          : settled)) === undefined
      const running = stopping.find(
        (id) => this.slots.has(id) || (reachedBound && this.startsInFlight.has(id)),
      )
      if (running !== undefined) {
        return {
          done: false,
          refusal:
            `${this.whatToCallTheConversation(running)} didn’t stop in time, so nothing was ` +
            'deleted. Try again in a moment.',
        }
      }
      const verdict = this.deleteVerdict(sessionId)
      if (!verdict.ok) return { done: false, refusal: verdict.refusal }
      const parts = new Map(verdict.parts.map((part) => [part.id, part]))
      const now = [verdict.conversation, ...verdict.helpers.map(({ conversation }) => conversation)]
      if (ticked.some((id) => !parts.has(id)) || now.join('\n') !== tree.join('\n')) return changed
      if (ticked.includes('records')) {
        try {
          const pools = this.normalPoolsInTree(tree)
          this.markNormalPoolsRemoving(pools)
          normalPoolsMarked = pools.length > 0
        } catch (error) {
          console.warn(`runtime host could not mark workers as going: ${errorMessage(error)}`)
          return {
            done: false,
            refusal:
              'Nothing was deleted: this app could not record which workers it was removing.',
          }
        }
      }
      if (service !== null) {
        try {
          this.theServiceConversationIs(service, sessionId, 'going')
        } catch (error) {
          console.warn(`runtime host could not mark ${sessionId} as going: ${errorMessage(error)}`)
          return { done: false, refusal: A_SERVICE_IT_STAYS }
        }
      }
      const removed: string[] = []
      const left: FileLeft[] = []
      for (const id of ticked) {
        const part = parts.get(id)
        if (part === undefined || part.kind === 'records') continue
        const row = this.deps.store.recordedOne(part.conversation)
        if (row === null) continue
        const home = this.deps.providerHomePath(row.provider, row.profileId ?? DEFAULT_PROFILE_ID)
        const leftHere = await removeFromHome(home, part.paths)
        left.push(...leftHere)
        if (leftHere.length === 0) removed.push(id)
      }
      if (!ticked.includes('records')) return { done: true, removed, left, recordsKept: null }
      if (left.length > 0) {
        if (service !== null) this.theServiceConversationIs(service, sessionId, 'kept')
        return {
          done: true,
          removed,
          left,
          recordsKept:
            'Its records are kept, so what was left can still be found and deleted: close what ' +
            'has it open, then delete again.',
        }
      }
      let wasStarred: boolean
      let deleted: TreeDeleted
      let showEndings: readonly (() => void)[]
      let givenFromOutside: readonly PieceAConversationGave[]
      let takenBackBelow: readonly { readonly ready: TakeBackReady; readonly show: () => void }[]
      try {
        for (;;) {
          await this.untilWhatHangsBelowCanBeTakenBack(tree, by)
          const result = this.deps.store.atomically(() => {
            const questions = this.questionsOthersAskedOf(sessionId)
            const settling = [...new Set(questions.map(({ asker }) => asker))].filter(
              (asker) => this.startupRepairs.has(asker) || this.slots.get(asker)?.session === null,
            )
            if (settling.length > 0) return { settling } as const
            const below = this.whatHangsBelowReady(tree, by)
            if ('waits' in below) return { waits: below.waits } as const

            const endings = questions.map(({ asker, requestId, recipient }) =>
              this.ledgerWrites.appendInTheTransaction(asker, {
                type: 'question_recipient_ended',
                requestId,
                recipient,
              }),
            )
            const starred = this.libraryImport.hasStarredRecord(tree)
            // Read in the stretch that deletes them: the open pieces it holds for a giver outside.
            const given = tree.flatMap((owner) =>
              this.deps.store
                .openPiecesOf(owner)
                .filter(
                  (piece): piece is PieceAConversationGave =>
                    piece.giver !== null && !tree.includes(piece.giver),
                ),
            )
            // Taken back in the transaction that deletes them, deepest first: a delete that fails
            // takes nothing back.
            const takenBack = below.ready.map((ready) => ({
              ready,
              show: this.writeTheTakeBack(ready),
            }))
            return {
              deleted: this.deps.store.deleteTheTree(tree),
              endings,
              starred,
              given,
              takenBack,
            } as const
          })
          if (result.deleted !== undefined) {
            deleted = result.deleted
            showEndings = result.endings
            wasStarred = result.starred
            givenFromOutside = result.given
            takenBackBelow = result.takenBack
            break
          }
          if (result.waits !== undefined) {
            const waited = result.waits().then(() => true)
            if (
              !(await (quitReachedProviderBound
                ? Promise.race([waited, quitReachedProviderBound.then(() => false)])
                : waited))
            )
              throw new Error('A conversation holding work below it did not settle before quit.')
            continue
          }

          // A starting asker has reserved its first ordinal. Read the questions again after it
          // settles, since it may have answered or withdrawn one while the delete was waiting.
          const settled = Promise.all(
            result.settling.map((asker) => this.settledForAPersonsWrite(asker)),
          )
          if (
            (await (quitReachedProviderBound
              ? Promise.race([settled, quitReachedProviderBound])
              : settled)) === undefined
          )
            throw new Error('A conversation that asked it a question did not settle before quit.')
        }
      } catch (error) {
        if (service !== null) this.theServiceConversationIs(service, sessionId, 'kept')
        console.warn(`runtime host could not delete ${sessionId}'s records: ${errorMessage(error)}`)
        return {
          done: true,
          removed,
          left,
          recordsKept:
            'BroCrew couldn’t delete its records, so they are as they were; something may have ' +
            'been added to this conversation since the list was read. Delete again to try once more.',
        }
      }
      recordsDeleted = true
      // Said at the commit: what follows can be slow, or throw.
      this.theWorldMoved('conversations')
      if (wasStarred) this.theWorldMoved('starred-conversations')
      this.theWorldMoved('work')
      if (service !== null) this.theServiceConversationIs(service, sessionId, 'gone')
      if (normalPoolsMarked) this.takeTheProfileExecution()
      // Forgotten at once, so a start planned for one of them finds nothing in the awaits below.
      const attemptsForgotten = this.forgetTheConversations(tree)
      removed.push('records')
      for (const show of showEndings) show()
      // Each piece taken back below it, once down: shown, then its holder told, as a take-back does.
      for (const { ready, show } of takenBackBelow) {
        const itsGiverStays = ready.piece.giver !== null && !tree.includes(ready.piece.giver)
        const tookBackTheMessage = this.afterTheTakeBackIsDown(ready, show, itsGiverStays)
        this.tellOfTheTakeBack(ready, tookBackTheMessage, undefined, itsGiverStays).catch((error) =>
          console.warn(
            `runtime host could not tell of ${ready.piece.label}: ${errorMessage(error)}`,
          ),
        )
      }
      // Each ends for its giver as a piece a person closed does.
      for (const piece of givenFromOutside) {
        this.takeBackWhatALaterFactMadeFalse(piece, 'taken-back-by-person')
        void this.tellItsGiverThePieceEnded(piece, 'closed', null, { who: 'a-person' })
      }
      const root = this.deps.resourcesRoot?.() ?? null
      if (root !== null) {
        // Asked again at each removal: a keep in the awaits between can name the same bytes again.
        for (const file of deleted.filesNoOneNames) {
          const path = join(root, file.sha256, file.name)
          left.push(...(await removeFromHome(root, [path], () => deleted.noOneNames(file))))
        }
      }
      try {
        this.archived.remove(tree)
        this.moveTheListing()
        this.moveThePersons()
      } catch (error) {
        console.warn(
          `runtime host could not take deleted conversations out of the archive: ${errorMessage(error)}`,
        )
      }
      await attemptsForgotten
      return { done: true, removed, left, recordsKept: null }
    } finally {
      this.linkAnswers.invalidate()
      if (normalPoolsMarked && !recordsDeleted) this.takeTheProfileExecution()
      for (const conversation of stopping) this.settingAside.delete(conversation)
      if (!recordsDeleted) this.carryOnAfterTheStop(stopping, NEWER_WORDS_AFTER_A_DELETE)
    }
  }

  /** The open questions conversations outside its tree routed to one in it, asked by this app. */
  private questionsOthersAskedOf(
    sessionId: string,
  ): readonly { readonly asker: string; readonly requestId: string; readonly recipient: string }[] {
    const tree = new Set(this.deps.store.conversationTree(sessionId))
    const open: { asker: string; requestId: string; recipient: string }[] = []
    for (const recipient of tree) {
      for (const request of this.deps.store.questionsRoutedTo(recipient)) {
        if (!REQUEST_IS_OPEN[request.state] || tree.has(request.askedBy)) continue
        if (request.went.is !== 'the-agent-the-asker-named' && request.went.is !== 'the-parent') {
          continue
        }
        const asked = this.deps.store.questionsRaisedIn(request.askedBy).get(request.requestId)
        if (asked?.raisedBy !== 'this-app') continue
        open.push({ asker: request.askedBy, requestId: request.requestId, recipient })
      }
    }
    return open
  }

  /**
   * Forgets what this host keeps about conversations that no longer exist: what it last read of
   * them, what it held for them, and every start it had planned for them. A start planned earlier
   * and waiting its turn finds its plan gone, and does nothing ({@link wakeForStoppedWork},
   * {@link doReopenOnARenewedSignIn}, {@link startToSendWhatItHeld}, {@link wakeItUp}).
   */
  private forgetTheConversations(ids: readonly string[]): Promise<void> {
    const gone = new Set(ids)
    const keptByConversation: readonly { delete(id: string): boolean }[] = [
      this.statesToAsk,
      this.stateSaid,
      this.waitAsLastRead,
      this.workOutAsLastRead,
      this.contextAsLastRead,
      this.heldAsLastRead,
      this.waitsOnTheAnswerOf,
      this.waitsOnTheWorkOf,
      this.owesTheAnswersOf,
      this.owedAsLastRead,
      this.heldAtAStop,
      this.providerFailedWith,
      this.replacedBy,
      this.bringingBack,
      // The starts planned for it: after a restart, for its jobs, on a renewed sign-in.
      this.startComingAfterTheRestart,
      this.notStalledAtTheLaunch,
      this.wakingForItsJobs,
      this.cutsThisLaunchContinues,
      this.sparedAtTheLaunch,
      this.watchingTheCut,
      this.limitWakesPlanned,
      this.cutHoldsTheFirstBatch,
      this.continuationLife,
      this.aReopenIsBeingDecidedFor,
      this.renewedForItsReopen,
      this.reopenedOnAReplacedCopy,
      this.reopeningForWhatWaited,
      this.stopNoticesForTheReopen,
      this.startingForADeliveryWithNoWindow,
      this.askAgainOnceItArrived,
      this.arrivals,
      // What its plans were made from, the words they held for its next start, and a start of
      // its own on its way.
      this.scheduleEvidence,
      this.wordsHeld,
      this.startsReserved,
      // The windows that had it open.
      this.lookingAtItsRecord,
    ]
    const attemptsForgotten = this.forgetTheirAttempts(ids)
    this.forgetTheirCuts(gone)
    this.invalidateProviderLimitFacts()
    for (const id of ids) {
      this.providerLimitFacts.forget(id)
      this.providerLimitLives.delete(id)
      this.moveTheListing()
      this.providerBlockSaid.delete(id)
      this.forgetItsWakeUp(id)
      this.conversationIdle.cancel(id)
      for (const kept of keptByConversation) kept.delete(id)
      this.routedTo?.delete(id)
    }
    for (const [old, now] of this.replacedBy) if (gone.has(now)) this.replacedBy.delete(old)
    this.refreshWorkerReadings()
    for (const askers of this.routedTo?.values() ?? []) for (const id of ids) askers.delete(id)
    for (const session of this.signInStops)
      if (gone.has(session.id)) this.signInStops.delete(session)
    return attemptsForgotten
  }

  /**
   * Every session that has a provider ref to resume from, for the resume flow to offer.
   *
   * ⚠️ **The one mapped field is the descent** (118), and it is mapped rather than passed through
   * because the wire and the store disagree about how to say "the provider did not tell us": the
   * row's `ChildDescent` leaves a field off, and a renderer must not have to check both shapes.
   * {@link libraryChild} is the library's own answer to that, reused so the two surfaces cannot
   * describe one conversation's parentage differently — which is the disagreement `116` §5 found.
   */
  resumableSessions(): ResumableSessionInfo[] {
    return this.theListing().resumable
  }

  /**
   * Both halves of the listing, composed once at the listing's version and shared by every caller
   * until anything it reads moves ({@link listingVersion}): a commit — another connection's
   * included, checked first — or a live fact. A composition that moved its own inputs is not kept.
   */
  private theListing(): NonNullable<RuntimeHost['listingKept']> {
    this.deps.store.checkCommitted()
    this.prepareInitialProviderLimitFacts()
    const kept = this.listingKept
    if (kept !== undefined && kept.at === this.listingVersion) return kept
    const at = this.listingVersion
    const { unread, asksUnread, stateOf, itsWork } = this.oneReadPerListing()
    const halves = {
      resumable: this.resumableHalf(stateOf, itsWork),
      unresumable: this.unresumableHalf(stateOf, itsWork),
    }
    // ⚑ A read it skipped may have failed only this once, so a listing that skipped one is said
    // once and composed again at the next ask.
    const complete = unread.count === 0 && unread.ledgersSkipped === 0 && asksUnread === 0
    const composed = { at, ...halves, complete }
    this.listingKept = this.listingVersion === at && complete ? composed : undefined
    return composed
  }

  private resumableHalf(
    stateOf: ReturnType<RuntimeHost['oneReadPerListing']>['stateOf'],
    itsWork: ReturnType<RuntimeHost['oneReadPerListing']>['itsWork'],
  ): ResumableSessionInfo[] {
    const shown = this.deps.store
      .resumable()
      .filter(({ sessionId }) => !this.archived.has(sessionId))
    return shown.map(({ reportedModel, reportedEffort, ...session }) => ({
      ...session,
      // ⚑ **D-042 · R5 — what its provider last reported running**, absent until it has said.
      ...(reportedModel === null
        ? {}
        : {
            reported: {
              model: reportedModel,
              ...(reportedEffort === null ? {} : { effort: reportedEffort }),
            },
          }),
      child: libraryChild(session.child ?? undefined),
      // 🔴 **The fact the rail did not have** (421) — see {@link runningStateOf}.
      running: this.runningStateOf(session.sessionId),
      ...this.workerFields(session.sessionId),
      // ⚑ **D-017b · what it is doing, in the one derivation** — see {@link oneReadPerListing}.
      state: stateOf(session.sessionId),
      ...this.providerBlockDisclosure(session.sessionId, session.provider),
      // ⚑ **D-016 · commit 7 · R2 — the work that names it** — see
      // {@link ResumableSessionInfo.named}. ⚑ A root owner's is two probes, and its pieces are read
      // as anyone's: remembered until its ledger grows, so a listing folds no ledger that has not
      // moved.
      ...itsWork(session.sessionId),
    }))
  }

  /**
   * The work that names a listed conversation ({@link workThatNames}), and its newest open piece
   * when that piece waits on purpose as its card says it — a question, a person's card or a child
   * of its own about it is said instead ({@link composeWhatEachPieceIsWaitingOn}) — with its status
   * line bounded as `update_work` bounds one. ⛔ Neither for a service's: it holds its callers'
   * pieces.
   */
  private whatTheListSaysOfItsWork(
    conversation: string,
    waiting: (id: string) => WhatAConversationIsWaitingOn,
  ): Pick<ResumableSessionInfo, 'named' | 'waitingOnPurpose' | 'namingTaskStatus'> {
    if (
      this.theServiceOf(conversation, () => this.windowRoutingReads.rootless(conversation)) !== null
    )
      return { named: null }
    const { named, namingTaskStatus, waitingOnPurpose } =
      this.windowRoutingReads.naming(conversation) ??
      this.deps.store.workThatNamesAndItsWait(conversation, undefined, undefined, true)
    const work = {
      named,
      ...(namingTaskStatus === undefined
        ? {}
        : {
            namingTaskStatus: namingTaskStatus.slice(
              0,
              headOf(namingTaskStatus, REPLY_SUMMARY_LIMIT),
            ),
          }),
    }
    if (waitingOnPurpose === null) return work
    // ⚑ Said only where the composition left it as its fold reads it: a more specific wait in its
    // place is what its card says.
    const [piece] = composeWhatEachPieceIsWaitingOn([waitingOnPurpose], waiting)
    const line = waitingOnPurpose.statusLine
    if (piece?.state !== waitingOnPurpose.state || line === null) return work
    return {
      ...work,
      waitingOnPurpose: {
        label: waitingOnPurpose.label,
        status: line.text.slice(0, headOf(line.text, REPLY_SUMMARY_LIMIT)),
        ...(line.on === undefined ? {} : { on: line.on }),
        ...this.theAgentAWaitIsOn(line.on, conversation, line.by),
      },
    }
  }

  /**
   * What to call the agent a wait on an agent names: the conversation holding the piece, or the
   * one the question went to — a question its holder or the one that set the line raised, where
   * the wait was admitted from ({@link whatAWaitIsOn}). ⚑ Nothing for any other wait, or one it
   * cannot name.
   */
  private theAgentAWaitIsOn(
    on: WaitOn | undefined,
    holder: string,
    setBy: string,
  ): { readonly agentName?: string } {
    if (on?.kind !== 'agent') return {}
    const theQuestion = (request: string): string | null => {
      for (const one of new Set([
        ...this.theIdsItStandsFor(holder),
        ...this.theIdsItStandsFor(setBy),
      ])) {
        const found = this.deps.store
          .routedRequestsOf(one)
          .find((each) => each.requestId === request)
        if (found !== undefined) return found.parent
      }
      return null
    }
    const answerer =
      'piece' in on ? (this.deps.store.workById(on.piece)?.owner ?? null) : theQuestion(on.request)
    return answerer === null ? {} : { agentName: this.whatToCallTheConversation(answerer) }
  }

  private readonly listingReads = this.makeListingReads()

  private makeListingReads(): ListingReads {
    return new ListingReads({
      cardReads: (...args) => this.cardReads(...args),
      oneStateLedgerReadPerAnswer: (...args) => this.oneStateLedgerReadPerAnswer(...args),
      oneOwedReadPerAnswer: (...args) => this.oneOwedReadPerAnswer(...args),
      oneStateWorkOutReadPerAnswer: (...args) => this.oneStateWorkOutReadPerAnswer(...args),
      oneWaitReadPerAnswer: (...args) => this.oneWaitReadPerAnswer(...args),
      windowRoutingReads: () => this.windowRoutingReads,
      deps: () => this.deps,
      stateSaid: () => this.stateSaid,
      stateOf: (...args) => this.stateOf(...args),
      whatTheListSaysOfItsWork: (...args) => this.whatTheListSaysOfItsWork(...args),
      slots: () => this.slots,
      theListing: (...args) => this.theListing(...args),
      archived: () => this.archived,
      workerFields: (...args) => this.workerFields(...args),
      providerBlockDisclosure: (...args) => this.providerBlockDisclosure(...args),
      libraryImport: () => this.libraryImport,
      locationAccess: () => this.locationAccess,
      conversationInspection: () => this.conversationInspection,
    })
  }

  private oneReadPerListing(): {
    /** What this listing could not read: a listing that skipped anything is not kept. */
    readonly unread: RowsUnread
    /** The rows of the asks against agents' rules its cards could not read. */
    readonly asksUnread: number
    readonly stateOf: (sessionId: string) => AgentState
    readonly itsWork: (
      sessionId: string,
    ) => Pick<
      ResumableSessionInfo,
      'named' | 'waitingOnPurpose' | 'namingTaskStatus' | 'startedHereCount'
    >
  } {
    return this.listingReads.oneReadPerListing()
  }

  private runningStateOf(sessionId: string): RunningState {
    return this.listingReads.runningStateOf(sessionId)
  }

  unresumableSessions(): UnresumableSessionInfo[] {
    return this.listingReads.unresumableSessions()
  }

  private unresumableHalf(
    stateOf: ReturnType<RuntimeHost['oneReadPerListing']>['stateOf'],
    itsWork: ReturnType<RuntimeHost['oneReadPerListing']>['itsWork'],
  ): UnresumableSessionInfo[] {
    return this.listingReads.unresumableHalf(stateOf, itsWork)
  }

  adoptSessions(): Promise<AdoptionReport> {
    return this.listingReads.adoptSessions()
  }

  importRecordedSession(sessionId: string): Promise<ImportedRecording> {
    return this.listingReads.importRecordedSession(sessionId)
  }

  fillQuestionCopies(): void {
    return this.listingReads.fillQuestionCopies()
  }

  stopSweeping(): void {
    return this.listingReads.stopSweeping()
  }

  drainArchiveWork(): Promise<void> {
    return this.listingReads.drainArchiveWork()
  }

  listLibrary(query: LibraryQuery = {}): Promise<LibraryPage> {
    return this.listingReads.listLibrary(query)
  }

  importUserHomeSession(provider: Provider, providerSessionId: string): Promise<ImportedFromHome> {
    return this.listingReads.importUserHomeSession(provider, providerSessionId)
  }

  rebuildLedger(sessionId: string): Promise<RebuiltLedger> {
    return this.listingReads.rebuildLedger(sessionId)
  }

  status(sessionId: string): LedgerStatus {
    return this.listingReads.status(sessionId)
  }

  readWorkflowOutput(sessionId: string, taskId: string): WorkflowOutputResult {
    return this.listingReads.readWorkflowOutput(sessionId, taskId)
  }

  readInstructionSource(sessionId: string, index: number): InstructionSourceResult {
    return this.listingReads.readInstructionSource(sessionId, index)
  }

  revealPath(sessionId: string, target: SessionPathTarget): RevealResult {
    return this.listingReads.revealPath(sessionId, target)
  }

  resolveMessagePaths(ask: MessagePathAsk): Promise<MessagePath[]> {
    return this.listingReads.resolveMessagePaths(ask)
  }

  openMessagePath(target: MessagePathTarget): Promise<OpenMessagePathResult> {
    return this.listingReads.openMessagePath(target)
  }

  revealMessagePath(target: MessagePathTarget): Promise<RevealResult> {
    return this.listingReads.revealMessagePath(target)
  }

  readConfigFile(sessionId: string, name: string): ConfigFileResult {
    return this.listingReads.readConfigFile(sessionId, name)
  }

  readCommandOutput(sessionId: string, toolCallId: string): CommandTail | null {
    return this.listingReads.readCommandOutput(sessionId, toolCallId)
  }

  readToolAnswer(sessionId: string, toolCallId: string): ToolAnswer | null {
    return this.listingReads.readToolAnswer(sessionId, toolCallId)
  }

  turnAsSent(sessionId: string, ordinal: number): Promise<TurnAsSent> {
    return this.listingReads.turnAsSent(sessionId, ordinal)
  }

  listStarredConversations(): Promise<readonly LibraryEntry[]> {
    return this.libraryImport.listStarredConversations()
  }

  setStarredConversation(input: SetStarredConversation): Promise<void> {
    return this.libraryImport.setStarredConversation(input)
  }

  /**
   * ⚑ **Whether a Claude model, as a turn's answer names it, takes a context message** — read off
   * this build's snapshot of it (`claude-code.json`): one whose parts include the context message
   * does. `null`: no snapshot of that model, or no snapshots in this host.
   */

  /**
   * Which provider home holds this session's own files (112, both providers since 115).
   *
   * ⚠️ **"Found in the user's own home" is `adoptedAt !== null && profileId === null`**, which is
   * the predicate `reopenSession` and `session-store`'s `foundInUserHome` both use. `profileId ===
   * null` ALONE is a different thing: a row written before profiles existed, which really ran in
   * `default`. Reading `profileId === null` as "the user's home" sent every one of those rows to
   * `~/.claude`, where the child is not — reporting `gone` for a transcript that is on disk, which
   * is the quiet kind of lie. Found in review.
   *
   * ⚑ **The provider comes off the ROW rather than being written into the function** (115). It was
   * `claudeHomeFor` with `'claude'` spelled in three places; a Codex child's rollout is under the
   * Codex home by the identical rule, and a second copy of this predicate is a second place for the
   * `adoptedAt` subtlety above to be got wrong.
   */
  private providerHomeFor(
    session: Pick<ResumableSession, 'adoptedAt' | 'profileId' | 'provider'>,
  ): string {
    if (session.adoptedAt !== null && session.profileId === null) {
      return userProviderHomePath(session.provider)
    }
    return this.deps.providerHomePath(session.provider, session.profileId ?? DEFAULT_PROFILE_ID)
  }

  readChildState(sessionId: string, agentId: string, by: Caller): Promise<ChildStateResult> {
    return this.conversationInspection.readChildState(sessionId, agentId, by)
  }

  sendToChild(
    sessionId: string,
    agentId: string,
    text: string,
    by: Caller,
  ): Promise<ChildSendResult> {
    return this.conversationInspection.sendToChild(sessionId, agentId, text, by)
  }

  private readonly agentBookAndModels = new AgentKnowledgeAndSettings(() => this.deps, {
    agentCreation: () => this.agentCreation,
    agentKnowledgeOperations: () => this.agentKnowledgeOperations,
    conversationInspection: () => this.conversationInspection,
    instructionDecisions: () => this.instructionDecisions,
    mcpServerRequests: () => this.mcpServerRequests,
    modelCatalogues: () => this.modelCatalogues,
    checkProviderAuth: (...args) => this.checkProviderAuth(...args),
    modelList: (provider, profileId) => this.modelList(provider, profileId),
    record: (...args) => this.record(...args),
    runningAs: (sessionId) => this.runningAs(sessionId),
    theWorldMoved: (what) => this.theWorldMoved(what),
  })

  readChildWork(sessionId: string, input: ChildWorkInput): ChildWorkResult {
    return this.agentBookAndModels.readChildWork(sessionId, input)
  }

  earlierHistory(sessionId: string, before: number, turns?: number): HistoryWindow {
    return this.agentBookAndModels.earlierHistory(sessionId, before, turns)
  }

  latestHistory(sessionId: string): HistoryWindow {
    return this.agentBookAndModels.latestHistory(sessionId)
  }

  private historyWindow(
    sessionId: string,
    options: { before?: number; turns?: number },
  ): HistoryWindow {
    return this.agentBookAndModels.historyWindow(sessionId, options)
  }

  capabilities(): ProviderCapabilityMap {
    return this.agentBookAndModels.capabilities()
  }

  providerCatalogue(): ReturnType<typeof registeredProviderCatalogue> {
    return this.agentBookAndModels.providerCatalogue()
  }

  providerConnections(): readonly ProviderConnection[] {
    return this.agentBookAndModels.providerConnections()
  }

  profiles(provider?: Provider): string[] {
    return this.agentBookAndModels.profiles(provider)
  }

  checkCwd(path: string): CwdVerdict {
    return this.agentBookAndModels.checkCwd(path)
  }

  createAgent(said: NewAgent, by?: Caller): Promise<AgentIdentity> {
    return this.agentBookAndModels.createAgent(said, by)
  }

  createAgentFor(
    me: string,
    said: NewAgent,
    by: Caller,
    itsOwnRules: string | null,
    itsDefault: AgentModelChoice | null,
  ): Promise<CreateAgentOutcome> {
    return this.agentBookAndModels.createAgentFor(me, said, by, itsOwnRules, itsDefault)
  }

  /** What creating an agent writes, as awaited commands; the store is read when used. */
  private readonly creationBook: AgentCreationBook = asyncAgentCreationBook(() => this.deps.store)

  private readonly agentCreation: AgentCreation = new AgentCreation({
    store: () => this.deps.store,
    creation: () => this.creationBook,
    profileOf: (conversation) =>
      this.runningAs(conversation)?.profileId ??
      this.deps.store.recordedOne(conversation)?.profileId ??
      null,
    keepServiceKind: (created) =>
      this.keepTheProfileEntry(
        created.id,
        { kind: 'service', identityCreatedAt: created.createdAt },
        true,
      ),
    serviceProvider: (profileId) =>
      this.resolveProviderLaunch({ profileId, askedProvider: null, providers: [] }).provider,
    recordServiceConversation: (profile, provider, choice) =>
      this.recordTheServiceConversation(profile, provider, choice),
    removeAgent: (profile) => this.removeAgent(profile),
    theProviderOfConversation: (conversation) => this.theProviderOfConversation(conversation),
    rulesAuthor: (me, by) => this.rulesAuthor(me, by),
    theWorldMoved: (what) => this.theWorldMoved(what),
    now: () => this.now(),
  })

  private agentToolsForSession(sessionId: string): AgentToolset {
    return agentToolsFor(this, sessionId, this.theListsAsLastRead())
  }

  runAgentKnowledgeTool(run: () => Promise<AgentToolAnswer>): Promise<AgentToolAnswer> {
    return this.agentBookAndModels.runAgentKnowledgeTool(run)
  }

  private rulesAuthor(me: string, by: Caller): RulesAuthor | null {
    return this.agentBookAndModels.rulesAuthor(me, by)
  }

  readOwnNotes(
    me: string,
    about: string | undefined,
    by: Caller,
  ): Promise<AgentOwnNotesOutcome<AgentOwnNotesReading>> {
    return this.agentBookAndModels.readOwnNotes(me, about, by)
  }

  writeOwnNotes(
    me: string,
    said: OwnNotesWrite,
    by: Caller,
  ): Promise<AgentOwnNotesOutcome<OwnNotesReceipt>> {
    return this.agentBookAndModels.writeOwnNotes(me, said, by)
  }

  agentOwnNotes(profile: string): OwnNotesReading | null {
    return this.agentBookAndModels.agentOwnNotes(profile)
  }

  agentOwnNotesUnread(profile: string) {
    return this.agentBookAndModels.agentOwnNotesUnread(profile)
  }

  private trackAgentKnowledge<T>(operation: Promise<T>): Promise<T> {
    return this.agentBookAndModels.trackAgentKnowledge(operation)
  }

  saveOwnNotes(profile: string, said: OwnNotesWrite, by: Caller): Promise<OwnNotesReading | null> {
    return this.trackAgentKnowledge(this.instructionDecisions.saveOwnNotes(profile, said, by))
  }

  undoOwnNotes(
    profile: string,
    expectedVersion: number,
    by: Caller,
  ): Promise<OwnNotesReading | null> {
    return this.trackAgentKnowledge(
      this.instructionDecisions.undoOwnNotes(profile, expectedVersion, by),
    )
  }

  markOwnNotesSeen(profile: string, throughVersion: number, by: Caller): Promise<boolean> {
    return this.agentBookAndModels.markOwnNotesSeen(profile, throughVersion, by)
  }

  proposeAgentRules(
    me: string,
    said: {
      readonly about: string
      readonly text: string
      readonly why: string
      readonly relaying: boolean
      readonly expectedVersion?: number
    },
    by: Caller,
  ): ProposeRulesOutcome {
    return this.agentBookAndModels.proposeAgentRules(me, said, by)
  }

  readAgentRules(
    me: string,
    about: string,
    by: Caller,
  ): Promise<AgentRulesOutcome<AgentRulesReading>> {
    return this.agentBookAndModels.readAgentRules(me, about, by)
  }

  writeAgentRules(
    me: string,
    said: AgentRulesWrite,
    by: Caller,
  ): Promise<AgentRulesOutcome<AgentRulesReceipt>> {
    return this.agentBookAndModels.writeAgentRules(me, said, by)
  }

  requestMcpServer(me: string, said: McpServerAsked): McpServerRequestOutcome {
    return this.mcpServerRequests.requestMcpServer(me, said)
  }

  private readonly agentKnowledge = new AgentKnowledge(() => this.deps, {
    slots: () => this.slots,
    closing: () => this.closing,
    profileExecution: () => this.profileExecution,
    profileExecutionConflicts: () => this.profileExecutionConflicts,
    profiles: () => this.profiles(),
    theWorldMoved: (what) => this.theWorldMoved(what),
    retireTheEntryOf: (identity) => this.retireTheEntryOf(identity),
    settleTheRetiredEntryOf: (identity, was) => this.settleTheRetiredEntryOf(identity, was),
    removeWithItsAsks: (profile, remove) =>
      this.instructionDecisions.removeWithItsAsks(profile, remove),
  })

  /** A durable knowledge change moved the roster's removal predicate. */
  agentKnowledgeChanged(): void {
    this.theWorldMoved('agents')
  }

  async skillsForAPerson(request: SkillsRequest): Promise<SkillsReply> {
    if (!this.deps.skillsForAPerson) return { operation: 'refused', reason: 'source-unavailable' }
    return this.deps.skillsForAPerson(request)
  }

  agentIdentities(): AgentIdentities {
    return this.agentKnowledge.agentIdentities()
  }

  registerExternalMcpServer(said: {
    name: string
    url: string
    reach: ExternalMcpServerReach
  }): Promise<ExternalMcpServerRow> {
    return this.mcpServerRequests.registerExternalMcpServer(said)
  }

  decideMcpServerRequest(requestId: string, approve: boolean, by: Caller): Promise<AnswerAck> {
    return this.mcpServerRequests.decideMcpServerRequest(requestId, approve, by)
  }

  private tellTheAsker(conversation: string, text: string): boolean {
    return this.mcpServerRequests.tellTheAsker(conversation, text)
  }

  /**
   * Reopen the asking conversation so the MCP server a person approved reaches it, with the words
   * that say so going in as it starts. A start already under way may have read the servers before
   * this one was registered, so once it has arrived it is reopened like any running conversation
   * ({@link reopenWhenItsToolsMoved}). One that is not running is started by the words, and a start
   * reads the servers. Answers false when the words could not be kept; while a start under way is
   * waited for they are in memory only, and the answer is true.
   */
  private reopenForItsTools(conversation: string, told: ItsToolsMoved): boolean {
    const starting = this.slots.get(conversation)
    if (starting !== undefined && starting.session === null && !onItsWayOut(starting)) {
      const again = (): void => {
        try {
          // A start that never registered is not waited for again: the words are held for the next.
          const neverRegistered =
            this.slots.get(conversation) === starting && starting.session === null
          if (neverRegistered) this.tellTheAsker(conversation, told.reopened)
          else this.reopenForItsTools(conversation, told)
        } catch (error) {
          console.warn(
            `runtime host could not reopen ${conversation} with its new tools: ${errorMessage(error)}`,
          )
        }
      }
      void starting.arrived.then(again, again)
      return true
    }
    const session = this.slots.get(conversation)?.session ?? null
    if (session === null || !this.runsNow(conversation) || this.keptStopped(conversation)) {
      return this.tellTheAsker(conversation, told.reopened)
    }
    session.itsToolsMoved = [...(session.itsToolsMoved ?? []), told]
    this.reopenWhenItsToolsMoved(session)
    return true
  }

  /**
   * Reopen a running conversation for the tools a person approved, once nothing would be lost
   * ({@link whatAReopenWaitsFor}): asked now, again as each turn ends ({@link flushQueued}), and as a
   * card ends ({@link aCardMayHaveEnded}). Its turn, a card it waits on — by its status, or open in
   * its record ({@link aCardIsOpenIn}) — or the continuation of a turn the app cut, is let finish
   * first. While its turn runs, what arrives meanwhile waits, since the end of the turn reopens it
   * before anything held goes in; while only a card open in its record holds it, what arrives goes
   * in as a turn, and the reopen is asked again at that turn's end. Background work or planning is
   * never ended for this: the conversation is told now that it was not reopened, and gets the tools
   * at its next start. A stop meanwhile hands the words on with what it held
   * ({@link handOnWhatItHeld}).
   *
   * Answers whether a reopen is under way, so a flush leaves what is held for the start.
   */
  private reopenWhenItsToolsMoved(session: HostedSession): boolean {
    if (session.reopeningForItsTools === true) return true
    const told = session.itsToolsMoved
    if (told === undefined) return false
    if (
      this.launches.closed ||
      this.itStoppedUnder(session) ||
      session.reopeningOnTheCurrentSignIn === true
    ) {
      // Already stopping: the words go with what it holds, and its next start reads the servers.
      delete session.itsToolsMoved
      for (const one of told) {
        this.holdUntilItStarts(session.id, one.reopened, TOLD_ABOUT_A_SERVER_REQUEST)
      }
      return false
    }
    const cutTurnWaits =
      this.cutHoldsTheFirstBatch.has(session.id) ||
      this.continuationLife.get(session.id) === session
    const waits = cutTurnWaits
      ? 'its-turn'
      : (this.whatAReopenWaitsFor(session) ?? (this.aCardIsOpenIn(session) ? 'a-person' : null))
    if (waits === 'its-turn' || waits === 'a-person') return false
    if (waits !== null) {
      delete session.itsToolsMoved
      for (const one of told) this.tellTheAsker(session.id, one.notReopened(waits))
      return false
    }
    let closing: Promise<void>
    try {
      closing = this.close(session.id, THE_APP_ITSELF)
    } catch (error) {
      console.warn(
        `runtime host could not stop ${session.id} to reopen it with its new tools: ${errorMessage(error)}`,
      )
      return false
    }
    // Closing now, so nothing else goes in: the words are held for the start the stop makes for
    // them, and the flush this hold asks for leaves them, since the reopen is under way.
    delete session.itsToolsMoved
    session.reopeningForItsTools = true
    this.reopeningForApprovedTools.add(session.id)
    for (const one of told) {
      this.holdUntilItStarts(session.id, one.reopened, TOLD_ABOUT_A_SERVER_REQUEST)
    }
    console.info(
      `runtime host: reopening ${session.id} so an MCP server a person approved reaches it`,
    )
    void closing.catch((error: unknown) => {
      // No stop, so no reopen of its own follows it.
      this.reopeningForApprovedTools.delete(session.id)
      console.warn(
        `runtime host could not stop ${session.id} to reopen it with its new tools: ${errorMessage(error)}`,
      )
    })
    return true
  }

  /**
   * Whether a card the provider raised in this life of the conversation is still open in its
   * record. The provider's status shows a card it holds; this also counts one its record still
   * holds open, which the person may be reading. A question this app asked for the agent is not
   * one: it outlives a reopen. Only a complete reading says there is none: a row these reads could
   * not read, or a record that cannot be read at all, is taken as holding one.
   */
  private aCardIsOpenIn(session: HostedSession): boolean {
    const unread = rowsUnreadOnce()
    try {
      const open = this.deps.store
        .routedRequestsOf(session.id, unread)
        .filter((one) => REQUEST_IS_OPEN[one.state] && one.at >= session.lifeSince)
      if (open.length > 0) {
        const asked = this.deps.store.questionsRaisedIn(session.id, unread)
        if (open.some((one) => asked.get(one.requestId)?.raisedBy !== 'this-app')) return true
      }
      return unread.count > 0 || unread.ledgersSkipped > 0
    } catch (error) {
      console.warn(
        `runtime host could not read ${session.id}'s open cards, so its reopen waits: ${errorMessage(error)}`,
      )
      return true
    }
  }

  /**
   * A row that can open or end a card was written: a reopen for its tools that waits is asked again,
   * once this stretch has written it ({@link reopenWhenItsToolsMoved}).
   */
  private aCardMayHaveEnded(conversation: string): void {
    const live = this.slots.get(conversation)?.session ?? null
    if (live === null || live.itsToolsMoved === undefined) return
    queueMicrotask(() => {
      try {
        this.reopenWhenItsToolsMoved(live)
      } catch (error) {
        console.warn(
          `runtime host could not reopen ${conversation} with its new tools: ${errorMessage(error)}`,
        )
      }
    })
  }

  removeExternalMcpServer(serverId: string): Promise<boolean> {
    return this.agentBookAndModels.removeExternalMcpServer(serverId)
  }

  setAgentProvider(
    profileSlug: string,
    provider: Provider | null,
  ): Promise<AgentProviderSet | null> {
    return this.agentBookAndModels.setAgentProvider(profileSlug, provider)
  }

  setAgentModelAndEffort(
    profileSlug: string,
    choice: AgentModelChoice | null,
  ): Promise<ModelChoiceSaved> {
    return this.agentBookAndModels.setAgentModelAndEffort(profileSlug, choice)
  }

  agentModelAndEffort(profileSlug: string): AgentModelChoice | null {
    return this.agentBookAndModels.agentModelAndEffort(profileSlug)
  }

  modelList(provider: Provider, profileId: string = DEFAULT_PROFILE_ID): Promise<ModelList> {
    return this.agentBookAndModels.modelList(provider, profileId)
  }

  providerLaunchChoices(
    provider: Provider,
    profileId: string = DEFAULT_PROFILE_ID,
  ): Promise<ProviderLaunchChoices> {
    return this.agentBookAndModels.providerLaunchChoices(provider, profileId)
  }

  resolveProviderLaunch(input: ResolveProviderLaunchInput): ResolvedProviderLaunch {
    return this.agentBookAndModels.resolveProviderLaunch(input)
  }

  addHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.agentBookAndModels.addHandAddedModel(provider, model)
  }

  aPersonPicked(provider: Provider, profileId: string, pair: ModelAndEffort): Promise<void> {
    return this.agentBookAndModels.aPersonPicked(provider, profileId, pair)
  }

  deleteHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.agentBookAndModels.deleteHandAddedModel(provider, model)
  }

  judgeTheDefaultItNames(
    me: string,
    named: Provider | null,
    asked: { readonly model?: string; readonly effort?: string },
  ): Promise<
    | { readonly ok: true; readonly chosen: AgentModelChoice }
    | { readonly ok: false; readonly refusal: ModelRefusal }
  > {
    return this.agentBookAndModels.judgeTheDefaultItNames(me, named, asked)
  }

  private theListsAsLastRead(): ListsAsLastRead {
    return this.agentBookAndModels.theListsAsLastRead()
  }

  private theSelectedModel(
    provider: Provider,
    /** The identity whose default is asked — `null` for a conversation no identity holds. */
    profileSlug: string | null,
    named: { readonly model?: string; readonly effort?: string },
  ): Promise<SelectedModel> {
    return this.agentBookAndModels.theSelectedModel(provider, profileSlug, named)
  }

  private recordWhatItReportsRunning(session: HostedSession): void {
    return this.agentBookAndModels.recordWhatItReportsRunning(session)
  }

  private readonly agentKnowledgeOperations = new Set<Promise<unknown>>()

  setAgentDisplayName(
    profileSlug: string,
    displayName: string | null,
  ): Promise<AgentIdentity | null> {
    return this.agentBookAndModels.setAgentDisplayName(profileSlug, displayName)
  }

  /**
   * 🔴 **What one identity has been told by its person, and what anybody is asking** (582) — one
   * read, one moment.
   *
   * ⛔ **Never `null` and never a refusal.** An identity with no row and one with no rules answer
   * the same empty history, which is `SessionStore.ownInstructionsOf`'s own contract: criterion 12
   * is enforced on the WRITE, where there is something to refuse.
   *
   * ⚠️ **The asks are filtered to THIS identity here rather than in the store**, because the store's
   * fold is the cross-session one and every other caller of it wants the whole population.
   */
  agentInstructions(profileSlug: string): AgentInstructionsReading {
    return this.instructionDecisions.agentInstructions(profileSlug)
  }

  agentMemory(profileSlug: string): AgentMemoryReading {
    return this.agentKnowledge.agentMemory(profileSlug)
  }

  agentMemoryPage(profileSlug: string, after: string | null, limit: number): AgentMemoryReading {
    return this.agentKnowledge.agentMemoryPage(profileSlug, after, limit)
  }

  private readonly agentInputReads = new AgentInputReads(() => this.deps, {
    slots: () => this.slots,
    refusalTranslated: (error, refused) => this.refusalTranslated(error, refused),
    now: () => this.now(),
    agentToolsForSession: (sessionId) => this.agentToolsForSession(sessionId),
    turnAsSent: (sessionId, ordinal) => this.turnAsSent(sessionId, ordinal),
    theLeadsItsThreadHolds: (sessionId, provider, recorded, ordinal) =>
      this.theLeadsItsThreadHolds(sessionId, provider, recorded, ordinal),
    theBuildRunning: () => this.theBuildRunning(),
    providerVersions: () => this.providerVersions(),
    providerHomeFor: (session) => this.providerHomeFor(session),
    memoryInputs: (profileId) => this.memoryInputs(profileId),
    instructionContext: (profileId, cwd, parentSessionId, conversation) =>
      this.instructionContext(profileId, cwd, parentSessionId, conversation),
    contextOfConversation: (sessionId, live) => this.contextOfConversation(sessionId, live),
  })

  private whatALaunchGave(
    provider: Provider,
    sessionId: string,
    /** The toolset the launch handed over, or the one a launch would hand now. */
    toolset: AgentToolset,
    reportedByTheProvider: readonly string[],
    read: ReturnType<NonNullable<RuntimeHostDeps['readInstructions']>> | undefined,
    contextIfUnsaid: () => InstructionContext,
    /** The settings the adapter says it launched with; none for a composition made for a read. */
    launchSettings?: readonly LaunchSetting<string>[],
    builtInSkills?: PreparedBuiltInSkills,
  ): WhatALaunchGave | null {
    return this.agentInputReads.whatALaunchGave(
      provider,
      sessionId,
      toolset,
      reportedByTheProvider,
      read,
      contextIfUnsaid,
      launchSettings,
      builtInSkills,
    )
  }

  private composesInItsOwnHome(providerHome: string): boolean {
    return this.agentInputReads.composesInItsOwnHome(providerHome)
  }

  whatThisAgentWasGiven(sessionId: string): Promise<WhatThisAgentWasGiven> {
    return this.agentInputReads.whatThisAgentWasGiven(sessionId)
  }

  whatTheModelGot(sessionId: string, ordinal: number): Promise<WhatTheModelGot> {
    return this.agentInputReads.whatTheModelGot(sessionId, ordinal)
  }

  private memoryInputs(profileId: string): AgentMemoryInputs {
    return this.agentKnowledge.memoryInputs(profileId)
  }

  amendAgentMemory(command: MemoryAmendmentAsked, by: Caller): Promise<AgentMemoryAmended | null> {
    return this.agentKnowledge.amendAgentMemory(command, by)
  }

  undoAgentMemory(command: MemoryUndoAsked, by: Caller): Promise<AgentMemoryAmended | null> {
    return this.agentKnowledge.undoAgentMemory(command, by)
  }

  checkInterruptedMemory(command: MemoryCheckAsked, by: Caller): Promise<MemoryChecked | null> {
    return this.agentKnowledge.checkInterruptedMemory(command, by)
  }

  /**
   * 🔴 **A person writes their own rules for one identity** (582, `HO-009` §2.2) — the feeder
   * `HO-063` gap 4 named, and the reason the seam stops being empty.
   *
   * ## ⛔ It APPENDS, and the surface has no verb that does anything else
   *
   * ⚠️ **`HO-009` §1.2 makes *what the rule used to be* the safety property of this layer**, so
   * there is no update and no delete on this path: clearing writes an empty version and reverting
   * writes an old text forward. ⚑ `identity_instruction` has no `UPDATE` statement prepared
   * against it at all.
   *
   * ## 🔴 A person's own save SUPERSEDES every ask waiting about this identity
   *
   * ⛔ **Otherwise a person answers a card describing a world that moved** — they write their rules,
   * then approve an agent's older proposal on top of them, and the act they performed last is not
   * the one in force. ⚑ `superseded` is this app's own word for it and `ENDING_MEANS` says so to
   * the agent that asked.
   *
   * ⚠️ **The asks are settled AFTER the version is written, and only if it was.** A refused write
   * (no identity row) must not take a person's pending decisions down with it.
   */
  instructAgent(
    profileSlug: string,
    text: string,
    broughtBack: number | undefined,
    by: Caller,
    baseline?: RulesBaseline,
  ): Promise<AgentInstructionsReading | null> {
    return this.instructionDecisions.instructAgent(profileSlug, text, broughtBack, by, baseline)
  }

  /** What an agent's rules write, as awaited commands; the store is read when used. */
  private readonly rulesBook: AgentRulesBook = asyncAgentRulesBook(() => this.deps.store)

  private readonly instructionDecisions: InstructionDecisions = new InstructionDecisions({
    store: () => this.deps.store,
    rules: () => this.rulesBook,
    readCurrentAgentRules: (profile) =>
      this.deps.readCurrentAgentRules?.(profile) ?? this.deps.store.readCurrentAgentRules(profile),
    writeDirectAgentRules: (...args) =>
      this.deps.writeDirectAgentRules?.(...args) ?? this.deps.store.writeDirectAgentRules(...args),
    notes: () => this.agentNotes,
    rulesAuthor: (me, by) => this.rulesAuthor(me, by),
    instructionPublisher: (conversation) => {
      const session = this.slots.get(conversation)?.session ?? null
      if (session === null) return null
      return (event) => {
        const recorded = this.recordOurs(session, event)
        return () => this.publishRecordedOurs(session, recorded)
      }
    },
    agentInstructions: (profile) => this.agentInstructions(profile),
    theWorldMoved: (what) => this.theWorldMoved(what),
    now: () => this.now(),
  })

  /**
   * 🔴 **A person approves or refuses one ask an agent made** (582, `HO-009` §2.2: *"A proposal is a
   * card; approval writes it."*).
   *
   * ## ⛔ `requireAPerson` and not `requireToAnswer`, and the difference is where the answer is given
   *
   * ⚠️ **A card IN a conversation is answered through `requireToAnswer`**, whose job is to stop one
   * window settling another's card. ⛔ **This is answered on the IDENTITY**, which is in no
   * conversation — so the question *may this caller answer* is the
   * window wire's own *is a person asking*, and the ask is found by its id across every ledger.
   *
   * ⚑ **`AnswerAck`, exactly as the answer verbs answer**, including `stillOpen`: an approval that
   * could not write is a card a person may press again.
   */
  decideInstruction(askId: string, approve: boolean, by: Caller): Promise<AnswerAck> {
    return this.instructionDecisions.decideInstruction(askId, approve, by)
  }

  agentMethods(profile: string, offset: number, limit: number, by: Caller): MethodLibrary | null {
    if (whoDidIt(by).who !== 'a-person') return null
    return this.deps.savedMethods?.list(foldProfileName(profile), offset, limit) ?? null
  }

  agentMethodBody(profile: string, key: string, by: Caller): MethodBody | null {
    if (whoDidIt(by).who !== 'a-person') return null
    return this.deps.savedMethods?.body(foldProfileName(profile), key) ?? null
  }

  agentMethodChanges(
    profile: string,
    offset: number,
    limit: number,
    by: Caller,
  ): MethodHistoryResult {
    if (whoDidIt(by).who !== 'a-person') return { ok: false, reason: 'person-required' }
    return (
      this.deps.savedMethods?.history(foldProfileName(profile), offset, limit) ?? {
        ok: false,
        reason: 'source-unavailable',
      }
    )
  }

  async removeAgentMethod(
    profile: string,
    selection: MethodDeleteSelection,
    by: Caller,
  ): Promise<MethodChangeResult> {
    const actor = whoDidIt(by)
    const methods = this.deps.savedMethods
    if (!methods) return { ok: false, reason: 'source-unavailable' }
    return this.trackAgentKnowledge(methods.remove(foldProfileName(profile), selection, actor))
  }

  async undoAgentMethod(
    profile: string,
    changeId: string,
    by: Caller,
  ): Promise<MethodChangeResult> {
    const actor = whoDidIt(by)
    const methods = this.deps.savedMethods
    if (!methods) return { ok: false, reason: 'source-unavailable' }
    return this.trackAgentKnowledge(methods.undo(foldProfileName(profile), changeId, actor))
  }

  async checkInterruptedAgentMethods(
    profile: string,
    confirmed: boolean,
    by: Caller,
  ): Promise<MethodChangeResult> {
    const actor = whoDidIt(by)
    return (
      this.deps.savedMethods?.checkInterrupted(foldProfileName(profile), confirmed, actor) ?? {
        ok: false,
        reason: 'source-unavailable',
      }
    )
  }

  agentRulesUnread(profile: string) {
    return this.instructionDecisions.agentRulesUnread(profile)
  }

  undoAgentRules(
    profile: string,
    expectedVersion: number,
    by: Caller,
  ): Promise<AgentInstructionsReading | null> {
    return this.instructionDecisions.undoAgentRules(profile, expectedVersion, by)
  }

  markAgentRulesSeen(profile: string, throughVersion: number, by: Caller): Promise<boolean> {
    return this.instructionDecisions.markAgentRulesSeen(profile, throughVersion, by)
  }

  removeAgent(profileSlug: string): AgentRemoved {
    return this.agentKnowledge.removeAgent(profileSlug)
  }

  /**
   * **Set the mode a person's next conversation begins in** (500, HO-036 §3.1), and answer with
   * where it now stands.
   *
   * Read back the saved value. `defaultApprovalMode` answers `'ask'` for a store that could
   * not write, so replying with what was ASKED FOR would draw a control that says yolo over a row
   * that says nothing.
   *
   * ⚠️ **Nothing running changes, and nothing that has run changes.** A conversation keeps the mode
   * it began with; `setApprovalMode` is the door that moves a live one, and it takes effect from
   * that conversation's next message. ⚑ This value is spent at a LAUNCH, by the renderer, and the
   * host never resolves it — see {@link startSessionInProfile}, which still reads only what the
   * caller sent. That is what keeps it out of reach of a spawn.
   */
  async setDefaultApprovalMode(
    mode: 'ask' | 'auto',
  ): Promise<{ defaultApprovalMode: 'ask' | 'auto' }> {
    await this.settingRows.setDefaultApprovalMode(mode)
    return { defaultApprovalMode: this.deps.store.defaultApprovalMode() }
  }

  providerModels(profileId: string, provider: Provider): Promise<ModelCatalogue> {
    return this.modelCatalogues.providerModels(profileId, provider)
  }

  private forgetModels(provider: Provider): void {
    return this.modelCatalogues.forgetModels(provider)
  }

  private readonly modelProbe = new ModelProbe(() => this.deps, {
    launches: () => this.launches,
    homeCopyJobs: () => this.homeCopyJobs,
    rememberHomeLaunch: (provider, profileId, launch) =>
      this.rememberHomeLaunch(provider, profileId, launch),
    howAFailureReads: (error) => this.howAFailureReads(error),
  })

  private askProviderForModels(provider: Provider, profileId: string): Promise<ModelCatalogue> {
    return this.modelProbe.askProviderForModels(provider, profileId)
  }

  /** A bundle taken in, as one awaited command; the store is read when used. */
  private readonly bundleImports: BundleImports = asyncBundleImports(() => this.deps.store)

  private readonly sessionBundles = new SessionBundles(() => this.deps, {
    bundleImports: () => this.bundleImports,
    theWorldMoved: (what) => this.theWorldMoved(what),
    providerHomeFor: (session) => this.providerHomeFor(session),
    announceStarredRecordsChanged: (ids) => this.libraryImport.announceStarredRecordsChanged(ids),
  })

  exportSession(said: ExportAsked): Promise<ExportedSession> {
    return this.sessionBundles.exportSession(said)
  }

  importBundleFile(path: string): Promise<ImportedBundle> {
    return this.sessionBundles.importBundleFile(path)
  }

  importBundle(bundle: SessionBundle, profileId?: string): Promise<{ sessionId: string }> {
    return this.sessionBundles.importBundle(bundle, profileId)
  }

  private readonly firstMessageStarts = new FirstMessageStarts(() => this.deps, {
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    ownedWaits: () => this.ownedWaits,
    providerFailedWith: () => this.providerFailedWith,
    wakingForItsJobs: () => this.wakingForItsJobs,
    archived: () => this.archived,
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
    afterWhatArrivedFirst: (sessionId, deliver) => this.afterWhatArrivedFirst(sessionId, deliver),
    sendAs: (sessionId, text, by, attachments, how) =>
      this.sendAs(sessionId, text, by, attachments, how),
    recordedHandover: (sessionId, sink) => this.recordedHandover(sessionId, sink),
    attachHeldSession: (sessionId, sink, how) => this.attachHeldSession(sessionId, sink, how),
    aPersonsWindowTakesIt: (sessionId, window) => this.aPersonsWindowTakesIt(sessionId, window),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    close: (sessionId, by) => this.close(sessionId, by),
    resumeSession: (sessionId, sink, launchKey, because, page, restoreArchive) =>
      this.resumeSession(sessionId, sink, launchKey, because, page, restoreArchive),
  })

  startAndSend(
    sessionId: string,
    text: string,
    sink: RuntimeEventSink,
    attachments: readonly HandedPath[] = [],
    launchKey: string | null = null,
  ): Promise<FirstMessageAnswer> {
    return this.firstMessageStarts.startAndSend(sessionId, text, sink, attachments, launchKey)
  }

  reopenForAPerson(
    sessionId: string,
    sink: RuntimeEventSink,
    launchKey: string | null,
    intent: 'reopen' | 'message' = 'reopen',
  ): Promise<ResumedSession> {
    return this.firstMessageStarts.reopenForAPerson(sessionId, sink, launchKey, intent)
  }

  /**
   * Reopen a recorded session: resume it with the provider, carry on the same ledger,
   * and hand back everything it said before so the chat can be rebuilt.
   *
   * Two things make this honest rather than a fresh session wearing an old name:
   *  - it resumes with the **recorded** approval mode, so a session that ran without
   *    prompts does not silently start prompting (or, far worse, the reverse);
   *  - a provider that cannot find the conversation raises `ResumeError`, which
   *    surfaces as a rejected command. It never quietly starts a new one.
   *
   * **Single-flight by record id** (062, from 061 finding 2). The reservation is taken
   * synchronously, so of two resumes of the same conversation exactly one reaches the provider —
   * the other is refused before it can spawn a second child. It used to be a `sessions.has()` check
   * followed by an awaited spawn, which both callers passed: two providers started, two handles
   * fought over one map entry, and either one's finalizer unregistered the survivor.
   *
   * The loser is TOLD rather than silently attached to the winner's session. Joining would hand a
   * second window a session whose events go to somebody else's sink.
   */
  async resumeSession(
    sessionId: string,
    /**
     * 🔴 **`null` is a reopen nobody is watching** (652) — {@link createSession}'s `null` (336), on
     * the other door, and for the reason `646` §1 put first: whatever wakes a conversation that is
     * not a window must get one that is `unwatched` and claimable, exactly as a spawned one is.
     *
     * ⛔ **The shortcut was {@link NO_SURFACE}, and it type-checks.** Handing the constant in here
     * reserves the slot under its `ownerId` — a sentence, not `null` — so {@link runningStateOf}
     * answers `in-a-window` and a person pressing to take it over is told *"Switch to that window"*
     * about a window that does not exist (measured, `646` §5). ⚑ So `null` is substituted exactly
     * where `createSession` substitutes it: the reservation is taken under NO owner, and only the
     * registered session below it holds {@link NO_SURFACE}.
     *
     * ⚑ **One caller passes `null`: {@link ensureRunning}** (D-017, where `663`'s wake passed it
     * first), a delivery an agent or this
     * app makes starting a conversation — no window asked for that start either.
     */
    sink: RuntimeEventSink | null,
    launchKey: string | null = null,
    /** 🔴 **D-004 · why this app reopened it by itself** — {@link ReopenedEvent.because}. */
    because: ReopenedEvent['because'] = undefined,
    /** Whether the caller hands the page of history on; a start this app makes for itself does not. */
    page: 'handed-on' | 'not-read' = 'handed-on',
    restoreArchive = false,
  ): Promise<ResumedSession> {
    /** What this explicit reopen brought back from the archive, put back if it fails. */
    let broughtBack: BringingBack | null = null
    // ⛔ **Registered BEFORE the first await, because that is the whole of 265 §1.** Everything below
    // this line is owned by the asking surface; nothing above it was, and the wait immediately below
    // is where a window most easily disappears. See {@link ownedWaits}.
    //
    // ⚑ **652 · and a reopen with no surface registers nothing, which is `createSession`'s answer.**
    // An owned wait exists so that a surface's DEPARTURE can reach work that has not reserved yet;
    // with no surface there is no departure to reach it, and {@link closeSessionsForOwner} is only
    // ever asked about a real owner. ⛔ Registering one under {@link NO_SURFACE}'s `ownerId` would
    // be a fence no release can ever trip — a line that looks like a guard and guards nothing.
    const waiting = sink === null ? null : this.beginOwnedWait(sink.ownerId)
    try {
      if (this.startupRepairs.has(sessionId)) await this.settleBeforeUse(sessionId)
      const aPersonsReopen = !this.startingForADelivery.has(sessionId)
      await this.settleTeardown(sessionId, aPersonsReopen)
      await this.settleTheLastLaunch(sessionId, aPersonsReopen)
      // ⛔ **The generation fence.** Between the line above and this one the window may have been
      // reloaded, crashed or destroyed, and `closeSessionsForOwner` will have closed the slots that
      // existed without ever seeing this reopen. Asked BEFORE {@link attachHeldSession}, so a
      // released surface is not handed a live session either. ⚠️ Translated like every other refusal
      // on this path (100), so the id stays in the log and the sentence carries none.
      if (waiting !== null) {
        this.refusalsTranslated(() => this.assertSurfaceIsStillThere(waiting, sessionId))
      }
      // ⚠️ After teardown and before reserving. An automatic start may renew an attempt
      // reservation below. It checks the surface and slot again after that acknowledgement.
      //
      // ⚑ **652 · only a surface can re-attach.** Attaching hands a session back to the surface that
      // already OWNS it and lost sight of it; a caller with no surface owns nothing, so a conversation
      // that is already running goes on to {@link reserve} and is refused there — `held-by-nobody`
      // when nobody is watching it — and never quietly becomes a claim (336 M6's rule, on this door).
      if (sink !== null) {
        const held =
          this.attachHeldSession(sessionId, sink, 'attach') ??
          // ⚑ **D-017 · R5** — or one nobody spawned that a delivery started with no window.
          this.aPersonsWindowTakesIt(sessionId, sink)
        if (held !== null) {
          if (restoreArchive && this.archived.has(sessionId)) {
            const outcome = this.restoreConversation(sessionId)
            if (!outcome.done) throw new Error(outcome.refusal)
          }
          return held
        }
      }
      // An archive or a delete must finish its stop before anything can start the conversation.
      const settingAside = this.settingAside.get(sessionId)
      if (settingAside !== undefined) {
        throw new Error(
          `This conversation${SET_ASIDE_FOR[settingAside]}, so it was not started.` +
            (settingAside === 'its-files' ? ' Send it again in a moment.' : ''),
        )
      }
      if (restoreArchive) broughtBack = this.bringBackFromTheArchive(sessionId)
      // This stays synchronous for a start with no reservation to renew.
      const wake = this.wakeUps.get(sessionId)
      const start = this.startsInFlight.get(sessionId)
      const slotBefore = this.slots.get(sessionId)
      const wasArchived = this.archived.has(sessionId)
      const judgment = this.judgeItsWakeUpAgain(sessionId)
      let stillOwed = judgment === true
      let wakeChanged = false
      if (typeof judgment !== 'boolean') {
        stillOwed = await judgment
        if (waiting !== null)
          this.refusalsTranslated(() => this.assertSurfaceIsStillThere(waiting, sessionId))
        wakeChanged =
          this.launches.closed ||
          this.wakeUps.get(sessionId) !== wake ||
          this.startsInFlight.get(sessionId) !== start ||
          this.slots.get(sessionId) !== slotBefore ||
          this.settingAside.has(sessionId) ||
          this.archived.has(sessionId) !== wasArchived ||
          this.replacedBy.has(sessionId)
      }
      if (wakeChanged || (!stillOwed && this.wakingForItsJobs.has(sessionId))) {
        // ⛔ A start this app makes by itself is made only on a plan made now that asks for it; a
        // person's start, or a message's, goes on whatever this app can plan.
        throw new Error(
          'The plan of this conversation’s scheduled jobs asks no start now, so it was not started.',
        )
      }
      const recorded = this.deps.store.recordedOne(sessionId)
      if (recorded !== null && this.canFirstStartAsANormalConversation(recorded)) {
        return await this.startItAfresh(sessionId, sink, launchKey, page)
      }
      // 🔴 **The commanding relationship, RE-DERIVED — and this is 340 §0's deferred question
      // answered** (373, HO-015 §4). 340 measured that a restart ends it and declined to rule on it:
      // *"That is a fact to state, not a thing I fixed… which is the tools dispatch's problem if it
      // turns out to be one, and is a schema question, not a predicate question."* ⛔ It turned out
      // to be one, and 341 wrote the schema half in the very NEXT dispatch — the parent, written in
      // the transaction that writes the row — without anybody coming back to the field it answers.
      //
      // ⛔ **Nothing is restored, because nothing was persisted.** {@link SessionSlot.commandedBy}
      // is still a slot field that dies with the process. What survives is the recorded parent, and
      // the only commander a row can NAME is the conversation that started this one — so the rule is
      // one sentence: **the parent of a conversation may command it**, while the app runs and after
      // it has been restarted, and after a restart that is COMPUTED from the ledger rather than
      // remembered.
      //
      // ⚠️ **340's safety sentence survives verbatim**: *"a restart can never hand command of a
      // session to an agent that did not ask for it."* The parent is precisely the one that started
      // it — to give it work — so this admits no caller that was not already entitled while the app
      // was running.
      //
      // ⛔ **Read here rather than in `reopenSession`**, which runs after the reservation: the two
      // fields below are birth facts of the slot and there is no line that could write them later.
      // Read after any attempt-save acknowledgement and immediately before reserving.
      const parent = this.deps.store.parentOf(sessionId)
      // ⚑ **716 · translated as a REOPEN** ({@link saidOfAReopen}): a `still-closing` here is one
      // {@link settleTeardown} already waited on, and its sentence says to reopen again.
      const slot = this.refusalsTranslated(
        () =>
          this.reserve(
            sessionId,
            {
              // ⛔ **`?? null`, and this is the line `646` measured the shortcut on** (652). A reopen
              // with no surface is reserved under NO owner — {@link createSession}'s spelling, for
              // `createSession`'s reason — so {@link runningStateOf} answers `unwatched`,
              // {@link mayClaim} admits the first person who asks, and the slot is born
              // {@link SessionSlot.bornWithoutASurface}: a window that later claims it and goes away
              // releases it rather than ending it, as it would a spawn.
              ownerId: sink?.ownerId ?? null,
              // ⛔ **From the reopening sink, and NOT `true`** (349). A reopen was a person pressing
              // Reopen when this was written — `resumeSession`'s only production caller was the IPC
              // boundary, whose sink is a window's — but writing `true` here would have said *"a
              // reopen is always a person"*, a claim about every future caller of this door rather
              // than a fact about that one. ⚡ The sink already knows; asking it is what kept the
              // answer true when it stopped being a window — at a delivery's start, which passes none.
              //
              // ⚑ **652 · and when there is no sink the answer is `false`, for the reason
              // `createSession`'s `?? false` gives**: no surface, so nobody behind one. ⚠️ **Never
              // `?? true`** — the slot's flag is what a woken conversation's own `message_sent`
              // records as `onBehalfOfAPerson`, and it may not say a person is there when nobody
              // is.
              ownerIsAPerson: sink?.aPersonIsBehindIt ?? false,
              // ⛔ **`agent:<parent>`, minted by the same encoder the parent's own toolset is built
              // with** ({@link agentCallerId}, 347) — so the identity this derives and the identity
              // the parent presents cannot drift apart, and a commander that was not an agent is not
              // derivable and is not derived. ⚠️ `null` for a conversation nobody spawned, which is
              // every conversation a person started.
              commandedBy: parent === null ? null : agentCallerId(parent),
              // ⚑ **…and the live half of the same fact, for the RAILS rather than for the predicate**
              // (341). Left null while the field above is derived, a reopened child would answer the
              // liveness rail as nobody's. See {@link SessionSlot.spawnedBy}.
              spawnedBy: parent,
              // 🔴 **661 · and the same row answers who ASKED for it** (`656` F2). ⛔ Without it, a
              // window that reopened an agent's child — after a quit, the only way back — reserved
              // it as that window's own, and closing the window then ENDED a conversation its parent
              // still commands. ⚑ A person-created conversation has no parent and is unchanged: its
              // window's departure still ends it.
              anAgentAskedForIt: parent !== null,
              // ⚑ **From the LEDGER, because a reopen has no input to read it from** (347) — the same
              // row `reopenSession` reads a few lines below, asked once more up here so a reopen in
              // flight is found by `give_work`'s lookup exactly as a fresh launch is.
              // ⚠️ **Null is a real answer**: an ADOPTED row carries no profile id (see
              // {@link SessionStore.find}), and a slot that cannot name its identity must not be
              // allowed to answer a question about identities.
              profileId: this.deps.store.find(sessionId)?.profileId ?? null,
            },
            launchKey,
          ),
        true,
      )
      try {
        // ⛔ **The substitution is HERE and nowhere below** (652, `createSession`'s rule from 336).
        // Everything under this line takes a real {@link RuntimeEventSink} exactly as it did, and
        // *"who owns this"* was decided on the reservation above and is read from the slot.
        return await this.reopenSession(slot, sink ?? NO_SURFACE, because, page)
      } catch (error) {
        await this.cleanUpAFailedStart(slot)
        // Its provider no longer has the thread, and no turn ever went into it: there is nothing to
        // resume, so the conversation starts afresh, as a first message's does.
        if (!(theProviderLostIt(error) && this.deps.store.forgetAThreadNoTurnWentInto(sessionId))) {
          // 🔴 **710 · R52, at a person's Reopen too** (review of `710`) — see
          // {@link aRefusalAPersonReads}, which since `716` also says every refusal here of a REOPEN.
          throw this.refusalTranslated(this.aRefusalAPersonReads(error, sessionId, true))
        }
      } finally {
        slot.settle()
      }
      return await this.startItAfresh(sessionId, sink, launchKey, page)
    } finally {
      if (waiting !== null) this.ownedWaits.delete(waiting)
      if (broughtBack !== null) this.putBackWhatAFailedStartBroughtBack(sessionId, broughtBack)
    }
  }

  private beginOwnedWait(ownerId: string): { readonly ownerId: string; released: boolean } {
    return this.firstMessageStarts.beginOwnedWait(ownerId)
  }

  private assertSurfaceIsStillThere(
    waiting: { readonly ownerId: string; released: boolean },
    sessionId: string,
  ): void {
    return this.firstMessageStarts.assertSurfaceIsStillThere(waiting, sessionId)
  }

  private refusalTranslated(error: unknown, refused = 'open a session'): unknown {
    return this.firstMessageStarts.refusalTranslated(error, refused)
  }

  private refusalsTranslated<T>(run: () => T, reopening = false): T {
    return this.firstMessageStarts.refusalsTranslated(run, reopening)
  }

  private async reopenSession(
    slot: SessionSlot,
    sink: RuntimeEventSink,
    because?: ReopenedEvent['because'],
    page: 'handed-on' | 'not-read' = 'handed-on',
  ): Promise<ResumedSession> {
    const sessionId = slot.id
    const row = this.deps.store.find(sessionId)
    if (!row) {
      // 🔴 **504 · `find` is not *is this recorded*, and this line read it as though it were.**
      //
      // ⛔ **`find`'s own docblock:** *"One session by id, AS RESUME CAN USE IT — which drops a row
      // with no provider ref"*, corrected by `172` under `142`'s rule. ⚠️ `172` fixed the SENTENCE
      // and left this caller, so a conversation this app placed and lost before its provider
      // answered the handshake — `external_ref IS NULL`, a ledger full of turns, a transcript the
      // Sessions page opens — was told *"There is no recording of this conversation to reopen."*
      // ⚑ **Two other callers in this file already knew the difference and say so in as many
      // words** — {@link RuntimeHost.folderOf} (*"`recordedOne` and not `find`: that one
      // drops a conversation with no provider ref yet"*) and the resource-workspace read below it
      // (*"a conversation the provider never named is exactly the kind that ends early"*). ⛔ So
      // this file has held both the defect and its own correction since `376`.
      //
      // 🔴 **The rail only escaped it by never offering the press** (`472` F1), and `504` gave a
      // band that press — so the sentence had to stop being false before the door opened.
      const recorded = this.deps.store.recordedOne(sessionId)
      if (recorded === null) {
        throw new SessionUnavailable('not-recorded', `no resumable session: ${sessionId}`)
      }
      // ⚠️ **The STORE's reason and never one composed here** — see `UnavailableContext.refusal`.
      // ⛔ `unresumableReason` is null only when `canReopen` is true, which cannot hold for a row
      // `find` declined; the `??` is the type's shape and not a case this can reach.
      // ⚑ **D-017 · R10 — a row its provider never named, that a delivery can start, says so in its
      // own code**, and the caller decides.
      throw new SessionUnavailable(
        recorded.neverStarted && aRowADeliveryCanStart(recorded)
          ? 'never-started'
          : 'cannot-be-reopened',
        `session ${sessionId} has no ref resume can use: ${recorded.unresumableReason ?? 'no reason recorded'}`,
        { refusal: recorded.unresumableReason ?? undefined },
      )
    }

    // A conversation with no home to reopen INTO cannot be reopened, and has to say so rather than
    // be resolved into a home of ours (046 review, P2). `find()` deliberately still returns these
    // rows so they stay readable and exportable, and IPC does not restrict `resume` to the resumable
    // list — so without this, a renderer holding an id from `listUnresumable` would land here, we
    // would look in `provider-homes/default`, find nothing, and report the session missing. That
    // reads like data loss for a conversation whose bytes we are holding.
    //
    // ⛔ **This was a hand-copied `row.adoptedAt !== null && row.profileId === null`, and 214 §1 is
    // what found it.** That dispatch unified three written-out copies of the same predicate in the
    // store and left this one — the boundary that actually starts a provider — so a bundle restored
    // with a profile passed it, a home that never held the transcript was provisioned, and the
    // reopen came back as the provider's "unknown session". ⚑ `194` M2 verbatim, closed in the two
    // list builders and open in the command.
    //
    // ⚑ **The store's own words**, exactly as the sub-agent refusal below already takes them, so the
    // boundary and the row cannot disagree about the reason. ⚠️ Truthy rather than `!== null`, for
    // the reason spelled out under that one: an ABSENT field must never mean "refused".
    if (row.homeRefusal) {
      // ⛔ **Two codes, because the SENTENCE is keyed by the code alone** — `session-unavailable.ts`
      // says so in as many words, and `118` already paid for reusing one. `read-only` means *"found
      // in Claude's or Codex's own folder"*, which is false of a file somebody was sent.
      throw new SessionUnavailable(
        row.restoredFromBundle ? 'restored-elsewhere' : 'read-only',
        `session ${sessionId} is ${row.homeRefusal} — it can be read and exported, but not reopened`,
      )
    }
    // ⛔ **And a sub-agent conversation, for the same reason at the same boundary** (118, review).
    // The refusal shipped as a `v-if` in one Vue template and nowhere else, while the comment above
    // spells out exactly why that is not enough: IPC does not restrict `resume` to the resumable
    // list. Anything holding the id — a stale renderer, a replayed command, a smoke step pressing
    // by id, a surface built later — would reopen a thread the app has just told the user cannot
    // take input, and the failure would arrive as a provider error instead of this app's sentence.
    //
    // ⚑ **The store's own words**, so the boundary and the row cannot disagree about the reason.
    // ⚠️ **Truthy, not `!== null`** — an ABSENT field must never mean "refused". The strict form
    // read `undefined` as a refusal, so every partial `find()` stub in the suite started failing
    // resume, and any row written before this field existed would have been refused in production
    // for a reason nobody could see. A refusal here needs a sentence to show; no sentence, no
    // refusal.
    if (row.resumeRefusal) {
      throw new SessionUnavailable(
        'no-input-end',
        `session ${sessionId} is ${row.resumeRefusal} — it can be read and exported, not reopened`,
      )
    }
    // The RECORDED profile, not the default: a session's home is where the provider kept the
    // conversation, so resuming into a different one finds nothing and reports the session as
    // missing. Null means the row predates profiles.
    // ⛔ **620 · this used to finish *"and `default` is where it really ran"*, sitting on the line
    // that resolves it** — and `592` moved what that line answers. ⚠️ **Both halves are facts and
    // only one of them is this line's**: those rows really did run in a directory called `default`
    // on an install that predates `592`, and an omitted profile now resolves to
    // {@link DEFAULT_PROFILE_ID}. 🔴 A comment naming the OLD word beside the NEW constant is
    // `a-sentence-about-when-a-fact-is-read` — it makes a reader disbelieve the line under it.
    // ⚑ `592` recorded that move deliberately: see `test/session-profile.test.ts`'s *"the path for
    // an omitted profile moved, and only because the SLUG did"*.
    const profileId = row.profileId ?? DEFAULT_PROFILE_ID
    const connection = connectionForLaunch(this.deps, row.provider, sessionId)
    const {
      home: providerHome,
      loginRenewed,
      runtime: preparedRuntime,
    } = await this.prepareAHome(row.provider, profileId, sessionId, connection)
    // Null only for rows written before the mode was recorded, and for adopted ones we never
    // ran; those resume PROMPTING, which is the safe direction — never the other way round.
    const approvalMode = row.approvalMode ?? 'ask'
    // A turn that was open when the app quit has no ending in the ledger, and nothing else would
    // ever close it (045). Closed HERE, before the history is read, with the only truthful reason:
    // we did not observe how it went. Leaving it open would resurrect the session as `working` — the
    // durable half of the rule `markReopened` already applies in the renderer (034's ancestor).
    await this.sessionLives.closeOpenTurn(sessionId, 'unknown', this.now())
    // 🔴 **D-042 · R1 — every start names its model and effort: the ROW's** (024's effort, 038's
    // model) — replayed at an idle stop's next start, a restart, a person's Reopen and an agent's
    // message alike, so each conversation keeps its own pair until it is changed there (R2). ⚑ The
    // effort narrowed through the runtime's own resolver: the column is free text.
    // ⚑ **A row that names none yet** — every conversation from before D-042 that has not started
    // since — **is resolved by R1's order and written back**, after the launch below; ⚑ a recorded
    // model with no effort runs at that model's own default (none for a model that offers none),
    // ⛔ and is refused where nothing names one it offers (`nothing-names-a-model`).
    // ⚠️ **Measured why it is re-sent** (677, `{claude,codex}-resume-model-probe.smoke.ts`): a resume
    // naming no model continues on the model it last ran, and a Claude resume naming no effort falls
    // back to the CLI's default.
    const recordedEffort = resolveReasoningEffort(row)
    const recordedModel = row.model ?? undefined
    // The runtime first, as a start makes it: a missing program is refused in its own words, never
    // as a list that names no model.
    const rawRuntime = preparedRuntime ?? this.deps.createRuntime(row.provider)
    const selected = await this.theSelectedModel(row.provider, row.profileId, {
      ...(recordedModel === undefined ? {} : { model: recordedModel }),
      ...(recordedEffort === undefined ? {} : { effort: recordedEffort }),
    })
    const model = selected.model
    const reasoningEffort = selected.effort ?? undefined
    // …and whether it was PLANNING (030). Null is a row older than the column, which resumes
    // without plan mode — the same answer as an explicit `false`, reached honestly rather than by
    // treating the absence as a decision.
    const planMode = row.planMode ?? undefined
    // …and whether that plan was already given the GO-AHEAD (060). The pair is what the adapter
    // needs: a released Codex session must keep asserting `{mode:'default'}`, because the thread's
    // mode is sticky server-side and nothing else would re-say it, while a session that never
    // planned must send no mode at all. Passed only alongside `planMode`, which is the rule the
    // launch context states — asserting a mode on a thread that never had one replaces the
    // developer instructions a workspace hint put there.
    //
    // 🔴 **741 · R99 (corrected) — a reopen LEAVES planning, whoever started the plan.** *"A reopened
    // conversation does NOT resume planning … and the model is told it has left plan mode in the
    // CLI's own words, as the CLI's resume tells it."* ⚑ Measured on the interactive Claude CLI
    // (`740`, K7): `--continue`/`--resume` comes back in its default mode, 5 of 5, and tells the
    // model *"You have exited plan mode"*. ⛔ Until `741` a plan still open at the close came back
    // planning (030, 153; and `740` for a plan the model started). So every row that planned
    // resumes as released — Claude in its default mode, Codex asserting `{mode:'default'}` on the
    // thread its plan mode was sticky on — and a plan still OPEN is released on the row just after
    // the launch ({@link leftAtTheReopen}). ⚑ Live, nothing changed: a plan is still written down
    // while the conversation runs ({@link recordPlanPhase}). ⚑ **The model is told by its provider,
    // not by this app** (measured, `741`): the resumed Claude CLI sends its own *"## Exited Plan
    // Mode … You have exited plan mode"* (`probe:claude-plan-resume`); Codex, handed `{mode:'default'}`
    // on a thread that planned, injects its own *"You are now in Default mode. Any previous
    // instructions for other modes (e.g. Plan mode) are no longer active."*
    // (`probe:codex-plan-resume`) — the same block its own TUI's resume sends.
    const planModeEnded = planMode === true
    const leftAtTheReopen = planMode === true && row.planEndedAt === null
    // ⛔ **…and the INSTRUCTIONS, which this path did not have until 158** — the half 156 named:
    // *"a start-only append would make the developer forget who they are after reopening."* Every
    // conversation reopened between 056 and now came back without the workspace instructions it was
    // started with, because `optionsFor` was handed `undefined` and `ResumeOptions` had no field.
    //
    // The profile's shared native file can take current rules, while the conversation keeps
    // its original leading text until a model switch or a compaction calls for a new start.
    // One reading of a text pack for the whole launch, as at a start.
    const pack = this.deps.readTextPack?.()
    const builtInSkills = await this.theSkillsForALaunch(
      slot,
      row.provider,
      providerHome,
      row.profileId,
      pack,
    )
    const kept = promptStartFor(this.deps.store, sessionId, model, this.now())
    const currentInstructions = this.readLaunchInstructions(
      row.provider,
      row.cwd,
      providerHome,
      row.profileId,
      slot.spawnedBy,
      sessionId,
      pack,
    )
    const instructions =
      kept === null || currentInstructions === undefined
        ? currentInstructions
        : {
            ...currentInstructions,
            systemHint: kept.start.systemHint,
            firstTurnLead: kept.start.firstTurnLead,
            instructions: {
              ...currentInstructions.instructions,
              ...(kept.start.injected === undefined ? {} : { injected: [...kept.start.injected] }),
              composed: kept.start.systemHint ?? kept.start.firstTurnLead ?? null,
              thisConversation: kept.given?.thisConversation
                ? {
                    text: kept.given.thisConversation.text,
                    spans: kept.given.thisConversation.sections,
                  }
                : undefined,
            },
          }
    // One toolset for the launch and its record, as at a start.
    const agentTools = this.agentToolsForSession(sessionId)
    // …and bounded as in `startSession` (102). Same bound for both: a reopen that never settles is
    // the same wedged slot as a launch that never settles, reached through the other button.
    // What a reopened Codex thread already holds is read alongside the resume, never before it: on
    // a long conversation the read takes seconds, and only what this life is owed depends on it.
    let leadsRead: Promise<readonly ThreadLeadRow[] | null> = Promise.resolve(null)
    const leadsDone = new AbortController()
    if (this.whyNotOurs(slot) !== null)
      throw new SessionUnavailable('lost-its-place', `session ${sessionId} lost its place`)
    const handle = await this.awaitLaunch(
      slot,
      { provider: row.provider, kind: 'resume' },
      async (startPhases) => {
        if (slot.launch.signal.aborted || this.whyNotOurs(slot) !== null)
          throw new SessionUnavailable('lost-its-place', `session ${sessionId} lost its place`)
        if (
          providerDescriptor(row.provider).contextPlacement === 'first-message' &&
          instructions?.firstTurnLead !== undefined
        ) {
          leadsRead = this.readThreadLeads(
            sessionId,
            Number.MAX_SAFE_INTEGER,
            AbortSignal.any([slot.launch.signal, leadsDone.signal]),
          ).catch(() => null)
        }
        if (builtInSkills && !builtInSkills.isCurrent()) throw new Error(BUILT_IN_SKILLS_FAILURE)
        const runtime = this.runtimeWithPlugins(rawRuntime, row.provider, row.profileId)
        return runtime.resume(row.ref, {
          startPhases,
          providerHome,
          ...(builtInSkills
            ? {
                builtInSkills: builtInSkills.context,
                ...(builtInSkills.sharedRoot
                  ? {
                      sharedSkillsRoot: builtInSkills.sharedRoot,
                      beforeSkillDiscovery: this.deps.beforeSkillDiscovery,
                    }
                  : {}),
              }
            : {}),
          approvalMode,
          signal: slot.launch.signal, // as in `startSession` (070)
          ...(reasoningEffort ? { reasoningEffort } : {}),
          model,
          ...(planMode ? { planMode } : {}),
          ...(planModeEnded ? { planModeEnded } : {}),
          ...(instructions?.systemHint ? { systemHint: instructions.systemHint } : {}),
          // ⛔ **Re-supplied, and for Claude this line is the ONLY way the tools come back** (307,
          // 347). A Codex home still holds its `[mcp_servers]` stanza across a restart; a Claude query
          // is new, so a resume that omitted this would produce a child whose tools had silently
          // vanished — indistinguishable, from any transcript, from a model that chose not to call
          // them. ⚠️ The field lives on the launch CONTEXT that both paths extend precisely so that
          // omitting it here is an act rather than an oversight.
          agentTools,
          // ⚑ **516 · re-resolved on a reopen, from the ROW's identity and the ROW's provider.** ⛔ Not
          // remembered from the launch: a grant a person removed while the conversation was closed
          // must not come back, which is the same direction standing rule 11 points in one column
          // over. ⚠️ `row.profileId` is nullable — an adopted row carries none — and
          // `externalMcpContext` answers `{}` for it. ⛔ **524 did not widen that**, and the reason is
          // in that function: *everyone's* means every identity, and an adopted conversation is
          // running as nobody.
          ...externalMcpContext(this.deps.store, row.provider, row.profileId),
          // 🔴 **W4.189 · and the folders its open pieces grant it** — a resume is a new process on
          // both providers, so one that forgot them would lose every grant.
          ...workFoldersIn(this.theWorkFoldersALaunchCarries(sessionId)),
        })
      },
    ).catch((error: unknown) => {
      leadsDone.abort()
      // 🔴 **724 · `717` F-2 — a folder that went since the row was written** — see
      // {@link aFolderThatIsGoneAsARefusal}. ⛔ Asked only now that the launch failed.
      throw this.aFolderThatIsGoneAsARefusal(error, row.ref.cwd, sessionId)
    })
    // The provider has answered: its leads read gets a short grace, then the whole text is owed.
    // An answer after that is dropped, and the read stops being waited on. A close or quit in the
    // grace ends it at once; the slot then reads as on its way out, and the handle goes back.
    const reopenedThreadLeads = await this.withinTheLeadsGrace(leadsRead)
    leadsDone.abort()

    // The same synchronous handover `createSession` makes, and for the same reason. See
    // {@link SessionSlot}: nothing may await between this check and `register`.
    const refused = this.whyNotOurs(slot)
    if (refused !== null) {
      await this.handBack(slot, handle)
      throw new SessionUnavailable('lost-its-place', `session ${sessionId} ${refused}`)
    }

    // 🔴 **F093 · R2 — what this launch gave its agent** — see `startSessionInProfile`'s own.
    if (builtInSkills && !builtInSkills.isCurrent()) {
      await this.handBack(slot, handle)
      throw new Error(BUILT_IN_SKILLS_FAILURE)
    }
    const readGave = this.whatALaunchGave(
      row.provider,
      sessionId,
      agentTools,
      handle.instructionSources ?? [],
      instructions,
      () => this.instructionContext(row.profileId, row.cwd, slot.spawnedBy, sessionId),
      handle.launchSettings,
      builtInSkills,
    )
    const retained = kept?.given
    const launchGave =
      retained == null || readGave === null
        ? readGave
        : {
            ...readGave,
            thisConversation: retained.thisConversation,
            ownNotesVersion: retained.ownNotesVersion,
            ...(kept?.start.systemHint === undefined
              ? {}
              : {
                  build: retained.build,
                  profileFile: retained.profileFile,
                  files: retained.files,
                  ownInstructionsVersion: retained.ownInstructionsVersion,
                }),
          }
    // A WINDOW, not the ledger (054). Reopening handed the renderer every event a session had ever
    // recorded: measured on the packaged app against a real 171-turn conversation, 27,251 entries
    // and 22.6 MB across IPC, 7.6 s to first paint, 1.5 GB peak. The rest is not lost and is not
    // fetched twice — `earlierHistory` pages back through the same ledger from `from`.
    //
    // Read the page and its seam at registration, so they include receipts committed while
    // starting the provider and exclude the new life's events.
    // A background resume seeds only core work relationships; its history is not delivered.
    let startingOrdinal: number
    let ancestryWindow: ReturnType<SessionStore['turnWindow']> | undefined
    let ancestryContext: ReturnType<SessionStore['ancestryContext']> | undefined
    let history: HistoryWindow
    try {
      startingOrdinal = this.deps.store.nextOrdinal(sessionId)
      ancestryWindow =
        page === 'not-read'
          ? this.deps.store.turnWindow(sessionId, {
              turns: HISTORY_WINDOW_TURNS,
              maxEvents: HISTORY_WINDOW_MAX_EVENTS,
            })
          : undefined
      ancestryContext =
        ancestryWindow === undefined
          ? undefined
          : this.deps.store.ancestryContext(
              sessionId,
              ancestryWindow.entries,
              ancestryWindow.entries.at(-1)?.ordinal ?? -1,
              HISTORY_WINDOW_MAX_EVENTS,
            )
      history =
        page === 'not-read' ? noPageBefore(startingOrdinal) : this.historyWindow(sessionId, {})
    } catch (error) {
      await this.handBack(slot, handle)
      throw error
    }

    const session = this.register(slot, {
      id: sessionId,
      provider: row.provider,
      cwd: row.cwd,
      providerHome,
      profileId,
      launchGave,
      promptStart: kept === null ? this.keptStart(instructions, model) : { from: kept.ordinal },
      restorePromptUpdates: true,
      retainedPromptBaseline:
        kept === null ? undefined : { ordinal: kept.ordinal, updates: kept.start.updates },
      createdApprovalMode: approvalMode,
      handle,
      sink,
      startingOrdinal,
      // ⚑ **A reopen, so everything before `startingOrdinal` is a previous life** (653) — and this
      // is the only moment the host knows where the seam is.
      continuesARecording: true,
      onRegistered: (registered) => {
        registered.workAncestryAfter =
          ancestryContext?.epochs.at(-1)?.after ??
          [...history.entries].reverse().find((row) => row.workAncestry !== undefined)?.workAncestry
            ?.after ??
          -1
        const rows =
          ancestryWindow === undefined
            ? [...history.entries.flatMap((entry) => [...(entry.ancestryContext ?? []), entry])]
            : [...(ancestryContext?.entries ?? []), ...ancestryWindow.entries]
        registered.workAncestry.seedRows(
          [...new Map(rows.map((row) => [row.ordinal, row])).values()].sort(
            (a, b) => a.ordinal - b.ordinal,
          ),
          ancestryContext?.epochs.at(-1) ??
            [...history.entries].reverse().find((row) => row.workAncestry !== undefined)
              ?.workAncestry ??
            history.workAncestry ?? { missing: [], truncated: false },
        )
        if (ancestryWindow !== undefined && ancestryContext !== undefined)
          registered.ancestrySeed = {
            from: ancestryWindow.from,
            through: ancestryWindow.entries.at(-1)?.ordinal ?? -1,
            context: ancestryContext,
          }
      },
      instructions: instructions?.instructions,
      ...(builtInSkills ? { builtInSkills } : {}),
      // The frozen lead is owed only if the native thread no longer holds it.
      ...(instructions?.firstTurnLead === undefined
        ? {}
        : {
            firstTurnLead: instructions.firstTurnLead,
            ...this.theLeadAReopenOwes(sessionId, row.provider, launchGave, reopenedThreadLeads),
          }),
    })
    this.takeQueuedCompaction(session, because === 'the-sign-in-was-renewed')
    // ⛔ **The row stops saying `ended`, because this conversation is running again** (179).
    //
    // Clear the terminal after the provider successfully starts, rather than beside `closeOpenTurn` before launch: a failed resume must keep its old state. `register` starts the pump after this synchronous line, so no new event is written against the old terminal. See `SessionStore.reopened`.
    this.record(session, () => this.deps.store.reopened(sessionId, this.now()), 'provider_session')
    // 🔴 **741 · …and a plan that was still OPEN at the close is released here** — the reopen left
    // it (R99, corrected), so the row says so, and the next reopen reads the same pair. ⚑ After the
    // launch, as `reopened` is: a reopen that failed leaves the row as it was.
    if (leftAtTheReopen)
      this.record(
        session,
        () => this.deps.store.endPlanMode(sessionId, this.now()),
        'provider_session',
      )
    // 🔴 **673 · the host's first row of every life it reopens** (`663` F1) — the seam `653`'s
    // renderer crosses, and the fold's drive reset (D-013): a life a killed app ended wrote no
    // terminal status. ⛔ The column written one line up is not a row, so the fold could never see
    // it. ⚑ It moves no piece (D-016c): a start is nothing to tell anybody.
    // ⚑ **D-004 · with why, when this app reopened it by itself** ({@link reopenOnARenewedSignIn}).
    // ⚑ …or this app stopped it to reopen it on the current sign-in, whichever start answers that
    // ({@link reopeningForWhatWaited}) — and then the life carries the loop guard
    // ({@link HostedSession.reopenedForWhatWaited}).
    const answeredWhatWaited = this.reopeningForWhatWaited.delete(sessionId)
    const why = because ?? (answeredWhatWaited ? 'the-sign-in-moved-on' : undefined)
    // A start that brought it back from the archive says so, and what brought it; the rest of its
    // tree carries on now that it has started.
    const broughtBack = this.finishItsReturnFromTheArchive(sessionId)
    const onAReplacedCopy = this.reopenedOnAReplacedCopy.delete(sessionId)
    this.publishOurs(session, {
      type: 'reopened',
      ...(why === undefined ? {} : { because: why }),
      ...(onAReplacedCopy && why === 'the-sign-in-was-renewed' ? { itsCopyWasReplaced: true } : {}),
      ...(broughtBack === undefined ? {} : { broughtBack }),
    })
    if (why === 'the-sign-in-moved-on') {
      session.reopenedForWhatWaited = { at: this.now(), stopped: false }
    }
    // ⚑ **D-017 · R4** — this life's questions outlive a stop ({@link LaunchedEvent}).
    this.publishOurs(session, {
      type: 'launched',
      ...this.renewalNotice(session.provider, loginRenewed),
    })
    if (session.compactionWhenIdle !== undefined) {
      // Keep the same request above this launch's read floor while its cut turn carries on.
      try {
        this.publishOurs(session, {
          type: 'pending_compaction',
          request: session.compactionWhenIdle,
        })
      } catch (error) {
        console.warn(
          `runtime host could not retain deferred compaction in ${session.id}: ${errorMessage(error)}`,
        )
      }
    }
    // ⚑ **D-017 · R3** — what waited for this start goes first.
    this.putBackWhatWaitedForThisStart(session)
    // 🔴 **D-042 · R1 — a row that named no pair records the one this start named**, so the next
    // start replays it — ⚑ written only when it moved, through the two writers a change uses. ⛔ The
    // person's stamp is not touched: nobody chose this pair here.
    if (model !== recordedModel) {
      this.record(session, () => this.deps.store.setModel(sessionId, model), 'provider_session')
    }
    if ((reasoningEffort ?? null) !== (recordedEffort ?? null)) {
      this.record(session, () =>
        this.deps.store.setReasoningEffort(sessionId, reasoningEffort ?? null),
      )
    }

    return this.discloseReopened(session, row, {
      history,
      handover: 'resumed',
      // ⚑ **Not needed on a RESUME, and proven rather than assumed** (653). The window above was
      // read before registration, so every entry in it is the previous life and the life
      // begins exactly where the page ends — which is what the renderer already takes as the epoch
      // (`record.liveFrom = record.nextOrdinal`). ⛔ Sending it here as well would be a second
      // answer to a question the page already answers; `a-woken-conversation-drawn-as-ended.test.ts`
      // pins that the two agree.
      liveFrom: null,
      // ⚑ Not needed for the same reason: what the new life does arrives after the page, as itself.
      asHandedOver: null,
      // ⚠️ **A resumed conversation comes back with an EMPTY queue, deliberately** (077). A message
      // queued before the app closed was recorded `abandoned` at teardown and is in the transcript
      // as such; re-arming it here would send something the user wrote in a session that has since
      // ended, minutes or days later, without their asking again. The transcript offers it back —
      // this does not send it.
      //
      // ⚠️ This is the ONE field a re-attach must not share with a resume, which is why it is a
      // parameter rather than a constant inside {@link discloseReopened} (100): a session that never
      // stopped may have a message genuinely waiting on its running turn, and reporting an empty
      // mailbox for it would tell the composer nothing is queued while something is.
      queued: [],
      // ⛔ **Read from the slot, and 373 is what made that matter** (349). It was `false` for every
      // reopened conversation, and 349 refused to hard-code it anyway — *"that would put 340's
      // ruling in a second place, where it would go on saying `false` if the reservation ever
      // stopped."* ⚑ The reservation stopped: a reopened child of a spawn discloses `true` here,
      // and this line needed no edit to start saying so. ⚡ One field, asked twice.
      hasACommander: slot.commandedBy !== null,
      // ⚑ **523 · a REOPEN reserves a fresh slot for whatever asked**, and the origin here is the
      // reservation's own answer — {@link SessionSlot.bornWithoutASurface}: `true` for a reopen with
      // no surface (652), and since `661` `true` for an agent's child WHOEVER reopened it, because
      // the recorded parent says an agent asked for it (`656` F2). ⚠️ `false` only for a conversation
      // a person created, reopened by a window — whose departure ends it. ⛔ Read off the slot
      // rather than written as a literal, for the reason the line above is.
      startedWithoutAWindow: slot.bornWithoutASurface,
      mayHandItBack: mayHandBack(slot, sink),
    })
  }

  /**
   * What a conversation the renderer is being handed DISCLOSES about itself — one definition, for
   * both ways of being handed one (100).
   *
   * Extracted because there are now two: {@link reopenSession}, which resumed a recording, and
   * {@link attachHeldSession}, which hands back a session that never stopped. Every field but the
   * parameters is the same question asked of the same registered session, and two literals
   * answering it separately is how a field ends up in one and not the other — the shape 076 already
   * paid for once, in `publishStateIfChanged`.
   *
   * Read off the SESSION and the ROW, never off the handle-and-locals the resume happened to have:
   * that is what makes it usable by a caller that did no spawning and holds no locals.
   */
  private discloseReopened(
    session: HostedSession,
    /**
     * ⚠️ **Narrowed to the three fields this reads** (172), so the two callers can hand it what
     * each of them actually has: a resume has the full {@link ResumableSession} it is reopening
     * from, and an attach has {@link LiveSessionRow} — the same row, without the requirement that
     * the provider has already named the conversation.
     */
    row: LiveSessionRow,
    options: {
      history: HistoryWindow
      queued: readonly QueuedMessageDisclosure[]
      /** Which of the two this is — see {@link ResumedSession.handover}. */
      handover: SessionHandover
      /**
       * 🔴 **Where THIS life began, when the window being handed over can reach back past it**
       * (653) — see `ResumedSession.liveFrom`.
       *
       * ⛔ **A parameter, NOT read off `session.liveFrom` here — and not for {@link hasACommander}'s
       * reason.** This function can reach the session; what it cannot know is WHICH hand-over it is
       * building, and the two callers answer differently for the same session: a resume passes
       * `null` on purpose (its page ends at the seam, so the renderer already has it) while an
       * attach or a claim passes `session.liveFrom`. ⚠️ Reading it here would put the key on every
       * resume. `null` writes NO key at all, so a hand-over with no previous life is byte-for-byte
       * what it was before this field existed.
       */
      liveFrom: number | null
      /**
       * 🔴 **What the host knew of it as of the page's last row** — see
       * `ResumedSession.asHandedOver`.
       *
       * ⛔ **A parameter, for {@link liveFrom}'s reason**: an attach or a claim reads it in the same
       * synchronous block as the page, and a resume passes `null`, because its page ends where the
       * new life begins. `null` writes no key.
       */
      asHandedOver: Pick<ConversationAtWork, 'status' | 'told'> | null
      /**
       * 🔴 **Whether an agent may still drive the conversation being handed over** (349) — see
       * `CreatedSession.hasACommander`.
       *
       * ⛔ **A parameter, because this function cannot reach the slot and must not guess.** It is
       * given a {@link HostedSession} and a row; `commandedBy` lives on the SLOT, and both callers
       * have one. ⚠️ Defaulting it here would make the claim path — the one path where a person is
       * handed a conversation an agent commissioned — the one that answers `false` by omission.
       */
      hasACommander: boolean
      /**
       * 🔴 **The two questions `519` item 3 asked to be exposed** (523) — see
       * `CreatedSession.startedWithoutAWindow` and `CreatedSession.mayHandItBack`.
       *
       * ⛔ **Parameters, for {@link hasACommander}'s reason exactly, and the second one needs a
       * caller as well as a slot.** `bornWithoutASurface` lives on the SLOT and releasability is a
       * question about a slot AND the sink being handed the conversation; this function is given
       * neither. ⚠️ **And this is the path where defaulting would be worst**: the claim is the
       * hand-over where both are `true` for a conversation nobody asked this window to hold — the
       * other, since `661`, is a window's reopen of an agent's child — so a `false` by omission
       * would hide the control on exactly the conversations it exists for.
       */
      startedWithoutAWindow: boolean
      mayHandItBack: boolean
    },
  ): ResumedSession {
    return {
      sessionId: session.id,
      provider: session.provider,
      cwd: session.cwd,
      providerHome: session.providerHome,
      // The RECORDED profile, resolved the same way the resume resolves it — null means a row that
      // predates profiles, and {@link DEFAULT_PROFILE_ID} is what this app answers for one.
      // ⛔ **620 · this named that answer `default`**, the word `592` renamed — see the longer note
      // on the resume path, which is the derivation this line says it matches.
      profileId: row.profileId ?? DEFAULT_PROFILE_ID,
      ref: session.handle.ref ?? row.ref,
      config: this.deps.readProviderConfig(session.provider, session.providerHome),
      // ⚠️ Off the SESSION, so a re-attach and a reopen answer identically (158): a reopen read the
      // files a moment ago, a re-attach reports what the running session was launched with, and
      // neither re-reads to fill this in.
      instructions: instructionsFor(session),
      ...approvalDisclosure(session),
      // A conversation reopened mid-plan comes back with its bar (060) — the durable half of the
      // gesture is what makes that possible, and its absence is what made 057's gap permanent.
      planNeedsGoAhead: session.handle.planNeedsGoAhead,
      // The settings a resumed conversation comes back with (076) — read from the handle, which
      // was seeded from the persisted row, so a change made before the restart survives it.
      settings: settingsDisclosure(session),
      queued: this.providerLimitDisclosures(session, options.queued).queued,
      // `ask` here is OUR choice, not a recorded fact, whenever the row does not know. Saying
      // which it is stops the header presenting a safe default as something the session was
      // actually run with (087: an adopted session's history is not ours to describe).
      //
      // `createdApprovalMode` is the mode this session was actually opened with, which is exactly
      // what the resume computed and passed to `register` — so this reads the same value from the
      // session rather than from a local the attaching caller does not have.
      ...(row.approvalMode === null
        ? {
            approvalNote: `${describeApprovalMode(session.provider, session.createdApprovalMode)} — chosen now; how this session originally ran was never recorded`,
          }
        : {}),
      // ⛔ **The FULL projection, and passing the tracker's bare state here was 148 H5** (149). A
      // hand-over is the first thing a reconnecting renderer is told, and it was told a liveness with
      // no `signInSuperseded` in it — so the window that reloaded to get unstuck lost the one control
      // that would have unstuck it, while every message stayed refused by a latch that had not
      // changed. See {@link livenessFor}.
      liveness: livenessFor(session),
      ...this.providerBlockDisclosure(session.id, session.provider),
      history: options.history,
      handover: options.handover,
      // ⛔ **Absent rather than `null`** (653): a key written as `null` would change the bytes of
      // every hand-over that has no previous life, which is every spawned and every created one.
      ...(options.liveFrom === null ? {} : { liveFrom: options.liveFrom }),
      // ⚑ On every attach and claim, and on no resume — see the option's docblock above.
      ...(options.asHandedOver === null ? {} : { asHandedOver: options.asHandedOver }),
      hasACommander: options.hasACommander,
      // ⚑ **Both from the caller, both about the slot, neither guessed** — see the option
      // docblocks above and `CreatedSession.startedWithoutAWindow`.
      startedWithoutAWindow: options.startedWithoutAWindow,
      mayHandItBack: options.mayHandItBack,
    }
  }

  /**
   * **Hand back a session the host is already running, to the surface that lost it** (100).
   *
   * ⛔ The report: *"I wanted to resume the previous conversation. I got: session is already open."*
   * Measured, on the reporter's own instance — the host held a live, registered session whose
   * provider child was still running, while the renderer showed *"Nothing running"* and offered the
   * conversation under Reopen. The renderer's open list is memory of what THIS window itself
   * started; nothing ever reconciles it against the host, and there was no way to ask. So the two
   * halves of one pairing could come apart, and the only move left was quitting the app.
   *
   * **This is not "resume a session that is open" — nothing is resumed.** No provider is asked for,
   * no {@link Launch} is opened, no reservation is taken and `pumpEvents` is not started again: the
   * session, its handle, its launch and its single pump are exactly the ones already running. That
   * is what makes it safe next to 070, whose whole subject is never putting two providers on one
   * transcript. A second provider is the thing this path conspicuously does not create.
   *
   * ⚠️ **Synchronous, and it has to be.** The history is read from the ledger and the sink is
   * swapped in the same block with nothing awaited between them, so an event cannot land in the gap
   * — arriving before the read it is in the history and goes to the old sink, arriving after it is
   * live to the new one. An `await` here would make "duplicated" and "dropped" both reachable, and
   * neither would be reliably reproducible. It is the same rule {@link SessionSlot} states for the
   * `closing` check and `register`.
   *
   * Returns null when there is nothing to attach, leaving every refusal to {@link reserve} — one
   * place decides what a caller is told, as before.
   *
   * 🔴 **And since 336 it is also the CLAIM.** A first claim and a re-attach differ in exactly one
   * question — {@link mayClaim} instead of {@link mayControl} — and in one extra assignment. Every
   * other line is the same and has to be: the history is read before the swap, nothing is awaited
   * across it, no second provider is created, and the disclosure is built by
   * {@link discloseReopened}. ⛔ **Two copies of this block would be two places that decide what a
   * handed-over conversation is told**, and 169 §1 is that a rule spelled twice drifts — here the
   * drift would be a claimed session that comes back without its queued message, or with a resume's
   * corrections applied to a conversation that never stopped.
   */
  private attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    /**
     * ⚠️ **Which question to ask of the owner, and it must be a parameter rather than derived.**
     * *"Is this nobody's?"* is answerable here — but answering it whenever it happens to be true
     * would make {@link attachOpenSessions} claim, on arrival, every session nobody asked for, for
     * whichever window reloaded first. A claim is a gesture somebody makes deliberately, by id.
     */
    how: 'attach' | 'claim',
  ): ResumedSession | null {
    const slot = this.slots.get(sessionId)
    if (slot === undefined) return null
    const session = slot.session
    // Reserved but not registered: there is no session to hand back, and `reserve` says so with
    // the elapsed time.
    if (session === null) return null
    // The SAME two doors {@link settleTeardown} and `reserve` watch. A session on its way out must
    // not be handed to anyone: its provider is stopping, its ledger is about to be terminalized,
    // and the caller would be given a handle that is already refusing messages.
    if (onItsWayOut(slot)) {
      return null
    }
    // ⚠️ **062's refusal survives, and this is the line that keeps it.** *"The loser is TOLD rather
    // than silently attached to the winner's session. Joining would hand a second window a session
    // whose events go to somebody else's sink."* Attaching is for the surface that ALREADY owns
    // this session and has lost sight of it — never for a second one.
    //
    // ⛔ **And a claim does not weaken it** (336 §2.3, *"what stops a second window claiming a
    // session that already has an owner?"*). {@link mayClaim} is true only of a `null` owner, so the
    // second window asking to claim a session the first one already claimed is refused by the same
    // field, in the same place, on its way through the same door.
    if (!(how === 'claim' ? mayClaim(slot) : mayControl(slot, sink))) return null
    // ⛔ **`findLive`, and `find` was 172's second half** (measured live, in my own instance).
    //
    // The comment that stood here said *"a live session whose row is gone should be impossible —
    // the row is written before the pump starts and only removed with the session"*. Every word of
    // that is still true, and the code under it was still wrong: `find` does not answer *"is there
    // a row"*, it answers *"is there a row RESUME can use"*, and its first line drops any row whose
    // `external_ref` is null. A Claude session has no ref until its first turn's init — the host's
    // own `createSession` says so — so for the whole of that first turn this returned null and a
    // LIVE conversation could not be handed back to the window that started it. Measured: the
    // renderer asked, `attachOpenSessions` walked its slot, and the answer was `[]`.
    //
    // ⚠️ **The ref is not what a hand-over needs.** The session is running: `session.handle.ref` is
    // the live answer, and this row is only asked for the three RECORDED facts beside it — the
    // profile, the mode it was created with, and the ref if the handle has none yet. `findLive`
    // is that question, and it is a different one from resume's.
    const row = this.deps.store.findLive(sessionId)
    // A live session with no row at all is still impossible, and still refused rather than invented.
    if (!row) return null

    // Read BEFORE the swap, in the same synchronous block — see the note above.
    const history = this.historyWindow(sessionId, {})
    // ⚑ **…and what it is doing as of that page's last row**: the tracker moves with each row its
    // provider sends, in the call that writes it. ⛔ Not `handle.status()`, which is the runtime's
    // own and can be ahead of what the host has written.
    const { status, told } = session.beingDone.current
    // 🔴 **The ownership claim, and it is one assignment inside the block that is already
    // synchronous** (336 §3, F6). The docblock's sentence about the history and the swap —
    // *"arriving before the read it is in the history and goes to the old sink, arriving after it is
    // live to the new one"* — is exactly what has to stay true of the OWNER too, and it does because
    // this line has no `await` on either side of it. ⚠️ An event recorded before this instant is in
    // `history`; an event recorded after it is delivered to `sink`; there is no third case, so
    // 336 §3's *"recorded before the claim and published after it must still arrive in ordinal
    // order"* holds for the same reason it held for the re-attach.
    if (how === 'claim') {
      slot.ownerId = sink.ownerId
      // 🔴 **The declaration, copied at the instant ownership is taken** (349) — on the next
      // line, inside the same synchronous block, for the same reason the owner is written here at
      // all. ⛔ **This is the whole rail.** An agent that presents a sink may still claim, still
      // receive and still command; what it cannot do is become a person by owning, because the
      // fact the answer door reads is the one the SINK declared, not one the id implies. ⚠️ **Not
      // in the `attach` branch**, because an attach does not change who owns the session and must
      // not change what is true of that owner.
      slot.ownerIsAPerson = sink.aPersonIsBehindIt
      // 🔴 **534 · the row has moved from *nobody is watching it* to *open in a window*, so say so.**
      //
      // ⛔ **Inside the `claim` branch only**, because an ATTACH does not change who owns the
      // session — {@link runningStateOf} reads `slot.ownerId` and an attach leaves it exactly where
      // it was. ⚑ **And it is what lets `RuntimeScreen`'s own pair of refreshes go**: the window
      // that claimed learns from here rather than from remembering to ask, and so does any other
      // surface drawing the same row.
      this.theWorldMoved('conversations')
    }
    // ⚠️ **NOT `closeOpenTurn`.** The resume path closes an orphan turn as `unknown` because it is
    // reopening a recording nobody watched end. This session never stopped: a turn that is open here
    // is open because it is RUNNING, and closing it would write a false ending into a live ledger.
    session.sink = sink
    // ⛔ **The dedupe key belongs to the SINK, and 148 H5's second half is that nothing said so.**
    // `publishStateIfChanged` compares against what it last sent — to a renderer that no longer
    // exists — and it advances the key even when the sink is DEAD, so a change made across a reload
    // is recorded as delivered to a surface that was never there. The hand-over below now carries the
    // full state, which is what actually repairs the reconnect; this is what stops the next change
    // after it from being suppressed as "unchanged" against a window that never saw the last one.
    session.lastDisclosures = ''
    return this.discloseReopened(session, row, {
      history,
      // ⚠️ **The field the renderer branches on** (100, found in review). Nothing here stopped, so
      // the corrections a reopen applies — settling the pending cards, clearing the activity,
      // stopping the sub-agents, closing the tool calls — would every one of them be a claim about
      // a running conversation that is false.
      handover: 'attached',
      // 🔴 **653 · the one fact `attached` cannot carry.** *"Nothing is resumed here"* is still
      // true — no provider is asked for — but the conversation being handed back may itself have
      // been REOPENED earlier: by a window whose store has since been rebuilt without a navigation
      // (HMR — a real reload closes it instead), or with no window at all and now claimed. Its window then ends one life with `session: ended` and begins another, and
      // without the seam the renderer folds the ending as the present. ⚑ `null` — no key — for a
      // conversation in its first life, which is every spawn and every create.
      liveFrom: session.liveFrom,
      // ⚑ Its page can begin after the status that opened the running turn — see
      // `ResumedSession.asHandedOver`.
      asHandedOver: { status, told },
      // The real one, unlike a resume's deliberate empty list (077): this session never stopped, so
      // a message waiting on its running turn is still waiting, and the composer has to know.
      queued: this.providerLimitDisclosures(session).queued,
      // 🔴 **The disclosure §4.5 asks for, on the path it was asked for** (349). This is the claim
      // — a person taking over a conversation an agent commissioned — and the fact they were not
      // being told is that the agent can still send into it. ⚠️ Read from the slot in the same
      // synchronous block the owner is written in, so what the person is told and what they now own
      // are one instant.
      hasACommander: slot.commandedBy !== null,
      // 🔴 **The hand-over `523` exists for, and where both of these are `true`** — with, since
      // `661`, a window's reopen of a conversation an agent asked for (`reopenSession`). ⚠️ Read
      // from the slot in the same synchronous block the owner is written in — three lines up — so
      // *what this person now owns* and *what they are told they may give back* are one instant.
      // ⛔ `mayHandBack` and not a second spelling of it: the door that refuses the gesture and the
      // field that offers it read one function, so a control cannot be drawn on a press that would
      // be refused (`169` §1).
      startedWithoutAWindow: slot.bornWithoutASurface,
      mayHandItBack: mayHandBack(slot, sink),
    })
  }

  /**
   * **Every session this surface owns and may have lost sight of** (100).
   *
   * The renderer's list of open conversations is its own memory; this is the only way to ask what
   * the host actually holds. Called when a window's store is built — including the one Vite's HMR
   * builds after disposing the last, which is the door the report came through — so the two can
   * disagree for as long as one round trip takes, and no longer.
   *
   * Synchronous for the same reason {@link attachHeldSession} is, and it walks the slots ONCE: a
   * list followed by a separate attach would leave a window in which a session could go away
   * between being named and being handed over, and the caller would be told about a session it
   * could never get.
   */
  attachOpenSessions(sink: RuntimeEventSink): ResumedSession[] {
    const attached: ResumedSession[] = []
    for (const slot of this.slots.values()) {
      if (!mayControl(slot, sink)) continue
      const session = this.attachHeldSession(slot.id, sink, 'attach')
      if (session !== null) attached.push(session)
    }
    return attached
  }

  private readonly windowLooksAndClaims = new WindowLooksAndClaims(() => this.deps, {
    slots: () => this.slots,
    now: () => this.now(),
    lookingAtItsRecord: () => this.lookingAtItsRecord,
    startupRepairs: () => this.startupRepairs,
    ownedWaits: () => this.ownedWaits,
    replacedBy: () => this.replacedBy,
    closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
    settledWithin: (promise, ms) => settledWithin(promise, ms),
    beginOwnedWait: (ownerId) => this.beginOwnedWait(ownerId),
    settleBeforeUse: (owner) => this.settleBeforeUse(owner),
    refusalsTranslated: (run, reopening) => this.refusalsTranslated(run, reopening),
    assertSurfaceIsStillThere: (waiting, sessionId) =>
      this.assertSurfaceIsStillThere(waiting, sessionId),
    settleTeardown: (sessionId, untilGone) => this.settleTeardown(sessionId, untilGone),
    attachHeldSession: (sessionId, sink, how) => this.attachHeldSession(sessionId, sink, how),
    refusalTranslated: (error, refused) => this.refusalTranslated(error, refused),
    providerHomeFor: (session) => this.providerHomeFor(session),
    composesInItsOwnHome: (providerHome) => this.composesInItsOwnHome(providerHome),
    instructionContext: (profileId, cwd, parentSessionId, conversation) =>
      this.instructionContext(profileId, cwd, parentSessionId, conversation),
    canFirstStartAsANormalConversation: (row) => this.canFirstStartAsANormalConversation(row),
    prepareInitialProviderLimitFacts: () => this.prepareInitialProviderLimitFacts(),
    providerBlockDisclosure: (conversation, provider) =>
      this.providerBlockDisclosure(conversation, provider),
    historyWindow: (sessionId, options) => this.historyWindow(sessionId, options),
    runningStateOf: (sessionId) => this.runningStateOf(sessionId),
    theWorldMoved: (what) => this.theWorldMoved(what),
    recordedHandover: (sessionId, sink) => this.recordedHandover(sessionId, sink),
  })

  look(sessionId: string, sink: RuntimeEventSink, claim: boolean): Promise<ResumedSession> {
    return this.windowLooksAndClaims.look(sessionId, sink, claim)
  }

  stopLooking(sessionId: string, ownerId: string): void {
    this.windowLooksAndClaims.stopLooking(sessionId, ownerId)
  }

  private recordedHandover(sessionId: string, sink: RuntimeEventSink): ResumedSession {
    return this.windowLooksAndClaims.recordedHandover(sessionId, sink)
  }

  claimSession(sessionId: string, sink: RuntimeEventSink): ResumedSession {
    return this.windowLooksAndClaims.claimSession(sessionId, sink)
  }

  releaseSession(sessionId: string, by: CallerIdentity): ReleasedSession {
    return this.windowLooksAndClaims.releaseSession(sessionId, by)
  }

  unclaimedSessions(): UnclaimedSession[] {
    return this.windowLooksAndClaims.unclaimedSessions()
  }

  private release(slot: SessionSlot): void {
    this.windowLooksAndClaims.release(slot)
  }

  private readonly registration = new RegistrationAndLedger(() => this.deps, {
    deliveryFailures: () => this.deliveryFailures,
    launches: () => this.launches,
    livesWithUnrecordedWrites: () => this.livesWithUnrecordedWrites,
    lookingAtItsRecord: () => this.lookingAtItsRecord,
    observedLedgerWrites: () => this.observedLedgerWrites,
    ownedWaits: () => this.ownedWaits,
    providerFailedWith: () => this.providerFailedWith,
    providerLimitFacts: () => this.providerLimitFacts,
    providerLimitLives: () => this.providerLimitLives,
    slots: () => this.slots,
    wakeUps: () => this.wakeUps,
    now: () => this.now(),
    close: (sessionId, by) => this.close(sessionId, by),
    emit: (session, message) => this.emit(session, message),
    explicitNoticeFromItsLastTurn: (id) => this.explicitNoticeFromItsLastTurn(id),
    finalize: (session, ending) => this.finalize(session, ending),
    forgetItsWakeUp: (conversation) => this.forgetItsWakeUp(conversation),
    identityOf: (session) => this.identityOf(session),
    itsStartWasMade: (conversation, wakeUp) => this.itsStartWasMade(conversation, wakeUp),
    letGoOfJobsItNeverRestored: (session, until) => this.letGoOfJobsItNeverRestored(session, until),
    limitAccountOf: (conversation, at) => this.limitAccountOf(conversation, at),
    moveTheListing: () => this.moveTheListing(),
    providerLimitDisclosures: (session) => this.providerLimitDisclosures(session),
    pumpEvents: (session) => this.pumpEvents(session),
    recordLimitAccount: (session) => this.recordLimitAccount(session),
    release: (slot) => this.release(slot),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    stopLooking: (sessionId, ownerId) => this.stopLooking(sessionId, ownerId),
    takeWhatItHolds: (holder) => this.takeWhatItHolds(holder),
    tellAboutWorkItGaveOut: (session) => this.tellAboutWorkItGaveOut(session),
    theQuestionsTheStopOfItsLastTurnEnded: (sessionId) =>
      this.theQuestionsTheStopOfItsLastTurnEnded(sessionId),
    theWorldMoved: (what) => this.theWorldMoved(what),
    whatWasReported: (sessionId) => this.whatWasReported(sessionId),
    whenAPersonLastWroteIn: (sessionId) => this.whenAPersonLastWroteIn(sessionId),
    record: (session, write, table) => this.record(session, write, table),
    rememberLedgerOrdinal: (session, ordinal) => this.rememberLedgerOrdinal(session, ordinal),
    showWriteFailure: (session, error) => this.showWriteFailure(session, error),
    takeLedgerOrdinal: (session) => this.takeLedgerOrdinal(session),
    writeRecord: (sessionId, table, write) => this.writeRecord(sessionId, table, write),
  })

  private register(
    slot: SessionSlot,
    options: Parameters<RegistrationAndLedger['register']>[1],
  ): HostedSession {
    return this.registration.register(slot, options)
  }

  /** A failed write ends this operation; the next operation still gets its own attempt. */
  private record(session: HostedSession, write: () => void, table = 'events'): void {
    this.registration.record(session, write, table)
  }

  /** {@link record} for an awaited command, which keeps its own transaction. */
  private async recordCommand(
    session: HostedSession,
    command: () => Promise<void>,
    table = 'events',
    saying?: string,
  ): Promise<void> {
    try {
      await command()
    } catch (error) {
      throw this.registration.failedWrite(session.id, table, error, saying)
    }
  }

  private writeRecord<T>(sessionId: string, table: string, write: () => T): T {
    return this.registration.writeRecord(sessionId, table, write)
  }

  private showWriteFailure(session: HostedSession, error: RecordWriteFailed): void {
    this.registration.showWriteFailure(session, error)
  }

  private readonly livesWithUnrecordedWrites = new WeakSet<HostedSession>()

  private deliveryFailures: { session: HostedSession; errors: RecordWriteFailed[] } | null = null

  private readonly observedLedgerWrites = new WeakMap<HostedSession, object>()

  private takeLedgerOrdinal(session: HostedSession): number {
    return this.registration.takeLedgerOrdinal(session)
  }

  private rememberLedgerOrdinal(session: HostedSession, ordinal: number): void {
    this.registration.rememberLedgerOrdinal(session, ordinal)
  }

  async closeSessionsForOwner(ownerId: string, ending?: 'it-comes-back'): Promise<void> {
    await this.registration.closeSessionsForOwner(ownerId, ending)
  }

  get closing(): boolean {
    return this.registration.closing
  }

  heldRootCounts(): string {
    const { incidents, routes, pending: pendingWindowReads } = this.windowReads.held()
    return (
      `filesToSayEntries=${this.filesToSay.length} stateSaidEntries=${this.stateSaid.size} ` +
      `waitEntries=${this.waitAsLastRead.size} workOutEntries=${this.workOutAsLastRead.size} ` +
      `contextEntries=${this.contextAsLastRead.size} heldEntries=${this.heldAsLastRead.size} ` +
      `incidentOwnerRows=${incidents?.kind === 'incidents' ? incidents.owners.length : 0} ` +
      `routeRows=${routes?.kind === 'routes' ? routes.routes.length : 0} ` +
      `routedToKeys=${this.routedTo?.size ?? 0} ` +
      `listingResumableRows=${this.listingKept?.resumable.length ?? 0} ` +
      `listingUnresumableRows=${this.listingKept?.unresumable.length ?? 0} ` +
      `listingAnswerEntries=${this.workspaceAnswers.listingAnswerEntries} pendingWindowReads=${pendingWindowReads}`
    )
  }

  /**
   * Close everything — the app is quitting and no provider child may outlive it.
   *
   * ⚠️ **Admission is closed FIRST**, before anything is awaited (062). A `createSession` that
   * arrives after the map has been read would otherwise start a provider this pass has already
   * walked past, and the quit would complete with a child still running.
   *
   * Every slot, not every session: a provider that is still starting is closed through the same
   * call, which waits for it to arrive and hands it straight back.
   *
   * **Two waits now, not one** (070, from 068 findings 2 and 7), and the second is the one that was
   * missing entirely. `closeAdmission` refuses AND cancels — so a launch in flight is torn down
   * rather than merely walked past — and `pending()` then waits for what that cancellation started.
   * A model probe lives only in that second wait: it has no slot, spends up to fifteen seconds with
   * a real provider child, and until now was invisible to every part of this method.
   *
   * ⚠️ **Beside the sessions, not after them — and the review is why.** Sequentially, a session
   * whose stop timed out was waited for TWICE: once inside its own teardown, and again here on the
   * very same `handle.close()` promise, taking the worst-case quit from 2× `closeDrainTimeoutMs` to
   * 3×. Run together they overlap, so the bound is unchanged and only the launches nothing else was
   * waiting on — the probes — extend anything. `pending()` is snapshotted BEFORE the sessions close
   * for the same reason admission is: nothing new can be admitted after this line, so the snapshot
   * is complete, and taking it late would race a session that finished early out of the picture.
   */
  recordOpenForQuit(): Promise<void> {
    if (this.quitRecorded) return this.quitClosedRecorded
    this.quitRecorded = true
    try {
      this.sessionSettings.keepThePendingPicks()
      const closing = this.whatTheQuitCloses()
      this.keepTheTurnsTheQuitCuts(closing)
      this.quitClosedRecorded = this.recordWhatTheQuitClosed(closing)
      this.keepTheUsage()
    } finally {
      this.launches.closeAdmission()
      this.windowReads.rejectWaiters()
      this.workReconciler?.close()
    }
    return this.quitClosedRecorded
  }

  private quitRecorded = false
  private pickSaves: Promise<PromiseSettledResult<void>[]>[] | undefined

  /** The quit's record of what it closed; it never rejects, and `closeAll` waits for it. */
  private quitClosedRecorded: Promise<void> = Promise.resolve()

  private closingAll: Promise<void> | undefined

  closeAll(): Promise<void> {
    return (this.closingAll ??= this.closeAllOwned())
  }

  private async closeAllOwned(): Promise<void> {
    this.scheduleStartsClosed = true
    this.waitingCount.close()
    const readersClosed = Promise.allSettled(
      [
        () => this.deps.memoryKnowledge?.close(),
        () => this.deps.limitsReader?.close(),
        () => this.deps.workSearchReader?.close(),
        () => this.deps.pastWorkSearchReader?.close(),
        () => this.deps.windowReader?.close(),
        () => this.deps.filesLibraries?.close(),
        () => this.deps.teamProfileGraphs?.close(),
      ].map((close) => Promise.resolve().then(close)),
    )
    const failures: unknown[] = []
    let confirmed = false
    try {
      this.startupSteps = undefined
      this.startupStep = undefined
      this.startupRepairs.clear()
      this.finishStartup = undefined
      this.recordOpenForQuit()
      this.stopHearingCommits()
      this.deps.store.closePastWorkSearch?.()
      this.deps.closeSharedSkills?.()
      this.windowIncidentReads.invalidate()
      this.windowReads.forgetKept()
      clearInterval(this.reconciliationTimer)
      clearTimeout(this.windowCheckpointTimer)
      this.launches.closeAdmission()
      if (this.providerLimitExpiry !== null) clearTimeout(this.providerLimitExpiry)
      this.providerLimitExpiry = null
      this.providerLimitFacts.invalidate()
      this.signInReopens.close()
      const signIns = [...this.signIns.values()]
      this.signIns.clear()
      const signInsClosed = await Promise.allSettled(
        signIns.map(({ signIn }) => this.boundedCancel(signIn)),
      )
      for (const result of signInsClosed)
        if (result.status === 'rejected') failures.push(result.reason)
      // ⚑ **D-029 · no wake-up outlives the quit** — the next launch reads the ledger again. ⚠️ One
      // that fires first already starts nothing: admission closed on the first line.
      for (const conversation of [...this.wakeUps.keys()]) this.forgetItsWakeUp(conversation)
      // ⚑ **F074 — nor a reset's timer**: the next launch reads the walls again.
      for (const { timer } of this.theResets.values()) clearTimeout(timer)
      this.theResets.clear()
      const terminated = settledWithin(this.launches.pending(), this.closeDrainTimeoutMs * 2)
      const sessionsClosed = await Promise.allSettled(
        [...this.slots.keys()].map((id) => this.close(id, THE_APP_ITSELF)),
      )
      for (const result of sessionsClosed)
        if (result.status === 'rejected') failures.push(result.reason)
      confirmed = await terminated
    } catch (error) {
      failures.push(error)
    } finally {
      await this.quitClosedRecorded
      if (this.startupAdvance !== undefined) await Promise.allSettled([this.startupAdvance])
      const pickSaves = (await Promise.all(this.pickSaves ?? [])).flat()
      for (const result of [...(await readersClosed), ...pickSaves])
        if (result.status === 'rejected') failures.push(result.reason)
      while (this.agentKnowledgeOperations.size > 0)
        await Promise.allSettled(this.agentKnowledgeOperations)
      // An admitted deletion may still be stopping a conversation before it forgets its attempts.
      for (const stopWaiting of this.recordDeletions.values()) stopWaiting()
      await Promise.allSettled(this.recordDeletions.keys())
      for (const result of await Promise.allSettled([this.flushInFlight]))
        if (result.status === 'rejected') failures.push(result.reason)
      try {
        await this.finishScheduleReservations()
      } catch (error) {
        failures.push(error)
      }
      await this.scheduleAttemptBook.drain()
    }
    if (failures.length) throw new AggregateError(failures, 'Runtime shutdown did not finish')
    // Bounded like every other wait a quit makes, and for the same reason: one adapter that will not
    // let go must not be able to hold the whole application open. What the bound costs is the same
    // thing it costs in `doStopProvider` — the guarantee that the child is down BY NOW — and the
    // registry keeps owning it either way, so nothing is quietly declared dead.
    //
    // The size is re-read rather than remembered, and the count is checked before the sentence is
    // written: entries clear on microtasks, so a launch that settled in the same tick as the bound
    // expiring would otherwise be announced as an outstanding process that is already gone.
    const outstanding = this.launches.size
    if (!confirmed && outstanding > 0) {
      console.warn(
        `runtime host: ${outstanding} provider launch(es) had not confirmed termination within ` +
          `${this.closeDrainTimeoutMs * 2}ms — a provider process may still be running`,
      )
    }
  }

  /**
   * 🔴 **692 · R34a — the conversations the QUIT is about to close, and only those** (PM ruling
   * R34).
   *
   * Conversations ended solely by a graceful quit must return open on the next launch, including after an update restart. Preserve that cause rather than treating them as conversations the person closed.
   *
   * ⚑ **Who is on the list: a registered conversation that nothing else was already ending.**
   *  - ⛔ **not one still STARTING** — it never held a provider this quit could be said to close; a
   *    reopen in flight had not opened it yet, and a first launch has no ref a start could resume;
   *  - ⛔ **not one on its way out** ({@link onItsWayOut}) — a person's Close and a stream that ended
   *    on its own are both a teardown already running, and R34a keeps each of those closed;
   *  - ⛔ **not one that has ENDED or FAILED in place** — `ended` and `errored` are what a provider
   *    that stopped on its own reports before its stream's end reaches the finalizer, and R34a names
   *    both: *"one that ended on its own, one whose provider failed"*.
   *
   * ⚠️ **What is NOT here, and does not need to be:** a conversation that came back open at THIS
   * launch and was never spoken to has no slot, so it is not taken — and its stamp from the earlier
   * quit is still true, so it comes back open again. See `SessionStore.closedByTheQuit`.
   */
  private whatTheQuitCloses(): readonly HostedSession[] {
    return [...this.slots.values()].flatMap((slot) => {
      const session = slot.session
      if (session === null) return []
      if (onItsWayOut(slot)) return []
      const status = session.handle.status()
      if (status === 'errored') return []
      if (status === 'ended') return []
      return [session]
    })
  }

  /**
   * Keep the quit's open-conversation list before asynchronous teardown can delay it: the command
   * is sent before anything else of the quit, and the quit waits for it before it ends.
   */
  private async recordWhatTheQuitClosed(closing: readonly HostedSession[]): Promise<void> {
    const closed = closing.map((session) => session.id)
    if (closed.length === 0) return
    try {
      await this.sessionLives.closedByTheQuit(closed, this.now())
    } catch (error) {
      console.warn(
        `runtime host could not record the ${closed.length} conversation(s) this quit closed — ` +
          `they will come back closed rather than open: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * ⚑ **D-017 · R2 — a conversation this app is not running that a delivery can start**, described
   * as the start would reserve it, or null.
   *
   * ⚑ **`ownerId` and `commandedBy` are the two fields {@link mayCommand} reads**, spelled as
   * {@link resumeSession} reserves them for a start with no window: nobody owns it, and its parent's
   * `agent:` id commands it, re-derived from the recorded parent (373). So an entitlement asked of
   * this object is the one the started conversation answers.
   *
   * ⛔ **Null for one that is running, one with no row, and one this app cannot start**: a bundle, one
   * of the person's own conversations, a sub-agent with no input end, and one it adopted. ⚠️ **A row
   * with no ref exists and is admitted**: its start says why it cannot be reopened.
   */
  private startable(sessionId: string): Startable | null {
    // ⚑ **D-017 · R10** — one that could never be reopened is not started again: a message to it
    // goes to the one that took its place ({@link theOneInItsPlace}).
    if (this.replacedBy.has(sessionId)) return null
    return this.aStoppedConversation(sessionId)
  }

  /**
   * ⚑ **{@link startable}'s description of a conversation this app is not running**, whether or not
   * it could be started again — ⚑ **D-017 · R10**: a conversation that could never be reopened still
   * holds the work it was given, and its giver may still take that work back.
   */
  private aStoppedConversation(sessionId: string): Startable | null {
    if (this.slots.has(sessionId)) return null
    const row = this.deps.store.recordedOne(sessionId)
    if (row === null || !aRowADeliveryCanStart(row)) return null
    const parent = this.deps.store.parentOf(sessionId)
    return {
      id: sessionId,
      ownerId: null,
      commandedBy: parent === null ? null : agentCallerId(parent),
      parent,
      profileId: row.profileId,
      provider: row.provider,
    }
  }

  private readonly callerGates = new CallerGates(() => this.deps, {
    slots: () => this.slots,
    commandedNow: (target) => this.commandedNow(target),
    refusalTranslated: (error, refused) => this.refusalTranslated(error, refused),
    thePieceItIsOnFor: (service, by) => this.thePieceItIsOnFor(service, by),
    withinMessagingReach: (sessionId, by, me) => this.withinMessagingReach(sessionId, by, me),
  })

  private require(sessionId: string, by: Caller): HostedSession {
    return this.callerGates.require(sessionId, by)
  }

  private requireToCommand(sessionId: string, by: Caller): HostedSession {
    return this.callerGates.requireToCommand(sessionId, by)
  }

  private requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession {
    return this.callerGates.requireToMessage(sessionId, by, messageAct)
  }

  private readonly transcriptReads = new TranscriptReads(() => this.deps, {
    slots: () => this.slots,
    now: () => this.now(),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
  })

  readTranscript(
    target: string,
    read: TranscriptAsked,
  ): ReturnType<TranscriptReads['readTranscript']> {
    return this.transcriptReads.readTranscript(target, read)
  }

  mayReadTheTranscriptOf(target: string): boolean {
    return this.transcriptReads.mayReadTheTranscriptOf(target)
  }

  /**
   * ⚑ **D-024 · R2 — two conversations of one profile** — both run as the same identity. ⛔ A
   * conversation this app cannot name an identity for is of no profile, not of every one.
   */
  private ofOneIdentity(one: string, other: string): boolean {
    const profile = this.profileOf(one)
    return profile !== null && profile === this.profileOf(other)
  }

  private requireToAnswer(sessionId: string, by: Caller, requestId: string): HostedSession {
    return this.callerGates.requireToAnswer(sessionId, by, requestId)
  }

  private sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession {
    return this.callerGates.sessionFor(sessionId, gate)
  }

  private assertMayControl(slot: SessionSlot, by: Caller): void {
    return this.callerGates.assertMayControl(slot, by)
  }

  private assertMayMessage(slot: SessionSlot, by: Caller): void {
    return this.callerGates.assertMayMessage(slot, by)
  }

  private aPersonsAnswerComesTooLate(
    sessionId: string,
    requestId: string,
    by: Caller,
  ): ProviderAnswerAck | null {
    return this.callerGates.aPersonsAnswerComesTooLate(sessionId, requestId, by)
  }

  /**
   * Forward one session's stream until it ends. A stream that *fails* (rather than
   * closing) is reported as a fatal `error` event: the UI must learn the session is
   * dead, and an unhandled rejection would tell nobody.
   *
   * Telling the UI is not the same as ending the session, and 051 is the difference: the fatal
   * event goes out here, and {@link finalize} below stops the provider that may still be producing
   * it. An `AsyncQueue` overflow arrives on exactly this path — the queue fails ITSELF when a
   * producer outruns the consumer, so nothing has told the adapter anything, and the provider is
   * still running.
   */
  private async pumpEvents(session: HostedSession): Promise<void> {
    let ending: SessionEnding = 'stream-ended'
    try {
      for await (const event of session.handle.events()) {
        // ⛔ **`break`, not `continue`** (293 §3). A pump that has stopped being this conversation's
        // pump has nothing left to do, and leaving the `for await` is also the only way this code
        // can ask the adapter to let its iterator go: the protocol calls `return()` on the way out.
        // ⚠️ `ending` is left where it was on purpose — {@link finalize} is memoized and the
        // finalization that outran this loop has already named the ending. The value only matters
        // on a path where nothing finalized, and there `stream-ended` is the honest word.
        if (!this.isCurrentLife(session)) {
          this.noteStaleEvent(session)
          break
        }
        const schedulingFrame =
          event.type === 'scheduled_work' || event.type === 'conversation_reset'
        if (schedulingFrame) {
          const pending = this.scheduleAttemptBook.pendingSaveFor(session.id)
          if (pending !== undefined) {
            await pending
            if (!this.isCurrentLife(session)) {
              this.noteStaleEvent(session)
              break
            }
          }
        }
        try {
          this.deliver(session, event)
        } catch (error) {
          if (!(error instanceof RecordWriteFailed)) throw error
        }
        // Keep allocation and publication of the frame's ordinals together. Its ordinary
        // save can settle after publication, before this pump takes another frame.
        if (schedulingFrame) {
          const pending = this.scheduleAttemptBook.pendingSaveFor(session.id)
          if (pending !== undefined) await pending
        }
      }
    } catch (error) {
      ending = 'stream-failed'
      this.itsStreamBroke.add(session)
      this.deliver(session, {
        type: 'error',
        message: `event stream failed: ${errorMessage(error)}`,
        fatal: true,
      })
    } finally {
      // NOT awaited, and the reason is a deadlock that would only appear in production: `close()`
      // waits on THIS promise to learn the stream has drained, while the finalizer's first act is to
      // close the provider. An adapter whose `close()` waited on its own consumer would then have
      // the drain waiting on the teardown that is waiting on the drain. Every path that needs to
      // know finalization is done awaits `finalize()` itself, which joins this one.
      // ⚑ **D-004 · and only then is a reopen on a renewed sign-in considered** — see
      // {@link reopenOnARenewedSignIn}, which never throws.
      void this.finalize(session, ending).then(() => this.reopenOnARenewedSignIn(session))
    }
  }

  /** What a conversation's turn was for, as its reopen tells it ({@link aRefusedLoginStoppedText}). */
  private whatItsTurnWasFor(session: HostedSession): WhatAFailedTurnWasFor {
    return {
      words: session.turnOpened,
      finished: session.finishedSinceItsLastTurn,
      stillRunning: session.background.running.map(
        (row) => row.description ?? row.command?.text ?? row.id,
      ),
      at: this.now(),
    }
  }

  /**
   * A conversation whose turn its provider refused on the login, while it still runs: if its
   * sign-in has moved since, it is ended by this app, as a child killed by a stale sign-in ends,
   * and its teardown reopens it on the current one ({@link reopenOnARenewedSignIn}). ⛔ Nothing
   * when the sign-in has not moved: the refusal stands, as it did.
   */
  private async endOnAMovedSignIn(
    session: HostedSession,
    wasFor: WhatAFailedTurnWasFor,
    refusedCopy: unknown | null,
  ): Promise<void> {
    let moved: boolean
    try {
      moved = !this.launches.closed && (await session.handle.checkSignIn?.()) === true
    } catch {
      moved = false
    }
    // The same account, and Codex refused this profile's copy of its sign-in: one fresh copy, where
    // a later one exists, and the reopen below runs on it. ⛔ Asked first whether this is still the
    // life that was refused: a refusal that outlived its conversation replaces nothing, and the
    // home may by now hold the copy a newer life runs on.
    const stillItsLife = (): boolean => {
      const now = this.slots.get(session.id)
      return (
        !this.launches.closed &&
        session.diedOnAStaleSignIn !== true &&
        this.isCurrentLife(session) &&
        now !== undefined &&
        !onItsWayOut(now)
      )
    }
    const replaceAfterExit =
      !moved &&
      refusedCopy !== null &&
      stillItsLife() &&
      providerAuthPolicies[session.provider].copy.same(refusedCopy, this.theCopyHeldNow(session))
    const slot = this.slots.get(session.id)
    if (
      (!moved && !replaceAfterExit) ||
      this.launches.closed ||
      session.diedOnAStaleSignIn === true ||
      !this.isCurrentLife(session) ||
      slot === undefined ||
      onItsWayOut(slot)
    ) {
      this.aReopenIsDecided(session.id)
      return
    }
    // ⚑ Marked and drawn first, as the turn gate marks a moved sign-in: should the end fail, the
    // conversation shows the bar and its Reopen.
    if (moved) {
      session.itsSignInMovedOn = true
      this.publishStateIfChanged(session)
    } else {
      this.queueANewerHomeCopy(
        session.provider,
        session.profileId,
        () =>
          !this.launches.closed &&
          !this.keptStopped(session.id) &&
          providerAuthPolicies[session.provider].copy.same(
            refusedCopy,
            this.theCopyHeldNow(session),
          ),
      )
      session.copyToReplaceAfterExit = {
        refused: refusedCopy,
        replacement: this.homeCopyBarriers.get(
          profileSignInKey(session.provider, session.profileId),
        )?.ready,
      }
    }
    session.diedOnAStaleSignIn = true
    session.whatItsFailedTurnWasFor = wasFor
    try {
      await this.timedReopen('runtime sign-in reopen close', () =>
        this.close(session.id, THE_APP_ITSELF),
      )
    } catch (error) {
      delete session.diedOnAStaleSignIn
      this.aReopenIsDecided(session.id)
      console.warn(
        `runtime host could not end ${session.id} on its moved sign-in: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * A reopen this app was deciding is decided: its givers are told where its work stands. None is
   * being decided once its conversation was deleted, and nobody is left to tell.
   */
  private aReopenIsDecided(sessionId: string): void {
    if (!this.aReopenIsBeingDecidedFor.has(sessionId)) return
    const deciding = (this.aReopenIsBeingDecidedFor.get(sessionId) ?? 1) - 1
    if (deciding > 0) this.aReopenIsBeingDecidedFor.set(sessionId, deciding)
    else {
      this.aReopenIsBeingDecidedFor.delete(sessionId)
      const session = this.slots.get(sessionId)?.session
      if (session?.compactionWhenIdle !== undefined) {
        this.compactBeforeTheNextInput(session)
        this.flushQueued(session)
      }
    }
    this.tellWhoeverGaveTheWork(sessionId)
  }

  /**
   * Reopen a Claude conversation on the new login when it was killed by a machine sign-in renewed elsewhere on the Mac.
   *
   * ⚑ **The cause.** A Claude child is handed the machine's access token at launch and cannot renew
   * it; when any other Claude on this Mac renews the login, the renewal revokes the child's token
   * (`110`), and the child dies mid-turn on `auth_stale`. The interactive CLI reads the Keychain
   * itself and never meets this.
   *
   * ⚑ **Why an automatic reopen is right HERE**, where {@link assertSignInCurrent} refuses one: that
   * refusal protects a child that is still alive, whose grants, cards and background work a reopen
   * would destroy. This child is already dead, so those are already gone — the reopen costs nothing
   * the death did not.
   *
   * ⛔ **Only when the machine login now holds a DIFFERENT valid token** — the handle's own
   * private process-local comparison ({@link SessionHandle.checkSignIn}). The same token, an
   * expired or unreadable login: today's stop and today's Reopen, untouched. ⛔ **Never re-sends the
   * failed turn**: a tool step may already have run. The `reopened` row says why, and the
   * transcript draws it as one line.
   *
   * ⚑ **Onto the window that was watching it, if any** — the conversation stays that person's, and
   * the window takes it back on the `reopened` row ({@link ReopenedEvent.because}). With none, it
   * reopens unwatched, as a wake does.
   *
   * 🔴 **F076 — and it is told what its turn was for, when nobody's words were behind it.** A turn
   * its provider began by itself — the wake when background work finished, a scheduled wake-up —
   * held nothing this app could put back, so the reopen went quiet: measured on 2026-10-02, an agent
   * whose `/bin/sleep 1500` finished as the login changed. ⚑ So it is held words for the reopen
   * ({@link aRefusedLoginStoppedText}): what finished, and where its output is. ⛔ A turn this app's
   * words opened is still not sent again. ⚑ Its givers are asked once this is decided, either way:
   * told nothing while that notice drives their work, and told Claude refused its login when it cannot.
   */
  private timedMethod<Args extends unknown[], Result>(
    phase: string,
    method: (...args: Args) => Result,
  ): (...args: Args) => Result {
    return (...args) => this.deps.mainThreadWork!.timed(phase, () => method.apply(this, args))
  }

  private timedReopen<T>(
    phase:
      | 'runtime sign-in reopen close'
      | 'runtime sign-in held resume'
      | 'runtime sign-in renewed resume',
    work: () => T,
  ): T {
    return this.deps.mainThreadWork === undefined
      ? work()
      : this.deps.mainThreadWork.timed(phase, work)
  }

  private async reopenOnARenewedSignIn(session: HostedSession): Promise<void> {
    if (session.diedOnAStaleSignIn !== true) return
    // An unconfirmed exit waits for its own receipt without holding up other conversations.
    await session.launch.settled
    return this.signInReopens.run(() => this.doReopenOnARenewedSignIn(session))
  }

  /**
   * What a reopen after a repaired sign-in would have the agent answer: the conversation's last turn
   * of words, read from its own rows, when that turn was refused on its sign-in before it did
   * anything and only a reopen's rows followed its end. `null` otherwise, and wherever the ledger
   * cannot say: ⛔ a life whose rows stopped being kept, or a row that could not be read, or more
   * rows than are read, which leaves a hole in the ordinals; a hole is not "nothing". ⚑ Read with no
   * await between its reads, so all of them read one ledger. `opened` is that turn's row, so a second
   * read can tell whether anything has come since the first; `drives` is the piece its words drove.
   */
  private whatACarryOnWouldAnswer(
    life: HostedSession,
    onlyAGive = false,
  ): RefusedInputReference | null {
    if (this.livesWithUnrecordedWrites.has(life)) return null
    const sessionId = life.id
    try {
      const opened = this.deps.store.newestOfType?.(sessionId, 'user_turn') ?? null
      if (opened === null || opened.event.type !== 'user_turn') return null
      // A presentation reader can discard unreadable subparts while retaining this key. Their
      // presence means the complete retained input cannot be proved to be a single give.
      if (onlyAGive && 'parts' in opened.event) return null
      const first = opened.ordinal + 1
      const next = this.deps.store.nextOrdinal(sessionId)
      if (life.ordinal > next) return null
      const expected = next - first
      if (expected < 1 || expected > THE_ROWS_A_REFUSED_TURN_IS_READ_IN) return null
      const since = this.deps.store.eventsFrom(sessionId, first, THE_ROWS_A_REFUSED_TURN_IS_READ_IN)
      if (since.length !== expected || since.some((row, at) => row.ordinal !== first + at)) {
        return null
      }
      const ended = since.findIndex((row) => row.event.type === 'turn')
      const end = since[ended]?.event
      if (end?.type !== 'turn' || end.state !== 'failed' || end.loginRefused !== true) return null
      if (
        since
          .slice(0, ended)
          .some(
            ({ event }) =>
              !A_TURN_THAT_DID_NOTHING_HOLDS.has(event.type) &&
              !(onlyAGive && aRefusedGiveOnlyHeardHousekeeping(event)),
          )
      ) {
        return null
      }
      if (
        since
          .slice(ended + 1)
          .some(
            ({ event }) =>
              !WHAT_A_REOPEN_ADDS.has(event.type) &&
              !(onlyAGive && aGiveReopenOnlyHeardHousekeeping(event)),
          )
      )
        return null
      const parts = theMessagesOf(opened.event)
      const drives = theDriveOfTheTurn(parts)
      if (!onlyAGive) return { opened: opened.ordinal, drives, piece: null }
      // Only a give's first delivery qualifies after an account change. Notes, personal words,
      // mixed turns and replacement briefs must still be sent explicitly.
      const part = parts[0]
      if (parts.length !== 1 || part?.piece === undefined || part.relayedFrom === undefined) {
        return null
      }
      if (part.attribution !== 'app_authored' || drives !== part.piece) return null
      const work = this.deps.store.workById(part.piece)
      const given = this.deps.store.newestOfType?.(sessionId, 'work_given') ?? null
      if (
        work === null ||
        work.owner !== sessionId ||
        work.givenBy !== part.relayedFrom ||
        given?.event.type !== 'work_given' ||
        given.event.piece !== part.piece ||
        given.event.givenBy !== part.relayedFrom ||
        given.event.label !== part.label ||
        given.event.brief !== part.text ||
        work.label !== part.label
      )
        return null
      if (given.ordinal >= first) {
        if (!since.slice(0, ended).some((row) => row.ordinal === given.ordinal)) return null
      } else {
        // A queued give can precede its input. Bound and read that interval too: any previous
        // delivery, rebrief, take-back or ending of this piece prevents recovery of the old give.
        const count = opened.ordinal - given.ordinal
        if (count < 1 || count > THE_ROWS_A_REFUSED_TURN_IS_READ_IN) return null
        const before = this.deps.store.eventsFrom(sessionId, given.ordinal, count)
        if (
          before.length !== count ||
          before.some((row, at) => row.ordinal !== given.ordinal + at)
        ) {
          return null
        }
        if (
          before.some(({ event }) => {
            if (event.type === 'user_turn') {
              return theMessagesOf(event).some(
                (one) => one.piece === part.piece || one.drives === part.piece,
              )
            }
            return (
              'piece' in event &&
              event.piece === part.piece &&
              event.type !== 'work_given' &&
              event.type !== 'message_queued'
            )
          })
        )
          return null
      }
      return { opened: opened.ordinal, drives, piece: part.piece }
    } catch (error) {
      console.warn(
        `runtime host could not read ${sessionId}'s refused turn: ${errorMessage(error)}`,
      )
      return null
    }
  }

  /**
   * After a repaired sign-in reopened a conversation: one turn with nothing new, so the agent
   * answers the message its refused turn carried, which its thread still holds. Sending that message
   * again would put it there twice. ⛔ Only while all of this holds, asked before the sign-in is
   * checked and again after: the conversation is running, idle, wanted and takes messages; its
   * provider can start such a turn; nothing is held for it or on its way to it; nothing a person
   * started is replacing its turn; its provider's usage limit holds no turn this app would start;
   * its sign-in has not moved; and nothing has come for it since the decision. Its row names no
   * words and drives what the refused turn drove.
   */
  private async carryOnAfterARepair(
    sessionId: string,
    decided: RefusedInputReference,
    continuation?: { readonly text: string; readonly ref: SessionRef },
  ): Promise<void> {
    const itMay = (): HostedSession | null => {
      const slot = this.slots.get(sessionId)
      const session = slot?.session ?? null
      if (slot === undefined || session === null || onItsWayOut(slot)) return null
      if (this.launches.closed || this.keptStopped(sessionId)) return null
      if (session.handle.status() !== 'idle') return null
      if (continuation === undefined && session.handle.carryOn === undefined) return null
      if (continuation !== undefined) {
        const ref = session.handle.ref ?? this.deps.store.findLive(sessionId)?.ref
        if (
          ref?.provider !== continuation.ref.provider ||
          ref.sessionId !== continuation.ref.sessionId ||
          ref.cwd !== continuation.ref.cwd ||
          ref.rotation !== continuation.ref.rotation
        )
          return null
      }
      if (somethingRunnableIsHeld(session) || session.holdingQueue > 0) return null
      if (this.somethingIsOnItsWayTo(session)) return null
      if (this.itWaitsForItsLimit(session, false)) return null
      const current = this.whatACarryOnWouldAnswer(session, decided.piece !== null)
      if (
        current?.opened !== decided.opened ||
        current.drives !== decided.drives ||
        current.piece !== decided.piece
      )
        return null
      return session
    }
    const before = itMay()
    if (before === null) return
    try {
      this.assertAcceptsMessages(before, 'send')
      await this.assertSignInCurrent(before, 'send')
    } catch (error) {
      console.warn(`runtime host did not carry ${sessionId} on: ${errorMessage(error)}`)
      return
    }
    const session = itMay()
    if (session !== before) return
    const turn: UserTurnEvent = {
      type: 'user_turn',
      text: continuation?.text ?? '',
      attribution: 'app_authored',
      ...(continuation === undefined
        ? { carriesOn: true as const }
        : { appNotice: 'a-turn-continued-after-sign-in' as const }),
      ...(decided.piece === null ? {} : { carriedOnAfterAccountChange: true as const }),
      ...(decided.drives === null ? {} : { drives: decided.drives }),
    }
    try {
      session.wordsJustHandedOver = null
      session.wordsItWasHandedFor = []
      session.leadJustHandedOver = null
      session.handle.setWorkFolders(this.theWorkFoldersFor(session, []))
      // ⚑ Marked before the turn starts: a refusal of it may arrive before its row is written.
      session.itCarriedOnAfterARepair = true
      if (continuation !== undefined) session.itRetriedRejectedLogin = true
      // ⚑ Whose turn it is, as its row says: a carry-on is always read as a person's, so a
      // piece's ending never stops it.
      this.aTurnIsHandedOver(
        session,
        { aPersons: aPersonsOwnWords(turn), names: thePiecesTheTurnNames([turn]) },
        false,
      )
      if (continuation === undefined) await session.handle.carryOn!()
      else await this.sendTheAppsWords(session, continuation.text)
    } catch (error) {
      console.warn(`runtime host did not carry ${sessionId} on: ${errorMessage(error)}`)
      return
    }
    this.publishStateIfChanged(session)
    this.publishOurs(session, turn)
  }

  private readonly signInReopening = new SignInReopens(() => this.deps, {
    slots: () => this.slots,
    launches: () => this.launches,
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    reopenedOnAReplacedCopy: () => this.reopenedOnAReplacedCopy,
    renewedForItsReopen: () => this.renewedForItsReopen,
    rejectedMachineLogins: () => this.rejectedMachineLogins,
    homeCopyBarriers: () => this.homeCopyBarriers,
    heldAtAStop: () => this.heldAtAStop,
    now: () => this.now(),
    keptStopped: (sessionId) => this.keptStopped(sessionId),
    aKeyIsSaved: (provider) => this.aKeyIsSaved(provider),
    writeIntoItsLedger: (sessionId, row, landed) => this.writeIntoItsLedger(sessionId, row, landed),
    timedReopen: (phase, work) => this.timedReopen(phase, work),
    runsNow: (sessionId) => this.runsNow(sessionId),
    aSignInChanged: (provider, lifeSince, profileId) =>
      this.aSignInChanged(provider, lifeSince, profileId),
    withProviderLaunch: (what, run) => this.withProviderLaunch(what, run),
    whatACarryOnWouldAnswer: (life, onlyAGive) => this.whatACarryOnWouldAnswer(life, onlyAGive),
    theCopyHeldNow: (session) => this.theCopyHeldNow(session),
    startForWhatItHeld: (session) => this.startForWhatItHeld(session),
    somethingIsOnItsWayTo: (session) => this.somethingIsOnItsWayTo(session),
    resumeSession: (sessionId, sink, launchKey, because, page, restoreArchive) =>
      this.resumeSession(sessionId, sink, launchKey, because, page, restoreArchive),
    replaceARefusedCopy: (provider, profileId, refused, copy, stillWanted) =>
      this.replaceARefusedCopy(provider, profileId, refused, copy, stillWanted),
    refusedLoginOfSession: (session) => this.refusedLoginOfSession(session),
    reconcileWork: (holders) => this.reconcileWork(holders),
    queueANewerHomeCopy: (provider, profileId, stillWanted) =>
      this.queueANewerHomeCopy(provider, profileId, stillWanted),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    letGoOfItsMissedJobs: (conversation, why, notice) =>
      this.letGoOfItsMissedJobs(conversation, why, notice),
    itsReopenDidNotHelp: (session) => this.itsReopenDidNotHelp(session),
    holdUntilItStarts: (sessionId, text, facts, kind, kept, id, left) =>
      this.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left),
    forgetARefusedLogin: (key, provider) => this.forgetARefusedLogin(key, provider),
    copyHomeWhenIdle: (provider, profileId) => this.copyHomeWhenIdle(provider, profileId),
    carryOnAfterARepair: (sessionId, decided, continuation) =>
      this.carryOnAfterARepair(sessionId, decided, continuation),
    aReopenIsDecided: (sessionId) => this.aReopenIsDecided(sessionId),
  })

  private doReopenOnARenewedSignIn(session: HostedSession): Promise<void> {
    return this.signInReopening.doReopenOnARenewedSignIn(session)
  }

  private aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean {
    return this.signInReopening.aReopenCarriesIt(error, by, session)
  }

  private whatAReopenWaitsFor(session: HostedSession): WhatAReopenWaitsFor | null {
    return this.signInReopening.whatAReopenWaitsFor(session)
  }

  /**
   * 🔴 **A Claude conversation holding a sign-in this Mac has moved on from, with words held for
   * it, is reopened on the current one by this app — as soon as nothing would be lost**
   * ({@link whatAReopenWaitsFor}).
   *
   * ⚑ **Why.** A Claude child is handed the machine's access token at launch and cannot renew it;
   * a login renewed anywhere on this Mac leaves every idle child holding a token the turn gate
   * refuses ({@link assertSignInCurrent}). A team running with nobody watching then stopped dead
   * until a person pressed Reopen on each conversation (measured: a night's renewal, 2026-10-02).
   *
   * ⚑ **How.** This app closes it ({@link THE_APP_ITSELF}, the close D-018's idle stop makes): the
   * teardown hands what it held on ({@link handOnWhatItHeld}), and it is started again at once for
   * it ({@link startForWhatItHeld}) — a resume, which reads the current sign-in — and the held words
   * go first. ⚑ Onto the window that watched it, as any start for what it held.
   *
   * ⚑ **Asked whenever what it waits for may have moved**: as words are held for it
   * ({@link queueAs}), as a flush ends ({@link flushQueued}) — a turn ending is one — as the work it
   * runs in the background moves ({@link deliver}), and as a person ends its planning
   * ({@link endPlanMode}). ⛔ Once per life, never while it is already stopping, nor once a quit has
   * begun; ⛔ never with nothing held for it: a reopen is for a delivery; ⛔ and never again for a
   * life it started that holds a moved sign-in before anything went in
   * ({@link HostedSession.reopenedForWhatWaited}).
   */
  private reopenForWhatWaits(
    session: HostedSession,
    waived: WhatAReopenWaitsFor | null = null,
  ): void {
    const nothingElseWaits = (): boolean => {
      const waits = this.whatAReopenWaitsFor(session)
      return waits === null || waits === waived
    }
    if (session.itsSignInMovedOn !== true || !this.aReopenIsOwedFor(session)) return
    if (session.reopeningOnTheCurrentSignIn === true || this.launches.closed) return
    // ⛔ **The loop guard** ({@link HostedSession.reopenedForWhatWaited}).
    if (this.itsReopenDidNotHelp(session)) {
      if (session.reopenedForWhatWaited?.stopped === false) {
        session.reopenedForWhatWaited.stopped = true
        console.warn(
          `runtime host: ${session.id} was reopened on the current ${PROVIDER_NAME[session.provider]} sign-in for what waited, ` +
            'and its sign-in read as moved on again before it had read as current — it is left for ' +
            'a person to reopen',
        )
      }
      return
    }
    if (this.itStoppedUnder(session) || !nothingElseWaits()) return
    session.reopeningOnTheCurrentSignIn = true
    this.signInRestarts.add(session)
    this.reopeningForWhatWaited.add(session.id)
    console.info(
      `runtime host: ${session.id} holds a ${PROVIDER_NAME[session.provider]} sign-in that has moved on — reopening ` +
        'it on the current one for what is held for it',
    )
    void this.signInReopens.run(async () => {
      try {
        if (
          !this.isCurrentLife(session) ||
          !this.aReopenIsOwedFor(session) ||
          this.itStoppedUnder(session) ||
          !nothingElseWaits()
        ) {
          this.stopNoticesForTheReopen.delete(session.id)
          return
        }
        this.signInStops.add(session)
        await this.timedReopen('runtime sign-in reopen close', () =>
          this.close(session.id, THE_APP_ITSELF),
        )
        // ⚑ The start reads an agent's notice as it registers; any start that ends without one
        // leaves none behind ({@link reopenWhatItsBackgroundWorkHolds}).
        const start = (): Promise<void> =>
          this.startForWhatItHeld(session).finally(() =>
            this.stopNoticesForTheReopen.delete(session.id),
          )
        const stopped = Promise.resolve(session.terminated)
        if (await settledWithin(stopped, this.closeDrainTimeoutMs)) {
          await this.timedReopen('runtime sign-in held resume', start)
        } else {
          void stopped.then(() =>
            this.signInReopens.run(() => this.timedReopen('runtime sign-in held resume', start)),
          )
        }
      } catch (error) {
        this.stopNoticesForTheReopen.delete(session.id)
        this.reopeningForWhatWaited.delete(session.id)
        console.warn(
          `runtime host could not stop ${session.id} to reopen it on the current sign-in: ${errorMessage(
            error,
          )}`,
        )
      } finally {
        this.signInStops.delete(session)
        delete session.reopeningOnTheCurrentSignIn
        if (
          this.isCurrentLife(session) ||
          this.heldAtAStop.get(session.id)?.some(isRunnableHeldMessage) !== true
        ) {
          this.reopeningForWhatWaited.delete(session.id)
        }
      }
    })
  }

  /**
   * ⚑ **An agent's interrupt reopens it now** — `interrupt_agent`, or `message_agent` with
   * `interrupt` ({@link StopAsks}): a conversation held for its moved sign-in whose reopen waits
   * only for the work it runs in the background is reopened now, and that work stops. ⚑ The
   * reopened life reads `notice` ({@link explicitNoticeFromItsLastTurn}). ⛔ Nothing else is waived:
   * a turn, a question open for a person and planning still hold it.
   */
  private reopenWhatItsBackgroundWorkHolds(
    session: HostedSession,
    notice: ExplicitStopNotice | null,
  ): boolean {
    if (session.itsSignInMovedOn !== true || !this.aReopenIsOwedFor(session)) return false
    if (this.whatAReopenWaitsFor(session) !== 'its-background-work') return false
    if (notice !== null) this.stopNoticesForTheReopen.set(session.id, notice)
    this.reopenForWhatWaits(session, 'its-background-work')
    if (session.reopeningOnTheCurrentSignIn === true) return true
    this.stopNoticesForTheReopen.delete(session.id)
    return false
  }

  /** What an agent's interrupt said, for the life its reopen starts ({@link reopenWhatItsBackgroundWorkHolds}). */
  private readonly stopNoticesForTheReopen = new Map<string, ExplicitStopNotice>()

  /**
   * ⚑ **Is a reopen this app's to make for what is held?** — yes when anything is held: an agent's
   * words, this app's, or a person's own. ⛔ Never with nothing held: a moved sign-in alone is the
   * bar's, and a cancelled message leaves nothing to reopen for.
   */
  private aReopenIsOwedFor(session: HostedSession): boolean {
    return somethingRunnableIsHeld(session)
  }

  /**
   * ⛔ **The loop guard's question** — a life this app reopened for what waited whose sign-in read
   * as moved on again within {@link REOPEN_LOOP_GUARD_MS}, before it ever read as current
   * ({@link HostedSession.reopenedForWhatWaited}): ⚑ decided as it was found
   * ({@link assertSignInCurrent}) — and, like the window, it holds for that window only: past it,
   * this app may reopen it once more, which spends nothing held, since no change was noted.
   */
  private itsReopenDidNotHelp(session: HostedSession): boolean {
    const reopened = session.reopenedForWhatWaited
    return reopened?.didNotHelp === true && this.now() - reopened.at < REOPEN_LOOP_GUARD_MS
  }

  private readonly waitsStaleAndLevels = this.makeWaitsStaleAndLevels()

  private makeWaitsStaleAndLevels(): WaitsStaleAndLevels {
    return new WaitsStaleAndLevels({
      aReopenIsOwedFor: (...args) => this.aReopenIsOwedFor(...args),
      deps: () => this.deps,
      headOf,
      itStoppedUnder: (...args) => this.itStoppedUnder(...args),
      itsReopenDidNotHelp: (...args) => this.itsReopenDidNotHelp(...args),
      launches: () => this.launches,
      limitAccountOf: (...args) => this.limitAccountOf(...args),
      now: (...args) => this.now(...args),
      oneLedgerReadPerAnswer: (...args) => this.oneLedgerReadPerAnswer(...args),
      slots: () => this.slots,
      theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
      whatAReopenWaitsFor: (...args) => this.whatAReopenWaitsFor(...args),
      whatItsLimitHolds: (...args) => this.whatItsLimitHolds(...args),
      whyItWaitsForItsLimit: (...args) => this.whyItWaitsForItsLimit(...args),
    })
  }

  private whyItWaitsForItsSignIn(sessionId: string): string | null {
    return this.waitsStaleAndLevels.whyItWaitsForItsSignIn(sessionId)
  }

  whyWhatIsHeldWaits(sessionId: string, itsStopIsSaid = false): string | null {
    return this.waitsStaleAndLevels.whyWhatIsHeldWaits(sessionId, itsStopIsSaid)
  }

  answersHeldFor(sessionId: string): ReadonlySet<string> {
    return this.waitsStaleAndLevels.answersHeldFor(sessionId)
  }

  private whatItIsStoppedOn(
    sessionId: string,
    ledger?: ItsLedger,
    permissionOnly = false,
  ): StoppedOnAPerson | null {
    return this.waitsStaleAndLevels.whatItIsStoppedOn(sessionId, ledger, permissionOnly)
  }

  private isCurrentLife(session: HostedSession): boolean {
    return this.waitsStaleAndLevels.isCurrentLife(session)
  }

  private noteStaleEvent(session: HostedSession): void {
    return this.waitsStaleAndLevels.noteStaleEvent(session)
  }

  private takeTheLevels(session: HostedSession, event: RuntimeEvent): void {
    return this.waitsStaleAndLevels.takeTheLevels(session, event)
  }

  /** Re-publish liveness when the provider-reported agent config changes (081). */
  private publishAgentInfoIfChanged(session: HostedSession): void {
    const next = JSON.stringify(session.handle.agentInfo ?? {})
    if (next === session.lastAgentInfo) return
    session.lastAgentInfo = next
    if (!session.sink.alive) return
    session.sink.sendLiveness({ sessionId: session.id, liveness: livenessFor(session) })
  }

  /**
   * Re-publish liveness when what the session PROMPTS FOR — or what it is WAITING FOR — changes
   * (034, widened by 060).
   *
   * The mode moves inside the handle, when a turn adopts a queued change — no command returns at
   * that moment, so without this the header would sit on "AUTO from your next message" through the
   * whole turn that actually adopted it, and a user would reasonably conclude the switch had not
   * worked. Same dedupe as the agent rows: a republish that says nothing new is noise on a channel
   * the renderer re-renders from.
   *
   * ⚠️ **The dedupe key covers EVERY disclosure this publishes, and it has to.** Keyed on the
   * approval alone, a go-ahead — which changes only the plan half — would compare equal and publish
   * nothing, leaving the button on screen after it had been pressed.
   *
   * ⚠️ **And that is exactly the bug 076 reintroduced with a third disclosure** (found in review).
   * `settings` was added to {@link sessionDisclosures} and NOT to this key, so a model or effort
   * change — which moves neither of the other two — compared equal and returned before sending
   * anything. The window that issued the command patched itself from the command result and looked
   * right; every OTHER window kept showing the old model for the rest of the session, with nothing
   * to say they disagreed. The failure is silent by construction and the same shape both times,
   * which is why the key is now DERIVED from the published object rather than listed by hand: a
   * fourth disclosure cannot be added to one and forgotten in the other.
   */
  private publishStateIfChanged(session: HostedSession): void {
    // ⚑ **W4.189** — the grants its window is shown, read now if a row moved them.
    session.grants ??= this.grantsOf(session.id)
    // One call, feeding both the key and the message. Reading `sessionDisclosures` twice would be
    // two chances to key on something other than what is sent.
    const disclosures = sessionDisclosures(session)
    const next = JSON.stringify(disclosures)
    if (next === session.lastDisclosures) return
    session.lastDisclosures = next
    if (!session.sink.alive) return
    session.sink.sendLiveness({
      sessionId: session.id,
      liveness: livenessFor(session, disclosures),
    })
  }

  /**
   * 🔴 **What is scheduled, said as it changes** — after a scheduling call's receipt, or a level its
   * provider stated, is written: the plan over this conversation's evidence ({@link planItsSchedule})
   * becomes the level this life holds, and, when that level is not the one it held, a level row of
   * this app's own ({@link RECEIPTS_LEVEL_SOURCE}) that every copy follows — the window's fold, the
   * pieces' fold and the stored level the next launch reads.
   *
   * ⚑ **So a job leaves the listing in the turn that cancelled it**, once its cancellation is
   * confirmed, and one just created is listed before the turn ends; a cancellation with no
   * confirmation leaves the job listed. ⚑ Each job's row says whether this app would start the
   * conversation for it once it is stopped ({@link whatItsJobsAreOwed}). ⚑ Answers the row to send after the one that caused it, or
   * `null`. ⛔ **It never throws** — a plan that cannot be made leaves the level as it was.
   */
  private sayWhatIsScheduled(
    session: HostedSession,
    at: number,
    /** The level the row just written stated, when it was its provider's own. */
    stated: ScheduleLevel | null,
  ): RuntimeEventMessage | null {
    if (stated !== null) session.levelWritten = stated
    // ⚑ A row that could not be written is in no plan: what its provider stated stands.
    const plan = this.planItsSchedule(session.id, at)
    // ⛔ …nor a plan of a history read only in part with no level of its provider's in it: it
    // lists less than there may be, and the level this life holds stands.
    const evidence = plan === null ? null : this.itsEvidence(session.id)
    const partOnly = evidence !== null && evidence.historyIsCut && !evidence.readALevel
    if (plan === null || !plan.currentListing.publishable || partOnly) {
      // ⚑ With no plan, what its provider stated stands.
      if (stated !== null) {
        session.scheduled = stated
        this.conversationIdle.countTheIdleMinutes(session.id)
      }
      return null
    }
    // ⚑ A job that left the listing while this life watched needs no word later.
    this.settleWhatItSaw(session.id, plan, at)
    const { notStarted } = this.whatItsJobsAreOwed(session.id, plan, at)
    const level = this.theLevelItPlans(session.id, plan, at, undefined, notStarted)
    session.scheduled = level
    this.conversationIdle.countTheIdleMinutes(session.id)
    // ⚑ No row when the newest level in its ledger already says this.
    if (session.levelWritten !== null && theSameLevel(level, session.levelWritten)) {
      this.noteWhatItsNewestLevelSays(session.id, session.levelWritten, at)
      return null
    }
    const written = this.recordOurs(session, {
      type: 'scheduled_work',
      jobs: [...level.jobs],
      ...(level.dropped > 0 ? { dropped: level.dropped } : {}),
      source: RECEIPTS_LEVEL_SOURCE,
    })
    session.levelWritten = level
    this.noteWhatItsNewestLevelSays(session.id, level, at)
    return written
  }

  /**
   * 🔴 **A reset of its provider's conversation, marked for its scheduled jobs** — a row of this
   * app's own that states no level (`reset`), then the level as it now reads: each job from before
   * the reset says this app does not start the conversation for it, until its provider lists it
   * again. ⚑ A provider resets on a person's `/clear` and on leaving plan mode, and keeps or drops
   * its jobs by rules of its own: this app starts for none of them on its old record alone.
   * ⚑ Nothing for a conversation with no job on record. ⚑ The line is drawn at once in its evidence
   * where that is held, and none is read here; ⚑ unless the mark is known to be written, the
   * reset's moment is kept in the attempt book instead (`resetUnmarkedAt`),
   * and a rebuilt plan reads it there. ⚑ Answers the rows to send, after the reset's own. ⛔ It never
   * throws.
   */
  private markItsProvidersReset(session: HostedSession, at: number): RuntimeEventMessage[] {
    if (!scheduleHeld(session.scheduled) && !this.scheduleEvidence.has(session.id)) return []
    let marked: RuntimeEventMessage | null = null
    try {
      // ⛔ Fenced at once where its evidence is held; none is read here, so nothing here can fail
      // before the mark: evidence read later reads the mark, or the moment kept below.
      this.scheduleEvidence.get(session.id)?.itsProviderWasReset()
      marked = this.recordOurs(session, {
        type: 'scheduled_work',
        reset: true,
        source: RECEIPTS_LEVEL_SOURCE,
      })
    } catch (error) {
      console.warn(
        `runtime host could not mark ${session.id}'s reset for its jobs: ${errorMessage(error)}`,
      )
    }
    // ⚑ A mark not known to be written is kept as its moment, for the plan a restart rebuilds.
    if (marked === null) {
      void this.keepItsAttempts(
        session.id,
        this.scheduleAttemptBook.markResetUnrecorded(session.id, at),
      )
      return []
    }
    let level: RuntimeEventMessage | null = null
    try {
      level = this.sayWhatIsScheduled(session, at, null)
    } catch (error) {
      console.warn(
        `runtime host could not say ${session.id}'s jobs after its reset: ${errorMessage(error)}`,
      )
    }
    return [marked, level].filter((row): row is RuntimeEventMessage => row !== null)
  }

  /**
   * What the newest level in a conversation's ledger says this app does not start it for is kept
   * (`notStartedSaid`), when it changed: what a level written while it
   * is stopped is compared with. ⛔ It never throws.
   */
  private noteWhatItsNewestLevelSays(
    conversation: string,
    level: ScheduleLevel,
    now: number,
  ): void {
    try {
      const said = whatItSaysIsNotStarted(level)
      void this.keepItsAttempts(
        conversation,
        this.scheduleAttemptBook.noteNotStarted(conversation, said, now),
      )
    } catch (error) {
      console.warn(
        `runtime host could not note what ${conversation}'s level says of its jobs: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * 🔴 **What this app does not start a stopped conversation for, said in its ledger** — a level
   * row of this app's own ({@link RECEIPTS_LEVEL_SOURCE}), written when what its plan says of that
   * is not what its newest level row says, so each job's own row carries it and a view of the
   * ledger can say it. ⚠️ It says only what this app will do: nothing of whether a job exists or
   * runs. ⛔ No row when nothing changed, so a launch or a stop that finds the same writes none.
   * ⛔ It never throws.
   */
  private sayWhatItIsNotStartedFor(
    conversation: string,
    level: ScheduleLevel,
    now: number,
    itsLedgerSays: Readonly<Record<string, NotStartedBecause>> | undefined = undefined,
  ): void {
    try {
      const said = whatItSaysIsNotStarted(level)
      const kept = this.scheduleAttemptBook.of(conversation)
      if (theSameIsSaid(said, kept.notStartedSaid)) return
      // ⚑ Nor when the newest level in its ledger, read at a launch, already says it: a file that
      // could not be written must not make every launch write the same row again. ⚑ The file is
      // brought in step, so a later stop compares with what the ledger says.
      if (itsLedgerSays !== undefined && theSameIsSaid(said, itsLedgerSays)) {
        void this.keepItsAttempts(
          conversation,
          this.scheduleAttemptBook.noteNotStarted(conversation, said, now),
        )
        return
      }
      // ⚑ Into its ledger, and to the windows that have it open: it is stopped, so no life of it
      // can be writing there.
      const written = this.writeWhileNothingRunsIt(conversation, {
        type: 'scheduled_work',
        jobs: [...level.jobs],
        ...(level.dropped > 0 ? { dropped: level.dropped } : {}),
        source: RECEIPTS_LEVEL_SOURCE,
      })
      if (written)
        void this.keepItsAttempts(
          conversation,
          this.scheduleAttemptBook.noteNotStarted(conversation, said, now),
        )
    } catch (error) {
      console.warn(
        `runtime host could not say what ${conversation} is not started for: ${errorMessage(error)}`,
      )
    }
  }

  private readonly eventDelivery = new EventDelivery(() => this.deps, {
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    aTurnWentIn: () => this.aTurnWentIn,
    deliveryFailures: () => this.deliveryFailures,
    homeCopies: () => this.homeCopies,
    itsStreamBroke: () => this.itsStreamBroke,
    providerFailedWith: () => this.providerFailedWith,
    providerLimitFacts: () => this.providerLimitFacts,
    providerLimitLives: () => this.providerLimitLives,
    rejectedMachineLogins: () => this.rejectedMachineLogins,
    theResets: () => this.theResets,
    setDeliveryFailures: (value) => {
      this.deliveryFailures = value
    },
    setWallsForTheHold: (value) => {
      this.wallsForTheHold = value
    },
    aKeyIsSaved: (provider) => this.aKeyIsSaved(provider),
    aScheduleRowWasKept: (conversation, ordinal, event, at) =>
      this.aScheduleRowWasKept(conversation, ordinal, event, at),
    aWindowSeesIt: (session) => this.aWindowSeesIt(session),
    compactBeforeTheNextInput: (session) => this.compactBeforeTheNextInput(session),
    copyHomeWhenIdle: (provider, profileId) => this.copyHomeWhenIdle(provider, profileId),
    emit: (session, message) => this.emit(session, message),
    endOnAMovedSignIn: (session, wasFor, refusedCopy) =>
      this.endOnAMovedSignIn(session, wasFor, refusedCopy),
    flushQueued: (session) => this.flushQueued(session),
    forgetARefusedLogin: (key, provider) => this.forgetARefusedLogin(key, provider),
    invalidateProviderLimitFacts: () => this.invalidateProviderLimitFacts(),
    isCurrentLife: (session) => this.isCurrentLife(session),
    itsCalendar: () => this.itsCalendar(),
    keepAWindowFirstSeen: () => this.keepAWindowFirstSeen(),
    keepWhatALimitCut: (session, turn, limit) => this.keepWhatALimitCut(session, turn, limit),
    keepWhatItsProgramCut: (session) => this.keepWhatItsProgramCut(session),
    lookAtTheLimitAgain: (provider) => this.lookAtTheLimitAgain(provider),
    markItsProvidersReset: (session, at) => this.markItsProvidersReset(session, at),
    noteStaleEvent: (session) => this.noteStaleEvent(session),
    noteTheWindowsSeen: (provider, event) => this.noteTheWindowsSeen(provider, event),
    noteWhatATurnSaysOfTheKey: (session, event) => this.noteWhatATurnSaysOfTheKey(session, event),
    now: () => this.now(),
    providersMoved: (message) => this.providersMoved(message),
    publishAgentInfoIfChanged: (session) => this.publishAgentInfoIfChanged(session),
    publishProviderLimitFactsSoon: (conversation) =>
      this.publishProviderLimitFactsSoon(conversation),
    readsAnOlderLogin: (session) => this.readsAnOlderLogin(session),
    reconcileWork: (holders) => this.reconcileWork(holders),
    record: (session, write, table) => this.record(session, write, table),
    recordLimitAccount: (session) => this.recordLimitAccount(session),
    recordMemoryNotes: (session) => this.recordMemoryNotes(session),
    recordPlanPhase: (session) => this.recordPlanPhase(session),
    recordWhatItReportsRunning: (session) => this.recordWhatItReportsRunning(session),
    refusedLoginOfSession: (session) => this.refusedLoginOfSession(session),
    rememberLedgerOrdinal: (session, ordinal) => this.rememberLedgerOrdinal(session, ordinal),
    reopenForWhatWaits: (session) => this.reopenForWhatWaits(session),
    retryAskRecording: (session, beforeAnotherRow) =>
      this.retryAskRecording(session, beforeAnotherRow),
    routeRequest: (session, event, wire) => this.routeRequest(session, event, wire),
    sayWhatIsScheduled: (session, at, stated) => this.sayWhatIsScheduled(session, at, stated),
    sayWhetherALevelMovedItsWork: (session, event) =>
      this.sayWhetherALevelMovedItsWork(session, event),
    sayingARefusedCopyIsReplaced: (session, event) =>
      this.sayingARefusedCopyIsReplaced(session, event),
    showWriteFailure: (session, error) => this.showWriteFailure(session, error),
    takeLedgerOrdinal: (session) => this.takeLedgerOrdinal(session),
    takeTheLevels: (session, event) => this.takeTheLevels(session, event),
    takeTheUsage: (session, event) => this.takeTheUsage(session, event),
    takeWhatItsStopEnded: (session, event) => this.takeWhatItsStopEnded(session, event),
    tellItWhatCompactedIt: (session, request) => this.tellItWhatCompactedIt(session, request),
    tellWhoeverGaveTheWork: (holder) => this.tellWhoeverGaveTheWork(holder),
    theCopyHeldNow: (session) => this.theCopyHeldNow(session),
    theOpenTurnOf: (session) => this.theOpenTurnOf(session),
    theStateWasAskedFor: (conversation) => this.theStateWasAskedFor(conversation),
    wakeForOwedQuestions: (session, terminal) => this.wakeForOwedQuestions(session, terminal),
    whatItsTurnWasFor: (session) => this.whatItsTurnWasFor(session),
  })

  private deliver(session: HostedSession, given: RuntimeEvent): void {
    this.eventDelivery.deliver(session, given)
  }

  /**
   * 🔴 **Say what appeared in this profile's memory store while the turn ran** (318 §2.1).
   *
   * ⚠️ **Keyed on the same `idle` this method's neighbour is**, and for 042's reason: `idle` is the
   * app's own definition of *"we are no longer driving a turn"*, so it fires once per boundary. A
   * diff taken per event would be one `readdir` per delta for the same answer.
   *
   * ⛔ **Nothing is published when nothing appeared**, which is every turn of every session that
   * never asked its agent to remember anything — 086's rule that an empty section is its own kind of
   * noise, applied to the ledger rather than to a panel.
   *
   * ⚠️ **A store that cannot be read produces no row and no complaint.** `notesThatAppeared` returns
   * the empty observation and the instructions panel, which reads the whole store on demand and
   * reports its own refusals with reasons, stays the place that says so. A watcher whose failure
   * mode is silence is what 318 §3 rules out; this is a poll whose failure mode is *no claim*.
   *
   * 🔴 **Records; does not send** (320). The message goes back to {@link deliver}, which delivers it
   * after the status that caused it — see {@link recordOurs}. Everything above this line happens in
   * the same place it did before, which is the constraint 318 left and 320 had to keep.
   */
  private recordMemoryNotes(session: HostedSession): RuntimeEventMessage | null {
    const { event, names } = notesThatAppeared(session.memoryNoteDir, session.memoryNotes)
    // Stored whether or not a row was produced: a snapshot only advanced on the turns that spoke
    // would re-report every note it had already reported the next time one more arrived.
    session.memoryNotes = names
    // ⛔ **No turn of ours was open, so there is no window to name and nothing is claimed** (found
    // reviewing this diff). Every ending publishes this, and an ending can arrive without this app
    // having sent anything — a session torn down at startup, a provider that goes idle on its own.
    // The row's sentence says *"between the start and the end of this turn"*, and on that path the
    // start it would be measuring from is the session's registration, not a turn. ⚑ The listing is
    // still taken and still stored: resyncing silently is what stops those notes arriving later as
    // a burst attributed to the first real turn.
    if (!session.turnOpened) return null
    session.turnOpened = false
    return event === null ? null : this.recordOurs(session, event)
  }
}

/**
 * Which of OUR homes this row's files are in, or `null` when the answer is "none of them" (188 §1,
 * from 168 M6).
 *
 * ⛔ **`profile_id` alone cannot answer this, and that is the whole finding.** The column holds null
 * for two unrelated rows: one swept out of the user's own `~/.claude` / `~/.codex`, whose bytes we
 * never owned, and one written before profiles existed, which ran in `default` like everything else
 * did then. `session-store.ts`'s `foundInUserHome` is the distinction — `adopted_at` non-null AND
 * `profile_id` null — and this is that predicate turned into the value the caller actually wants.
 *
 * ⚠️ **The `?? DEFAULT_PROFILE_ID` half is not new policy.** `providerHomePath`, `resumeSession` and
 * `attachHeldSession` in this file already read a null profile as {@link DEFAULT_PROFILE_ID}
 * (620 · spelled `default` here until `592`); the only thing this
 * adds is refusing to do it for the one row where it would be false.
 */
/**
 * ⚑ **Where a cut at `limit` UTF-16 units may END without splitting a character** (671) — one unit
 * earlier when the unit before the cut is a HIGH surrogate, whose LOW half would otherwise be cut
 * off; a low surrogate never begins a pair, so one step is enough. ⛔ `limit` itself when the text
 * is no longer than it, so a message within the bound is never shortened.
 */
function headOf(text: string, limit: number): number {
  if (text.length <= limit) return limit
  const before = text.charCodeAt(limit - 1)
  return before >= 0xd800 && before <= 0xdbff ? limit - 1 : limit
}

/** An incidents reading, with what it is exact at. */
interface StampedIncidents {
  readonly walk: LedgerWalk<WorkIncident>
  readonly seq: number
  /** The earliest time a wait on a time it read ends; it is exact only before. */
  readonly validUntil: number
  readonly holders: ReadonlySet<string>
  readonly live: string
}

/** Each part's coverage under one stamp: complete, partial with the rows it holds, or refused. */
function personsCoverage(
  parts: Omit<PersonsQueue, 'published'>,
  overtaken: boolean,
): Record<PersonsPart, Coverage> {
  const covers = {} as Record<PersonsPart, Coverage>
  for (const part of PERSONS_PARTS) {
    const value = parts[part]
    const key = PERSONS_ROW_KEY[part] as (row: unknown) => string
    covers[part] =
      value === null
        ? { population: 'persons', scope: part, complete: false, ids: [] }
        : !overtaken && everyRowWasRead(value)
          ? { population: 'persons', scope: part, complete: true }
          : {
              population: 'persons',
              scope: part,
              complete: false,
              ids: (value.rows as readonly unknown[]).map(key),
            }
  }
  return covers
}

/** Each long field's kept file, under the resource id its row was given. */
function overflowsKept(kept: readonly (readonly [SendOverflow | null, ResourceRow | null])[]): {
  readonly overflow?: readonly SendOverflow[]
} {
  const overflow = kept.flatMap(([one, row]) =>
    one === null || row === null ? [] : [{ ...one, file: { ...one.file, resource: row.resource } }],
  )
  return overflow.length === 0 ? {} : { overflow }
}
