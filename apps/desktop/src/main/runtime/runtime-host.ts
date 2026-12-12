import type { ConnectionView } from '../../shared/connection-views'
import type { PersonsQuestionsRead } from '../../shared/persons-questions-read'
import type { AddedProviderConnection } from '../../shared/provider-connection-edit'
import { type AskHandoffInput, type AskLedgerReference } from '../../shared/ask-delivery-contracts'
import { ServerConversationRecovery } from './host-split/server-conversation-recovery'
import { RecordWriteFailed } from './record-write'
import { InstructionDecisions } from './host-split/instruction-decisions'
import { WorkspaceAnswers } from './host-split/workspace-answers'
import { AgentCreation } from './agent-creation'
import type {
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
import { errorMessage } from '@brobot2/runtime/wire-values'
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
  type OwedToItsJobs,
  type PlannedWake,
} from './host-split/schedule-planning'
import { QuestionAnswers } from './host-split/question-answers'
import { LedgerWrites } from './host-split/ledger-writes'
import { Launching } from './host-split/launching'
import { StallNotices } from './host-split/stall-notices'
import { GiveWorkDoors } from './host-split/give-work-doors'
import { GivenWork } from './host-split/given-work'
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
import { theSameLevel } from './state-publication-inputs'
import { LocationAccess } from './host-split/location-access'
import type { RuntimeHostDeps } from './host-dependencies'
export type { RuntimeHostDeps } from './host-dependencies'
import { ConversationIdle } from './conversation-idle'
import { ModelCatalogues } from '../models/catalogues'
import { ModelProbe } from './host-split/model-probe'
import { catalogueConnections, recordedServerLaunch, whichServerStarted } from './host-connections'
import type { UpdateProviderConnectionInput } from '../../shared/provider-connection-edit'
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
import { WaitingCount, theWorkListsPieces, waitingTotal } from './waiting-count'
import { personsCoverage } from './persons-coverage'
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
import { ModelLink } from './model-link'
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
import {
  canonicalAddressOf,
  isRecordedServiceConversation,
  resolveConversationAddress,
} from '../../shared/conversation-address'
import { theWorkReplyEvent } from './reply-commit'
import type { WorkReplies } from '../database/work-replies'
import type { WindowWriterStamp } from '../database/window-writer-stamp'
import type { WorkRecords } from '../database/work-records'
import { sqliteWorkReplies } from '../database/sqlite/ledger/work-replies'
import type { KeptResources } from '../database/kept-resources'
import { sqliteKeptResources } from '../database/sqlite/ledger/kept-resources'
import { sqliteLedgerAppends } from '../database/sqlite/ledger/appends'
import { sqliteWorkRecords } from '../database/sqlite/ledger/work-records'
import type { MovedRequests } from '../database/moved-requests'
import { sqliteMovedRequests } from '../database/sqlite/ledger/moved-requests'
import type { LedgerAppends } from '../database/ledger-appends'
import { anOverflowToKeep, madeFilesToKeep } from './kept-files'
import { sendReceipt, type SendFacts } from './send-receipt'
import {
  keepSendOverflow,
  type PreparedSendFiles,
  type PreparedSendText,
  type SendOverflow,
} from './send-overflow'
import type { SendReceipt, SendRecipientState } from '../../shared/tool-outcome'
import type { NewSessionRecord } from '../db/session-store'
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
  theGoAheadWasNotSent,
  approvalDisclosure,
  sessionDisclosures,
  settingsDisclosure,
  instructionsFor,
  type WhatAFailedTurnWasFor,
  type HeldGrant,
  type SessionEnding,
} from './session-disclosures'
export type { WhatAFailedTurnWasFor } from './session-disclosures'
import { theSameIsSaid, whatItSaysIsNotStarted } from './schedule-notices'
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
  mayHandBack,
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
import type { PauseAct, ProviderHomesReprovision } from '../../shared/runtime-ipc'
import { providerAuthPolicies, ProviderConnectionUnavailable } from '../providers/index'
import type { AgentToLaunch, LaunchedAgent } from '../agent-launch'
import type { IdentityFact } from '@brobot2/runtime/provider-module'
import {
  providerDefinitions,
  providerCatalogue as registeredProviderCatalogue,
} from '../providers/index'
import { transcriptMessageForDisplay } from '../error-presentation'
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
  parseLinkTarget,
  unavailableLink,
  type LinkResolution,
} from '../../shared/link-resolution'
import {
  WorkReconciler,
  WORK_RECONCILIATION_MS,
  type CircleStands,
  type ReconciliationPiece,
} from './work-reconciliation'
import type {
  HolderReconciliationReceipt,
  ProviderFailureReconciliationEvent,
  WorkRecoveryEvent,
  ReconciliationReceipt,
  WorkReconciliationEvent,
} from '../../shared/reconciliation-contracts'
import { indexWorkerReadings } from '../worker-readings'
import type { WorkerBindingReading } from '../../shared/worker-reading'
import type { StartAttemptLine } from '../start-attempt-line'
import type { NormalWorkerAssignment, WorkerBorn } from '../profile-execution-file'
import { TURN_ATTRIBUTION_KEYS, type SetStarredConversation } from '../../shared/runtime-ipc'
import type { MoveOffer, MoveRequestAck, DecideMoveRequestInput } from '../../shared/move-contracts'
import { BUILT_IN_SKILLS_FAILURE } from '../../shared/built-in-skills'
import { randomUUID } from 'node:crypto'
import { returnedDocumentIndex } from '../resources/returned-document-index'
import { CurrentProviderLimitFacts } from './current-provider-limit-facts'
import type { PreparedBuiltInSkills } from '../skills/prepare-built-in-skills'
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
import {
  type UserInputQuestion,
  TurnInProgress,
  type AgentToolset,
  type AgentToolAnswer,
  type LaunchSetting,
} from '@brobot2/runtime'
import {
  onAServer,
  providerDescriptor,
  providerRecord,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import { archivedInMemory, type ArchivedConversations } from '../archived-file'
import type {
  ArchiveOutcome,
  DeleteOutcome,
  DeleteVerdict,
} from '../../shared/conversation-archive'
import { userProviderHomePath } from '../adopt/user-homes'
import { ReopenQueue } from './reopen-queue'
import { type InstructionContext, type TheBuildRunning } from './factory-text'
import { notesThatAppeared } from './memory-notes'
import type { ProviderSignIn } from '@brobot2/runtime/provider-module'
import type { AdmittedSignIn } from '../providers'
import type { GivenFolder } from '../../shared/work-folders'
import { PROVIDER_NAME } from '../../shared/runtime-ipc'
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
import { SessionUnavailable } from './session-unavailable'
import type { ListsAsLastRead } from '../models/model-rails'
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
import { missingStartChoices, refuse, type SpawnRefusal } from './spawn-rails'
import { foldProfileName } from '../../shared/identity'
import { createSqliteAgentNotes } from '../database/sqlite/agents/own-notes'
import type { AgentCreationBook, AgentNotes, AgentRulesBook } from '../database/agents'
import { asyncAgentCreationBook, asyncAgentRulesBook } from '../database/sqlite/agents/rules-book'
import { LinkAnswers, type ReadLinkAnswer } from './link-answers'
import type { Exchange, ReceivedInATurn, TranscriptAsked } from '../../shared/last-exchange'
import type { WhatARestartWouldStopIn } from '../../shared/updates'
import {
  anAddressOf,
  theConversationCalled,
  theWorkAlone,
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
import { type OfferedFile, type ResourceRefusal } from '../resources/resources'
import {
  libraryChild,
  type LibraryEntry,
  type LibraryPage,
  type LibraryQuery,
} from '../library/session-library'
import type { SessionBundle } from '../archive/export-session'
import type { TurnAsSent } from '../../shared/turn-as-sent'
import { createLaunchRegistry, type Launch } from './launch-registry'
import { joinLiveHosts, workRunningElsewhere, type LiveHost } from './live-hosts'
import {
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
  type ConversationStartChoice,
  type RuntimeEventMessage,
  type QueueOutcome,
  type WordsKeptForItsStart,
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
  StateWork,
} from '../../shared/task-contracts'
import { aPersonsOwnWords } from '../../shared/a-persons-own-words'
import { ledgersSkippedOf } from '../db/session-store'
import { rowsUnreadOnce } from '../../shared/rows-unread'
import { type Committed, type CommittedRow } from '../database/committed-changes'
import type {
  LeftRunning,
  OpenTurn,
  RecordedSession,
  ResumableSession,
  ResourceRow,
  SessionStore,
  ThreadLeadRow,
  WaitingMessage,
  WorkRow,
} from '../db/session-store'
import type { RowsUnread } from '../../shared/rows-unread'
import { AGENT_TOOL_SERVER, agentToolsFor } from './agent-tools'
import { type ExternalMcpServerReach, type ExternalMcpServerRow } from '../../shared/external-mcp'
import type { RefusalFacts } from '../../shared/refusals'
import type { ToolName, ToolRefusal } from './agent-tools'
import type { AgentStatusRead } from './tool-families/host'
import {
  type AQuestionAStopEnded,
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
import { ACommandTakesNoAttachments } from './a-command-goes-as-typed'
import {
  AN_AGENT_THIS_APP_CANNOT_NAME,
  REPLY_LANDED,
  admitReply,
  refuseReply,
  replyUnkeptFileReason,
  type WhatMadeItFalse,
  type ReplyOutcome,
  type ReplyRefusal,
} from './reply-rails'
import { givenByAConversation } from '../../shared/tasks'
import { composeWhatEachPieceIsWaitingOn } from '../../shared/task-wait-vocabulary'
import { thePiecesTheTurnNames } from '../../shared/piece-fold'
import type { AgentMessageKind, WaitOn } from '../../shared/task-contracts'
import type {
  PieceAConversationGave,
  PieceRow,
  TaskOutcome,
  WhatAConversationIsWaitingOn,
  WhatEachConversationIsWaitingOn,
  WorkGivenOut,
} from '../../shared/task-contracts'
import { REQUEST_IS_OPEN } from '../../shared/questions'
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
import type { WorkSearchQuery, WorkSearchResult } from '../../shared/work-search'
import { WorkSearch } from './work-search'
import { LIMITS_READ_BOUNDS } from '../database/limits-bounds'
import { PersonsQuestions } from './persons-questions'
import { pendingCardsIn } from './host-split/pending-cards'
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
import { type AppNotice } from '../../shared/app-notice'
import type {
  AgentInstructionsReading,
  InstructionAskWaiting,
  RulesAuthor,
} from '../../shared/own-instructions'
import { howTheRulesBegin } from '../../shared/own-instructions'
import {
  type OwnNotesWrite,
  type OwnNoteWrite,
  type OwnNotesReading,
  type OwnNotesReceipt,
  type AgentOwnNotesReading,
} from '../../shared/own-notes'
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
import type { LastReported, SpawnEdge, WhoCalledWhom, WorkEdge } from '../../shared/who-called-whom'
import {
  type ForestNodesPage,
  type ForestReading,
  type ForestScope,
} from '../../shared/the-whole-forest'
import type { ActedBy } from '../../shared/who-did-it'
import {
  PROVIDER_WALL_LOOKBACK_MS,
  type ProviderLimitAccountLife,
  type ProviderLimitSeen,
} from '../../shared/provider-limit'
import { type WorkIncident } from '../../shared/work-incidents'
import type { PublicationEpoch } from '../../shared/data-version'
import {
  type ListingAnswer,
  type ListingRefused,
  type RecentConversation,
} from '../../shared/listing-published'
import {
  type CountedRows,
  type PersonsQueue,
  type PersonsQueueAnswer,
  type PersonsQueueRefused,
} from '../../shared/persons-published'
import { limitIdentity, type ReadingInUse } from '../usage-readings/limits-in-use'
import type { KnownAccount } from '../provider-accounts-file'
import { whatTheThreadHolds } from './codex-lead'
import type { AgentRemoved, ItsProvider } from '../../shared/agent-roster'
import type {
  ModelAndEffort,
  SelectedModel,
  WhereItCameFrom,
} from '../../shared/model-choice-contracts'
import {
  questionText,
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
import { type DigestReading } from '../../shared/digest'
import { newQueuedMessageId, rowOfHeldMessage } from './queued-message'
import { type McpServerRequestWaiting } from '../../shared/mcp-server-requests'
import type { QueuedMessage } from './queued-message'
import { DEFAULT_PROFILE_ID, assertProfileMayBeCreated } from '../profiles'
import type { WhatIsBeingDone } from '../../shared/what-is-being-done'
import { backgroundWhat, scheduleHeld } from '../../shared/agent-state'
import type { AgentState, ScheduleLevel } from '../../shared/agent-state-contracts'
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
  NO_CUTS_KEPT,
  type CutRecord,
  type CutState,
  type KeptCuts,
  type NotContinuedBecause,
} from '../turns-the-app-cut-file'
import { hostCalendar, RECEIPTS_LEVEL_SOURCE, ScheduleEvidence } from './schedule-evidence'
import { profileSignInKey, sessionSignInKey, ItsSignInMovedOn } from './host-split/sign-ins'
import { externalMcpContext, TOLD_ABOUT_A_SERVER_REQUEST } from './host-split/server-requests'
import { ConversationInspection, noPageBefore } from './host-split/conversation-inspection'
import {
  type WhatTheGateDecided,
  type WhatTheGateIsAsked,
  WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
  workFoldersIn,
  grantOf,
  aPersonsOwn,
  keptFileOf,
} from './host-split/whose-words'
import { type UnclaimedSession, NO_SURFACE } from './host-split/unclaimed-sessions'
import { ReopenAndAttach } from './host-split/reopen-and-attach'
import {
  isRunnableHeldMessage,
  somethingRunnableIsHeld,
  aReplacementGoesFirst,
  type OwedQuestion,
  type OwedBy,
  type IntoItsLedger,
  type TheHeldMessagesCarrying,
  type WhereAReplyWent,
  type WhereHeldWordsWait,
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
  type RefusedInputReference,
  theProviderLostIt,
  type SetAsideFor,
  type BringingBack,
  whatACarryOnWouldAnswer,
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
  NEWER_WORDS_ABOUT_ITS_JOBS_NOW,
  RESTART_WAKE_GAP_MS,
  WALLS_READ_FOR_MS,
  AFTER_THE_RESET_MS,
  LOOK_AT_THE_LIMIT_AGAIN_MS,
  RESTART_STOPPED_WITHIN_MS,
  A_PROGRAM_IS_STARTED_AGAIN_AFTER_MS,
  LIMIT_WAKES_APART_MS,
  ACCOUNT_WAIT_MS,
  ACCOUNT_LOOK_EVERY_MS,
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
import { CURRENT_RULES_CHARS, PREVIEW_CHARS } from '../../shared/text-budgets'
import type { AcceptedAskReceipt, RecordedAskAttempt } from './host-split/ask-handoffs'
import { Teardown } from './host-split/teardown'
import { ServiceConversations } from './host-split/service-conversations'
import { PieceEndings, type TakeBackRefused, type TakeBackReady } from './host-split/piece-endings'
import { Reconciliation } from './host-split/reconciliation'
import { ScheduledWork } from './host-split/scheduled-work'
import type {
  ScheduledOccurrence,
  ScheduleWorkInput,
  ScheduleWorkResult,
} from '../../shared/scheduled-work-contract'
import { MovesAndAnswers } from './host-split/moves-and-answers'
import { DeleteAndArchive } from './host-split/delete-and-archive'
import { ServiceStarts } from './host-split/service-starts'
import { RestartCuts } from './host-split/restart-cuts'
import { StartupAfterRestart } from './host-split/startup-after-restart'
import { ChangeTracking } from './host-split/change-tracking'
import { WakeUpArming } from './host-split/wake-up-arming'
import { QuestionDelivery } from './host-split/question-delivery'
import { WakeUpRuns } from './host-split/wake-up-runs'
import { Resuming } from './host-split/resuming'
import { HeldQueue } from './host-split/held-queue'
import { EverythingPaused, NOT_KEPT } from './host-split/everything-paused'
import { ListingsAndWindowReads } from './host-split/listings-and-window-reads'

export class RuntimeHost implements LiveHost {
  /**
   * Every session id this host owns — from the moment it is RESERVED, not from the moment a
   * provider answers. See {@link SessionSlot}.
   */
  /** The claim outlives bounded cancellation; this map only serves this host’s Cancel buttons. */
  private readonly signIns = new Map<string, { profileId: string; signIn: ProviderSignIn }>()
  /** Keep exact spellings in an array: overlapping launches release their own claim. */
  private readonly profilesBeingCreated: string[] = []
  /** Reloads keep the window id, so owner release must also cancel pending reopens. */
  private readonly ownedWaits = new Set<{ readonly ownerId: string; released: boolean }>()
  private readonly slots = new Map<string, SessionSlot>()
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
  private readonly bringingBack = new Map<string, BringingBack>()
  /**
   * Hold deliveries until their piece is recorded, so concurrent messages get the right framing.
   */
  private readonly deliveriesInFlight = new WeakMap<HostedSession, Set<Promise<void>>>()
  private readonly keptFiles: KeptFiles
  /** 731 · how much waits on a person, told to the Dock and the windows when it changes. */
  private readonly waitingCount: WaitingCount = new WaitingCount(
    () => this.listingsAndWindowReads.waitingOnAPersonForTheDock(this.initialReconciliation),
    (count, unread) => this.deps.waitingCountMoved?.(count, unread),
    () => this.waitingRowsUnread,
  )
  private waitingRowsUnread = 0
  private readonly now: () => number
  private readonly modelCatalogues: ModelCatalogues

  /** Count overlapping rebuilds: none has a live slot, but each must keep the marker in use. */
  private readonly building = new Map<string, number>()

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

  private readonly upSince: number

  private readonly startupRepairs = new Set<string>()
  private startupSteps: Iterator<() => void> | undefined
  private startupStep: (() => void) | undefined
  private startupAdvance: Promise<void> | undefined
  private finishStartup: (() => void) | undefined
  private repairingStartup = false
  private startupBegun = false

  private readonly startsInFlight = new Map<string, Promise<string>>()

  private readonly signInReopens: ReopenQueue
  private readonly signInStops = new Set<HostedSession>()
  private readonly usageRefusedMail = new Map<
    string,
    Pick<HostedSession, 'provider' | 'profileId' | 'lifeSince'>
  >()
  private readonly signInRestarts = new WeakSet<HostedSession>()

  private readonly replacedBy = new Map<string, string>()

  private readonly statesToAsk = new Set<string>()

  private flushAsked = false
  private flushInFlight: Promise<void> | undefined
  private flushAgain = false

  private readonly filesToSay: { readonly piece: string; readonly resources: readonly string[] }[] =
    []

  /** Forget the last push after a listing read, which may observe a state that changes back. */
  private readonly stateSaid = new Map<
    string,
    { readonly key?: string; readonly state: AgentState | null }
  >()

  /**
   * Forget cached waits on ledger writes and slot end, so answered tasks stop reading as waiting.
   */
  private readonly waitAsLastRead = new Map<string, ItsLedger>()

  /** Keep work reads separate from waits: different ledger rows invalidate them. */
  private readonly workOutAsLastRead = new Map<string, readonly PieceRow[]>()

  private readonly contextAsLastRead = new Map<
    string,
    { readonly through: number; readonly context: LastReported['context'] }
  >()

  private readonly heldAsLastRead = new Map<string, ReadonlyMap<string, string>>()

  /** Recorded dependency edges only; never an input to state derivation. */
  private readonly waitsOnTheAnswerOf = new Map<string, string>()

  /** Recorded dependency edges only; never an input to state derivation. */
  private readonly waitsOnTheWorkOf = new Map<string, readonly string[]>()

  /** Recorded dependency edges only; never an input to state derivation. */
  private readonly owesTheAnswersOf = new Map<string, readonly string[]>()

  private readonly owedAsLastRead = new Map<string, readonly OwedQuestion[]>()

  /** This index locates ledgers; each answer still folds their current routing rows. */
  private routedTo: Map<string, Set<string>> | null = null
  private listingVersion = 0
  private listingKept:
    | {
        readonly at: number
        readonly resumable: ResumableSessionInfo[]
        readonly unresumable: UnresumableSessionInfo[]
        readonly complete: boolean
      }
    | undefined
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

  /** If the roster could not be read, recheck all dependants on the next announcement. */
  private rosterAsLastAnnounced: readonly AgentIdentity[] | null = null

  private readonly wakeUps = new Map<string, WakeUp>()

  private readonly wakingForItsJobs = new Set<string>()

  private readonly scheduleEvidence = new Map<string, ScheduleEvidence>()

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

  /** Hold stalled notices while a restart or cut continuation is about to drive the work. */
  private readonly startComingAfterTheRestart = new Set<string>()
  /** Hold stalled notices until the renewed-login reopen is decided. */
  private readonly aReopenIsBeingDecidedFor = new Map<string, number>()

  /** Conversations whose reopen the person's Claude Code renewed the login for, until it launches. */
  private readonly renewedForItsReopen = new Set<string>()
  /** Conversations reopened on a fresh copy of their Codex sign-in, until the reopen is written. */
  private readonly reopenedOnAReplacedCopy = new Set<string>()
  private readonly answersOnTheirWay = new Set<string>()
  private readonly providerLimitFacts = new CurrentProviderLimitFacts()
  private readonly providerLimitLives = new Map<
    string,
    { readonly provider: Provider; readonly life: object }
  >()
  private readonly providerBlockSaid = new Map<string, string>()
  private providerLimitEpoch = 0
  private providerLimitExpiry: ReturnType<typeof setTimeout> | null = null

  private wallsForTheHold: {
    readonly at: number
    readonly rows: readonly ProviderLimitSeen[]
  } | null = null
  private readonly theResets = new Map<
    Provider,
    { readonly at: number; readonly timer: ReturnType<typeof setTimeout> }
  >()
  /** Limits recorded before a sign-in change must not hold the new sign-in. */
  private readonly signInChangedAt = new Map<Provider, number>()
  private readonly notStalledAtTheLaunch = new Set<string>()
  private restartWakes: Promise<void> = Promise.resolve()
  private workReconciler: WorkReconciler | undefined
  private initialReconciliation: Promise<void> | undefined
  private reconciliationTimer: ReturnType<typeof setInterval> | undefined
  private windowCheckpointTimer: ReturnType<typeof setTimeout> | undefined
  /** When the last start in that line ended, on a clock that is never set. */
  private lastPacedStart = Number.NEGATIVE_INFINITY
  private cutsKept: KeptCuts = NO_CUTS_KEPT
  private cutsAreReadable = true
  private readonly cutsThisLaunchContinues = new Set<string>()
  private readonly itsIdentity = new WeakMap<HostedSession, Promise<string | null>>()
  private readonly identityKnown = new WeakMap<HostedSession, string | null>()
  private readonly limitAccountLives = new Map<string, Map<number, string | null>>()
  private readonly cutStartedTheLife = new WeakSet<HostedSession>()
  private readonly lifeLaunched = new WeakMap<
    HostedSession,
    { readonly generation: number; readonly launched: number }
  >()
  private readonly aTurnWentIn = new WeakSet<HostedSession>()
  /** Send the held batch with its checked continuation; the person’s own words never wait. */
  private readonly cutHoldsTheFirstBatch = new Set<string>()
  private readonly continuationLife = new Map<string, HostedSession>()
  /** {@link RuntimeHostDeps.aProgramStartsAgainAfterMs}. */
  private readonly aProgramStartsAgainAfterMs: number
  /** {@link RuntimeHostDeps.limitWakesApartMs}. */
  private readonly limitWakesApartMs: number
  private readonly limitLines = new Map<Provider, Promise<void>>()
  private readonly lastLimitWake = new Map<Provider, number>()
  private readonly limitWakesPlanned = new Set<string>()
  private readonly watchingTheCut = new Map<string, RuntimeEventSink>()
  private readonly itsStreamBroke = new WeakSet<HostedSession>()
  private readonly sparedAtTheLaunch = new Map<string, string>()
  /** How long a woken life's account is waited for ({@link ACCOUNT_WAIT_MS}). */
  private readonly accountWaitMs: number
  private readonly wordsHeld = new Map<string, readonly ToldNotice[]>()
  /** Publish new ledger rows to windows watching a stopped conversation. */
  private readonly lookingAtItsRecord = new Map<string, Map<string, OneLook>>()
  private readonly startsReserved = new Map<string, ScheduleStartReservation>()
  private readonly wakeUpsDue = new Map<string, WakeUp>()
  /** Whether a turn in that line is taken for them ({@link takeATurnInTheLine}). */
  private aWakeUpHoldsATurn = false
  private scheduleStartsClosed = false
  private scheduleReservationCompletions = Promise.resolve()
  private readonly reopeningForWhatWaited = new Set<string>()
  /**
   * The conversations this app stopped to reopen for the tools a person approved
   * ({@link reopenWhenItsToolsMoved}), until the start for what they held answers.
   */
  private readonly reopeningForApprovedTools = new Set<string>()
  private readonly mcpServerRequests: McpServerRequests

  private readonly startingForADeliveryWithNoWindow = new Set<string>()

  /** Delivery reopens wait out the previous provider launch. */
  private readonly startingForADelivery = new Set<string>()

  private reservingAStartFrom: string | null = null

  private readonly arrivals = new Map<string, Promise<void>>()

  private readonly repliesOnTheirWay = new Map<string, number>()

  private readonly askAgainOnceItArrived = new Set<string>()

  private readonly providerFailedWith = new Map<string, string>()

  private readonly heldAtAStop = new Map<string, QueuedMessage[]>()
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

  private readonly piecesTheCutsWereOn = new Map<string, string>()

  /** Services' lives asked to stop, by how many of those stops are still on their way. */
  private readonly stopsOnTheirWay = new Map<HostedSession, number>()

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
    this.modelLink = new ModelLink(
      this.deps.store,
      this.deps.modelLinkReader,
      (provider, settings) =>
        providerDefinitions[provider]?.launch.effortFromSettings?.(settings) ?? null,
      () => this.theWorldMoved('conversations'),
      this.deps.modelLinkDeadlineMs,
    )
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
      afterTheModelLink: (conversation) => this.afterTheModelLink(conversation),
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
      checkCwd: (path, connectionId) => this.checkCwd(path, connectionId),
      addressOf: (conversation) => canonicalAddressOf(this.deps.store, conversation),
      resolveConversationAddress: (address) => resolveConversationAddress(address, this.deps.store),
      isAConversation: (conversation) =>
        this.slots.has(conversation) || this.deps.store.recordedOne(conversation) !== null,
      profileOf: (conversation) =>
        this.profileOf(conversation) ?? this.slots.get(conversation)?.profileId ?? null,
      connectionNamed: (...asked) => this.agentBookAndModels.theConnectionNamed(...asked),
      launchChoices: () => this.launchChoicesForGive(),
      connectionOf: (conversation) =>
        this.slots.get(conversation)?.session?.connection.id ??
        this.deps.store.connectionOf(conversation),
      theProviderOfConversation: (conversation) => this.theProviderOfConversation(conversation),
      thePairItRunsOn: (conversation) => this.thePairItRunsOn(conversation),
      switchedFor: (conversation, choice) => this.switchedFor(conversation, choice),
      switchedBack: (conversation, wrote, was) => this.switchedBack(conversation, wrote, was),
      keptFor: (conversation, spelled) => this.keepFilesForSend(conversation, spelled),
      theBriefTo: (conversation, giving, by, onRecorded, deliver) =>
        this.theBriefTo(conversation, giving, by, onRecorded, deliver),
      queueTheBrief: (to, brief, by, giving, onAStop) =>
        this.queueAs(to, brief, by, [], 'work', { giving }, null, 'as-it-finds-it', onAStop),
      giveToService: (profileId, conversation, provider, connectionId, giving, pairAsked) => {
        const messageId = newQueuedMessageId()
        if (conversation === null) {
          if (provider === null) throw new Error(`${profileId} has no provider`)
          return this.serviceConversations.recordTheServiceConversation(
            profileId,
            provider,
            false,
            connectionId,
            pairAsked ?? undefined,
            { giving, messageId },
          )
        }
        const accept = (): string => {
          this.serviceConversations.acceptAtTheService(
            conversation,
            giving,
            messageId,
            pairAsked,
            connectionId,
          )
          return conversation
        }
        return this.startupRepairs.has(conversation)
          ? this.settleBeforeUse(conversation).then(accept)
          : accept()
      },
      whenItsActivePieceStalled: (service) => this.whenItsActivePieceStalled(service),
      queuedAhead: (piece, owner) => this.queuedAhead(piece, owner),
      stallsIn: (conversation, giver, stalledWhenRecorded) =>
        this.stallsIn(conversation, giver, stalledWhenRecorded),
      whatAGrantReaches: (conversation) => this.whatAGrantReaches(conversation),
      whatItRunsOnNow: (conversation, judged, how, from, named) =>
        this.whatItRunsOnNow(conversation, judged, how, from, named),
      startFromAGive: (start, startsOn, giving, connectionId) => {
        this.reservingAStartFrom = giving.parent
        const starting = this.createSession(
          {
            provider: start.provider,
            ...(start.cwd === null ? {} : { cwd: start.cwd }),
            approvalMode: start.approvalMode,
            profileId: start.profileId,
            ...(connectionId === undefined ? {} : { connectionId }),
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
      (sessionId) => this.runsOnAServer(sessionId),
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
      (provider, profileId, connectionId) =>
        connectionId === undefined
          ? this.askProviderForModels(provider, profileId)
          : this.askProviderForModels(provider, profileId, connectionId),
      () => this.launches.closed,
      (conversation) => this.theProviderOfConversation(conversation),
      () => this.now(),
      () => this.theWorldMoved('agents'),
      errorMessage,
      async (provider, connectionId) => {
        const connection = this.deps.door.chosen(provider, connectionId)
        return (await this.providerVersions(connection))[provider].version
      },
      catalogueConnections(() => this.deps),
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
    this.takeTheKeptUsage()
    // …and what it had already done about each stopped conversation's scheduled jobs.
    this.takeTheKeptAttempts()
    // …and how each profile runs its work.
    this.takeTheProfileExecution()
    this.takeTheKeptCuts()
    this.takeTheKnownAccount()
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
    joinLiveHosts(this)
    const elsewhere = workRunningElsewhere(this)
    const launchedAt = this.now()
    if (elsewhere.size > 0) {
      console.info(
        `runtime host: ${elsewhere.size} session(s) are being run by another live host in this ` +
          `process and are left exactly as they are`,
      )
    }
    // Read crash evidence before any repair closes its turn.
    const store = this.deps.store
    const remoteStillOpen = new Set(
      store.startupRepairOwners('runs').filter((id) => recordedServerLaunch(store, id)),
    )
    const leftRunning = this.whatACrashLeftRunning(new Set([...elsewhere, ...remoteStillOpen]))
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
    const runningNow = (): Set<string> =>
      new Set([...elsewhere, ...remoteStillOpen, ...workRunningElsewhere(this)])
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
          const routed = host.deps.store.startupRepairOwners('requests')
          const listing = host.windowReads.currentListing()
          // The listing carries both folds, including unread rows. Missing or unread evidence
          // leaves an owner in the writer's repair so it can check and report the ledger itself.
          const raisedRead = new Set(
            listing?.work.raised.filter(([, fact]) => fact.skipped.length === 0).map(([id]) => id),
          )
          const settled = new Set(
            listing?.routes
              .filter(
                (route) =>
                  raisedRead.has(route.sessionId) &&
                  route.skipped.length === 0 &&
                  route.requests.every((request) => !REQUEST_IS_OPEN[request.state]),
              )
              .map((route) => route.sessionId),
          )
          selected = routed.filter((one) => owners.has(one) && !settled.has(one))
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
    try {
      for (const one of this.deps.store.replacements()) this.replacedBy.set(one.replaced, one.by)
      this.refreshWorkerReadings()
    } catch (error) {
      console.warn(
        `runtime host could not read which conversations were replaced: ${errorMessage(error)}`,
      )
    }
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
      scheduledWork: () => this.scheduledWork.settle(),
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
      verdictsMoved: () => this.theWorldMoved('persons'),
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

  private beginTheDeferredStartup(): void {
    if (this.startupBegun || this.launches.closed) return
    this.startupBegun = true
    void this.finishTheDeferredStartup()
  }

  private readonly startupAfterRestart = new StartupAfterRestart(() => this.deps, {
    aCutToContinue: (...args) => this.aCutToContinue(...args),
    aPacedStartEnded: (...args) => this.aPacedStartEnded(...args),
    aStoppedConversation: (...args) => this.aStoppedConversation(...args),
    continueOnItsLife: (...args) => this.continueOnItsLife(...args),
    ensureRunning: (...args) => this.ensureRunning(...args),
    holdUntilItStarts: (...args) => this.holdUntilItStarts(...args),
    keptStopped: (...args) => this.keptStopped(...args),
    letGoOfItsMissedJobs: (...args) => this.letGoOfItsMissedJobs(...args),
    notContinued: (...args) => this.notContinued(...args),
    originalBriefForItsStart: (...args) => this.originalBriefForItsStart(...args),
    planItsWake: (...args) => this.planItsWake(...args),
    rebuiltFromItsRow: (...args) => this.rebuiltFromItsRow(...args),
    releaseTheFirstBatch: (...args) => this.releaseTheFirstBatch(...args),
    runsOrStartsHere: (...args) => this.runsOrStartsHere(...args),
    startable: (...args) => this.startable(...args),
    tellWhoeverGaveTheWork: (...args) => this.tellWhoeverGaveTheWork(...args),
    theCutsStartBegins: (...args) => this.theCutsStartBegins(...args),
    thePieceItIsOn: (...args) => this.thePieceItIsOn(...args),
    theServiceOf: (...args) => this.theServiceOf(...args),
    wakeInRestartOrder: (...args) => this.wakeInRestartOrder(...args),
    whyItNoLongerGoes: (...args) => this.whyItNoLongerGoes(...args),
    archived: () => this.archived,
    cutHoldsTheFirstBatch: () => this.cutHoldsTheFirstBatch,
    cutsKept: () => this.cutsKept,
    finishStartup: () => this.finishStartup,
    setFinishStartup: (value) => {
      this.finishStartup = value
    },
    launches: () => this.launches,
    notStalledAtTheLaunch: () => this.notStalledAtTheLaunch,
    now: () => this.now,
    repairingStartup: () => this.repairingStartup,
    setRepairingStartup: (value) => {
      this.repairingStartup = value
    },
    restartWakes: () => this.restartWakes,
    setRestartWakes: (value) => {
      this.restartWakes = value
    },
    slots: () => this.slots,
    startComingAfterTheRestart: () => this.startComingAfterTheRestart,
    startGapMs: () => this.startGapMs,
    startupAdvance: () => this.startupAdvance,
    setStartupAdvance: (value) => {
      this.startupAdvance = value
    },
    startupRepairs: () => this.startupRepairs,
    startupStep: () => this.startupStep,
    setStartupStep: (value) => {
      this.startupStep = value
    },
    startupSteps: () => this.startupSteps,
    setStartupSteps: (value) => {
      this.startupSteps = value
    },
  })

  private finishTheDeferredStartup(): Promise<void> {
    return this.startupAfterRestart.finishTheDeferredStartup()
  }

  private settleBeforeUse(owner: string): Promise<void> {
    return this.startupAfterRestart.settleBeforeUse(owner)
  }

  private whoAWakeUpWillStartForAJob(
    elsewhere: ReadonlySet<string>,
    levels: ScheduleLevelsAtTheLaunch | null,
  ): ReadonlySet<string> {
    return this.startupAfterRestart.whoAWakeUpWillStartForAJob(elsewhere, levels)
  }

  private wakeWhatTheRestartStopped(
    found: ReturnType<SessionStore['backgroundTheRestartStopped']>,
    elsewhere: ReadonlySet<string>,
  ): void {
    return this.startupAfterRestart.wakeWhatTheRestartStopped(found, elsewhere)
  }

  private stallWhatItsJobWouldHaveDriven(conversation: string): void {
    return this.startupAfterRestart.stallWhatItsJobWouldHaveDriven(conversation)
  }

  private readonly restartCuts = new RestartCuts(() => this.deps, {
    aProgramsWakeComes: (...args) => this.aProgramsWakeComes(...args),
    askItsGiversAgain: (...args) => this.askItsGiversAgain(...args),
    continueOnItsLife: (...args) => this.continueOnItsLife(...args),
    ensureRunning: (...args) => this.ensureRunning(...args),
    goAtTheReset: (...args) => this.goAtTheReset(...args),
    invalidateProviderLimitFacts: (...args) => this.invalidateProviderLimitFacts(...args),
    keptStopped: (...args) => this.keptStopped(...args),
    limitAccountSnapshot: (...args) => this.limitAccountSnapshot(...args),
    notContinued: (...args) => this.notContinued(...args),
    prepareProviderLimitFacts: (...args) => this.prepareProviderLimitFacts(...args),
    releaseTheFirstBatch: (...args) => this.releaseTheFirstBatch(...args),
    runsOrStartsHere: (...args) => this.runsOrStartsHere(...args),
    startable: (...args) => this.startable(...args),
    theCutHasAged: (...args) => this.theCutHasAged(...args),
    theLimitsCutsOf: (...args) => this.theLimitsCutsOf(...args),
    theOpenTurnOf: (...args) => this.theOpenTurnOf(...args),
    theResetItWaitsFor: (...args) => this.theResetItWaitsFor(...args),
    wakeInRestartOrder: (...args) => this.wakeInRestartOrder(...args),
    aProgramStartsAgainAfterMs: () => this.aProgramStartsAgainAfterMs,
    archived: () => this.archived,
    cutHoldsTheFirstBatch: () => this.cutHoldsTheFirstBatch,
    cutTurnContinuations: () => this.cutTurnContinuations,
    cutsAreReadable: () => this.cutsAreReadable,
    setCutsAreReadable: (value) => {
      this.cutsAreReadable = value
    },
    cutsKept: () => this.cutsKept,
    setCutsKept: (value) => {
      this.cutsKept = value
    },
    cutsThisLaunchContinues: () => this.cutsThisLaunchContinues,
    identityKnown: () => this.identityKnown,
    lastLimitWake: () => this.lastLimitWake,
    lastPacedStart: () => this.lastPacedStart,
    setLastPacedStart: (value) => {
      this.lastPacedStart = value
    },
    launches: () => this.launches,
    limitAccountLives: () => this.limitAccountLives,
    limitLines: () => this.limitLines,
    limitWakesApartMs: () => this.limitWakesApartMs,
    limitWakesPlanned: () => this.limitWakesPlanned,
    lookAtTheLimitAgainMs: () => this.lookAtTheLimitAgainMs,
    now: () => this.now,
    piecesTheCutsWereOn: () => this.piecesTheCutsWereOn,
    providerLimitEpoch: () => this.providerLimitEpoch,
    restartWakes: () => this.restartWakes,
    setRestartWakes: (value) => {
      this.restartWakes = value
    },
    signInChangedAt: () => this.signInChangedAt,
    slots: () => this.slots,
    sparedAtTheLaunch: () => this.sparedAtTheLaunch,
    startComingAfterTheRestart: () => this.startComingAfterTheRestart,
    startsInFlight: () => this.startsInFlight,
    wallsForTheHold: () => this.wallsForTheHold,
    setWallsForTheHold: (value) => {
      this.wallsForTheHold = value
    },
    watchingTheCut: () => this.watchingTheCut,
  })

  private takeTheKeptCuts(): void {
    return this.restartCuts.takeTheKeptCuts()
  }

  private keepTheCuts(next: KeptCuts): boolean {
    return this.restartCuts.keepTheCuts(next)
  }

  private moveTheCut(conversation: string, state: CutState): boolean {
    return this.restartCuts.moveTheCut(conversation, state)
  }

  private aCutToContinue(conversation: string): boolean {
    return this.restartCuts.aCutToContinue(conversation)
  }

  private whatACrashLeftRunning(elsewhere: ReadonlySet<string>): readonly LeftRunning[] {
    return this.restartCuts.whatACrashLeftRunning(elsewhere)
  }

  private keepTheTurnsTheQuitCuts(closing: readonly HostedSession[]): void {
    return this.restartCuts.keepTheTurnsTheQuitCuts(closing)
  }

  private theCutsToContinue(
    leftRunning: readonly LeftRunning[],
    launchedAt: number,
    owners?: ReadonlySet<string>,
  ): Set<string> {
    return this.restartCuts.theCutsToContinue(leftRunning, launchedAt, owners)
  }

  private continueTheCutTurns(
    continuing: ReadonlySet<string>,
    elsewhere: ReadonlySet<string>,
  ): void {
    return this.restartCuts.continueTheCutTurns(continuing, elsewhere)
  }

  private wakeForBriefsTheQuitLeft(
    quitClosed: readonly string[],
    running: ReadonlySet<string>,
  ): void {
    return this.startupAfterRestart.wakeForBriefsTheQuitLeft(quitClosed, running)
  }

  private hasABriefToWakeFor(conversation: string): boolean {
    return this.startupAfterRestart.hasABriefToWakeFor(conversation)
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

  private startForTheCut(conversation: string, noticeId: string): Promise<void> {
    return this.restartCuts.startForTheCut(conversation, noticeId)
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

  private theCutsStartBegins(conversation: string): boolean {
    return this.restartCuts.theCutsStartBegins(conversation)
  }

  private aPacedStartEnded(conversation: string, noticeId: string | undefined): void {
    return this.restartCuts.aPacedStartEnded(conversation, noticeId)
  }

  private askItsGiversAgain(conversation: string): void {
    return this.startupAfterRestart.askItsGiversAgain(conversation)
  }

  private stallWhatACutLeft(conversation: string): void {
    return this.cutTurnContinuations.stallWhatACutLeft(conversation)
  }

  private theContinuationWasSent(session: HostedSession, noticeId: string): void {
    return this.cutTurnContinuations.theContinuationWasSent(session, noticeId)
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
    return this.restartCuts.aContinuationLetGo(conversation, noticeId, why)
  }

  private theOpenTurnOf(session: HostedSession): OpenTurn | null {
    return this.cutTurnContinuations.theOpenTurnOf(session)
  }

  private keepWhatItsProgramCut(session: HostedSession): void {
    return this.restartCuts.keepWhatItsProgramCut(session)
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

  private wakeTheLimitsCuts(provider: Provider): void {
    return this.restartCuts.wakeTheLimitsCuts(provider)
  }

  private theResetALimitsCutWaitsFor(
    provider: Provider,
    record: CutRecord,
    readTheWalls = true,
  ): number {
    return this.restartCuts.theResetALimitsCutWaitsFor(provider, record, readTheWalls)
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

  private forgetTheirCuts(gone: ReadonlySet<string>): void {
    return this.restartCuts.forgetTheirCuts(gone)
  }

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

  private keepItsLife(session: HostedSession, identity: string): void {
    const slot = this.slots.get(session.id)
    if (slot === undefined || slot.session !== session || onItsWayOut(slot)) return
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

  workInFlight(): Iterable<string> {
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
    keyChange: () => this.providerCredentials.keyChange(),
    rememberHomeLaunch: (provider, profileId, launch) =>
      this.rememberHomeLaunch(provider, profileId, launch),
    startedAfterARefusedCopy: (provider, profileId, launch, stillWanted, connection) =>
      this.startedAfterARefusedCopy(provider, profileId, launch, stillWanted, connection),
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
    held: {
      readonly ownerId: string | null
      readonly ownerIsAPerson: boolean
      readonly commandedBy: string | null
      readonly spawnedBy: string | null
      readonly provider?: Provider
      readonly connectionId?: string
      readonly profileId: string | null
      readonly anAgentAskedForIt: boolean
    },
    launchKey: string | null,
  ): SessionSlot {
    return this.launching.reserve(id, held, launchKey)
  }

  private cleanUpAFailedStart(slot: SessionSlot): Promise<void> {
    return this.launching.cleanUpAFailedStart(slot)
  }

  private readonly changeTracking = new ChangeTracking(() => this.deps, {
    aCardMayHaveEnded: (...args) => this.aCardMayHaveEnded(...args),
    aRowWasWritten: (...args) => this.aRowWasWritten(...args),
    aServiceMayTakeItsNext: (...args) => this.aServiceMayTakeItsNext(...args),
    cardReads: (...args) => this.cardReads(...args),
    filesWereKept: (...args) => this.filesWereKept(...args),
    itsNameMayHaveMoved: (...args) => this.itsNameMayHaveMoved(...args),
    ledgerAsKept: (...args) => this.ledgerAsKept(...args),
    moveTheListing: (...args) => this.moveTheListing(...args),
    moveThePersons: (...args) => this.moveThePersons(...args),
    oneLedgerReadPerAnswer: (...args) => this.oneLedgerReadPerAnswer(...args),
    oneOwedReadPerAnswer: (...args) => this.oneOwedReadPerAnswer(...args),
    oneStateLedgerReadPerAnswer: (...args) => this.oneStateLedgerReadPerAnswer(...args),
    oneStateWorkOutReadPerAnswer: (...args) => this.oneStateWorkOutReadPerAnswer(...args),
    oneWorkOutReadPerAnswer: (...args) => this.oneWorkOutReadPerAnswer(...args),
    providerBlockDisclosure: (...args) => this.providerBlockDisclosure(...args),
    publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
    readForWindow: (...args) => this.readForWindow(...args),
    reconcileWork: (...args) => this.reconcileWork(...args),
    refreshWorkerReadings: (...args) => this.refreshWorkerReadings(...args),
    sayWhatMoved: (...args) => this.sayWhatMoved(...args),
    stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
    stateOf: (...args) => this.stateOf(...args),
    statesThatMoved: (...args) => this.statesThatMoved(...args),
    theAnswersItOwesMoved: (...args) => this.theAnswersItOwesMoved(...args),
    theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
    theWorkItGaveMoved: (...args) => this.theWorkItGaveMoved(...args),
    whatWasKept: (...args) => this.whatWasKept(...args),
    contextAsLastRead: () => this.contextAsLastRead,
    conversationIdle: () => this.conversationIdle,
    filesToSay: () => this.filesToSay,
    flushAgain: () => this.flushAgain,
    setFlushAgain: (value) => {
      this.flushAgain = value
    },
    flushAsked: () => this.flushAsked,
    setFlushAsked: (value) => {
      this.flushAsked = value
    },
    flushInFlight: () => this.flushInFlight,
    setFlushInFlight: (value) => {
      this.flushInFlight = value
    },
    heldAsLastRead: () => this.heldAsLastRead,
    launches: () => this.launches,
    linkAnswers: () => this.linkAnswers,
    owedAsLastRead: () => this.owedAsLastRead,
    owesTheAnswersOf: () => this.owesTheAnswersOf,
    profileOf: () => this.profileOf,
    providerBlockSaid: () => this.providerBlockSaid,
    publicationEpoch: () => this.publicationEpoch,
    setPublicationEpoch: (value) => {
      this.publicationEpoch = value
    },
    publicationSeq: () => this.publicationSeq,
    setPublicationSeq: (value) => {
      this.publicationSeq = value
    },
    repairingStartup: () => this.repairingStartup,
    rosterAsLastAnnounced: () => this.rosterAsLastAnnounced,
    setRosterAsLastAnnounced: (value) => {
      this.rosterAsLastAnnounced = value
    },
    routedTo: () => this.routedTo,
    setRoutedTo: (value) => {
      this.routedTo = value
    },
    slots: () => this.slots,
    stateSaid: () => this.stateSaid,
    statesToAsk: () => this.statesToAsk,
    waitAsLastRead: () => this.waitAsLastRead,
    waitsOnTheAnswerOf: () => this.waitsOnTheAnswerOf,
    waitsOnTheWorkOf: () => this.waitsOnTheWorkOf,
    windowReads: () => this.windowReads,
    windowRoutingReads: () => this.windowRoutingReads,
    workOutAsLastRead: () => this.workOutAsLastRead,
  })

  private theWorldMoved(what: RuntimeChangeMessage['what']): void {
    this.changeTracking.theWorldMoved(what)
    if (what === 'conversations') this.scheduledWork.recipientMayHaveChanged()
  }

  private theStateWasAskedFor(conversation: string): void {
    return this.changeTracking.theStateWasAskedFor(conversation)
  }

  private stateMayHaveMoved(conversation: string): void {
    this.changeTracking.stateMayHaveMoved(conversation)
    this.scheduledWork.recipientMayHaveChanged(conversation)
  }

  private readonly scheduledWork = new ScheduledWork(() => this.deps.store, {
    now: () => this.now(),
    calendar: () => this.itsCalendar(),
    closed: () => this.launches.closed,
    resolve: (name) => {
      const id = resolveConversationAddress(name, this.deps.store)
      return this.deps.store.recordedOne(this.theOneInItsPlace(id)) === null ? null : id
    },
    currentConversation: (id) => this.theOneInItsPlace(id),
    name: (id) => this.whatToCallTheConversation(id),
    held: (id) => {
      if (this.keptStopped(id)) return 'archived'
      if (this.deps.store.recordedOne(id) === null) return 'unavailable'
      return this.everythingPaused.paused || this.reconciliationStoppedByPerson(id)
        ? 'stopped'
        : null
    },
    canWrite: (id) =>
      !this.startupRepairs.has(id) &&
      !workRunningElsewhere(this).has(id) &&
      this.slots.get(id)?.session !== null,
    changed: () => this.theWorldMoved('scheduled-work'),
    workChanged: () => this.theWorldMoved('work'),
    checkSchedule: () => this.workReconciler?.checkScheduledWork(),
    append: (...args) => this.ledgerWrites.appendInTheTransaction(...args),
    reminder: (...args) => this.wordsThisAppHolds(...args),
    brief: (...args) => this.givenWork.briefForTheNextStart(...args),
    give: (target, ...args) =>
      this.queuedDeliveries.recordTheGive(
        typeof target === 'string' ? (this.slots.get(target)?.session ?? target) : target,
        ...args,
      ),
    admit: (target, record) =>
      this.givenWork.admitScheduledDelivery(target, this.arrivals.get(target), record),
    wake: async (target, messages, onStartFailure) => {
      const session = this.slots.get(target)?.session
      if (session != null && this.runsNow(target)) {
        this.heldQueue.admitRecordedMessages(session, messages)
        return true
      }
      return this.wakeReconciliationRecipient(
        target,
        () => this.deps.store.messagesWaitingIn(target).some((row) => messages.has(row.messageId)),
        onStartFailure,
      )
    },
  })

  scheduleWork(input: ScheduleWorkInput, by: Caller): ScheduleWorkResult {
    const sender = sessionSpeakingAs(by)
    return sender === null
      ? { reason: 'Set the schedule from an agent conversation.' }
      : this.scheduledWork.create(sender, input)
  }

  readScheduledWork(): ReturnType<ScheduledWork['list']> {
    return this.scheduledWork.list()
  }

  cancelScheduledWork(id: string): boolean {
    return this.scheduledWork.cancel(id)
  }

  dismissScheduledReminder(occurrence: ScheduledOccurrence): boolean {
    return this.scheduledWork.dismiss(occurrence)
  }

  claimScheduledReminderToast(occurrence: ScheduledOccurrence): boolean {
    return this.scheduledWork.claimToast(occurrence)
  }

  private filesWereKept(piece: string, kept: readonly { readonly resource: string }[]): void {
    return this.changeTracking.filesWereKept(piece, kept)
  }

  private askTheFlush(): void {
    return this.changeTracking.askTheFlush()
  }

  private itsNameMayHaveMoved(conversation: string): void {
    return this.changeTracking.itsNameMayHaveMoved(conversation)
  }

  private heardACommit(change: Committed): void {
    return this.changeTracking.heardACommit(change)
  }

  private aRowWasWritten(conversation: string, event: CommittedRow): void {
    return this.changeTracking.aRowWasWritten(conversation, event)
  }

  private theAnswersItOwesMoved(conversation: string): void {
    return this.changeTracking.theAnswersItOwesMoved(conversation)
  }

  private itsGiversWaitMayHaveMoved(piece: string): void {
    return this.changeTracking.itsGiversWaitMayHaveMoved(piece)
  }

  private theWorkItGaveMoved(conversation: string): void {
    return this.changeTracking.theWorkItGaveMoved(conversation)
  }

  private sayWhatMoved(): Promise<void> {
    return this.changeTracking.sayWhatMoved()
  }

  private statesThatMoved(asked: readonly string[]): readonly AgentStateMoved[] {
    return this.changeTracking.statesThatMoved(asked)
  }

  private owedAsKept(read: OwedBy): OwedBy {
    return this.changeTracking.owedAsKept(read)
  }

  private whatWasKept(
    keptOn: readonly { readonly piece: string; readonly resources: readonly string[] }[],
  ): readonly KeptFile[] {
    return this.changeTracking.whatWasKept(keptOn)
  }

  private theScheduleLevelsAtTheLaunch(): ScheduleLevelsAtTheLaunch | null {
    return this.changeTracking.theScheduleLevelsAtTheLaunch()
  }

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
      keptStopped: (conversation) => this.keptStopped(conversation),
      itsProvider: (...args) => this.itsProvider(...args),
      keepTheProfileEntry: (...args) => this.keepTheProfileEntry(...args),
      launches: () => this.launches,
      modelCatalogues: () => this.modelCatalogues,
      now: (...args) => this.now(...args),
      originOf: (...args) => this.originOf(...args),
      profileExecution: () => this.profileExecution,
      profileExecutionConflicts: () => this.profileExecutionConflicts,
      profileOf: () => this.profileOf,
      publishOurs: (...args) => this.publishOurs(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      queuedAtAService: (...args) => this.queuedAtAService(...args),
      recordTheGive: (...args) => this.recordTheGive(...args),
      servicesHeldBack: () => this.servicesHeldBack,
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
      theServiceOf: (...args) => this.theServiceOf(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
    })
  }

  private readonly serviceStarts = new ServiceStarts(() => this.deps, {
    queuedAhead: (...args) => this.queuedAhead(...args),
    whenItsActivePieceStalled: (...args) => this.whenItsActivePieceStalled(...args),
    aCutToContinue: (...args) => this.aCutToContinue(...args),
    aServiceMayTakeItsNext: (...args) => this.aServiceMayTakeItsNext(...args),
    endTheServicesBriefUnsent: (...args) => this.endTheServicesBriefUnsent(...args),
    ensureRunning: (...args) => this.ensureRunning(...args),
    holdUntilItStarts: (...args) => this.holdUntilItStarts(...args),
    itStoppedUnder: (...args) => this.itStoppedUnder(...args),
    keepTheProfileEntry: (...args) => this.keepTheProfileEntry(...args),
    keptStopped: (...args) => this.keptStopped(...args),
    nameByItsWork: (...args) => this.nameByItsWork(...args),
    noteTheSending: (...args) => this.noteTheSending(...args),
    oneWaitReadPerAnswer: (...args) => this.oneWaitReadPerAnswer(...args),
    originOf: (...args) => this.originOf(...args),
    ownsTheExchangeShownWith: (...args) => this.ownsTheExchangeShownWith(...args),
    refuseBeforeAStart: (...args) => this.refuseBeforeAStart(...args),
    settleBeforeUse: (...args) => this.settleBeforeUse(...args),
    somethingIsOnItsWayTo: (...args) => this.somethingIsOnItsWayTo(...args),
    theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
    thePieceItIsOn: (...args) => this.thePieceItIsOn(...args),
    thePieceItIsOnFor: (...args) => this.thePieceItIsOnFor(...args),
    theQueueOf: (...args) => this.theQueueOf(...args),
    theReachOfHeldWords: (...args) => this.theReachOfHeldWords(...args),
    theServiceOf: (...args) => this.theServiceOf(...args),
    arrivals: () => this.arrivals,
    launches: () => this.launches,
    now: () => this.now,
    piecesTheCutsWereOn: () => this.piecesTheCutsWereOn,
    profileExecution: () => this.profileExecution,
    setProfileExecution: (value) => {
      this.profileExecution = value
    },
    profileExecutionConflicts: () => this.profileExecutionConflicts,
    profileOf: () => this.profileOf,
    scheduleAttemptBook: () => this.scheduleAttemptBook,
    scheduleEvidence: () => this.scheduleEvidence,
    servicesHeldBack: () => this.servicesHeldBack,
    servicesStarting: () => this.servicesStarting,
    slots: () => this.slots,
    startComingAfterTheRestart: () => this.startComingAfterTheRestart,
    startsInFlight: () => this.startsInFlight,
    startsReserved: () => this.startsReserved,
    startupRepairs: () => this.startupRepairs,
    stopsOnTheirWay: () => this.stopsOnTheirWay,
    wakeUps: () => this.wakeUps,
  })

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
    withStandingRoot = true,
    connectionId?: string,
    pair?: ModelAndEffort,
  ): string {
    return this.serviceConversations.recordTheServiceConversation(
      profile,
      provider,
      withStandingRoot,
      connectionId,
      pair,
    )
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

  private stillOnThePieceItWasCutOn(conversation: string): boolean {
    return this.serviceStarts.stillOnThePieceItWasCutOn(conversation)
  }

  private workThatNames(conversation: string, unread?: RowsUnread): WorkThatNamesIt | null {
    return this.serviceStarts.workThatNames(conversation, unread)
  }

  private startForWhatWaits(service: string): void {
    return this.serviceStarts.startForWhatWaits(service)
  }

  private keepMessageForTheNextStart(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    onRecipient?: (recipient: string) => void,
  ) {
    return this.serviceStarts.keepMessageForTheNextStart(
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

  private theReceiverOf(
    to: string,
    facts: Pick<TurnFacts, 'messageAct' | 'addressedAs'>,
  ): { readonly messageAct?: string; readonly addressedAs?: string; readonly toLabel?: string } {
    return this.serviceStarts.theReceiverOf(to, facts)
  }

  private keptUntilItStarts(
    to: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    left?: WordsForTheNextStart,
  ): Promise<Extract<QueueOutcome, { outcome: 'queued' }>> {
    return this.serviceStarts.keptUntilItStarts(to, text, facts, kind, left)
  }

  private itIsAService(conversation: string): boolean {
    return this.serviceStarts.itIsAService(conversation)
  }

  private theReachOfACallersWords(
    sessionId: string,
    queued: Pick<QueuedMessage, 'origin' | 'piece' | 'rebrief'>,
  ): 'reaches' | 'outlived' | 'unknown' | null {
    return this.serviceStarts.theReachOfACallersWords(sessionId, queued)
  }

  private aCallersWordsWaitForItsQueue(session: HostedSession): boolean {
    return this.serviceStarts.aCallersWordsWaitForItsQueue(session)
  }

  private theReachOfHeldWords(sessionId: string, queued: QueuedMessage) {
    return queued.messageAct === undefined ? this.theReachOfACallersWords(sessionId, queued) : null
  }

  private freeForItsNextPiece(session: HostedSession): boolean {
    return this.serviceStarts.freeForItsNextPiece(session)
  }

  private startTheServiceFor(conversation: string, messageId: string): void {
    return this.serviceStarts.startTheServiceFor(conversation, messageId)
  }

  private aServiceBrief(session: HostedSession, queued: QueuedMessage): boolean {
    return this.serviceStarts.aServiceBrief(session, queued)
  }

  private queuedAhead(piece: string, owner: string): number | null {
    return this.serviceStarts.queuedAhead(piece, owner)
  }

  private withItsPlaceInTheQueue(
    row: PieceRow,
    bounded?: {
      readonly pieces: readonly PieceRow[]
      readonly waits: (id: string) => WhatAConversationIsWaitingOn
    },
  ): PieceRow {
    return this.serviceStarts.withItsPlaceInTheQueue(row, bounded)
  }

  private theExchangeShownWith(piece: PieceRow): Exchange {
    return this.serviceStarts.theExchangeShownWith(piece)
  }

  private ownsTheExchangeShownWith(piece: PieceRow): boolean {
    if (this.theServiceOf(piece.owner) === null) return true
    const active = this.theQueueOf(piece.owner)?.blocking
    return active?.length === 1 && active[0]?.piece === piece.piece
  }

  private whenItsActivePieceStalled(service: string): number | null {
    return this.serviceStarts.whenItsActivePieceStalled(service)
  }

  /** Whether `piece` waits, queued, at a service: its brief has never been handed over. */
  private queuedAtAService(piece: PieceRow): boolean {
    return piece.state === 'waiting' && this.theServiceOf(piece.owner) !== null
  }

  private theServiceConversationIs(
    identity: string,
    conversation: string,
    now: 'going' | 'gone' | 'kept',
  ): void {
    return this.serviceStarts.theServiceConversationIs(identity, conversation, now)
  }

  private normalPoolsInTree(
    tree: readonly string[],
  ): readonly { identity: string; giver: string }[] {
    return this.serviceStarts.normalPoolsInTree(tree)
  }

  private markNormalPoolsRemoving(pools: readonly { identity: string; giver: string }[]): void {
    return this.serviceStarts.markNormalPoolsRemoving(pools)
  }

  private retireTheEntryOf(identity: string): ProfileExecution | null {
    return this.serviceStarts.retireTheEntryOf(identity)
  }

  private settleTheRetiredEntryOf(identity: string, was: ProfileExecution): void {
    return this.serviceStarts.settleTheRetiredEntryOf(identity, was)
  }

  private takeTheKeptAttempts(): void {
    return this.serviceStarts.takeTheKeptAttempts()
  }

  private keepItsAttempts(conversation: string, saved: Promise<void>): Promise<void> {
    return this.serviceStarts.keepItsAttempts(conversation, saved)
  }

  private reserveItsStart(
    conversation: string,
    planned: PlannedWake,
    now: number,
    reserved?: ScheduleStartReservation,
  ): Promise<ScheduleStartReservation | null> {
    return this.serviceStarts.reserveItsStart(conversation, planned, now, reserved)
  }

  private letGoOfItsReservation(
    conversation: string,
    reserved = this.startsReserved.get(conversation),
  ): Promise<void> {
    return this.serviceStarts.letGoOfItsReservation(conversation, reserved)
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

  private forgetTheirAttempts(conversations: readonly string[]): Promise<void> {
    return this.serviceStarts.forgetTheirAttempts(conversations)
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

  private itsEvidence(conversation: string): ScheduleEvidence {
    return this.serviceStarts.itsEvidence(conversation)
  }

  private readonly wakeUpArming = new WakeUpArming(() => this.deps, {
    aWindowSeesIt: (...args) => this.aWindowSeesIt(...args),
    emit: (...args) => this.emit(...args),
    forgetItsWakeUp: (...args) => this.forgetItsWakeUp(...args),
    holdUntilItStarts: (...args) => this.holdUntilItStarts(...args),
    itsCalendar: (...args) => this.itsCalendar(...args),
    itsEvidence: (...args) => this.itsEvidence(...args),
    itsTimeCame: (...args) => this.itsTimeCame(...args),
    keepItsAttempts: (...args) => this.keepItsAttempts(...args),
    keepScheduleReservation: (...args) => this.keepScheduleReservation(...args),
    keptStopped: (...args) => this.keptStopped(...args),
    letGoOfItsMissedJobs: (...args) => this.letGoOfItsMissedJobs(...args),
    letGoOfItsReservation: (...args) => this.letGoOfItsReservation(...args),
    planItsWake: (...args) => this.planItsWake(...args),
    reserveItsStart: (...args) => this.reserveItsStart(...args),
    sayWhatIsScheduled: (...args) => this.sayWhatIsScheduled(...args),
    sayWhatItIsNotStartedFor: (...args) => this.sayWhatItIsNotStartedFor(...args),
    startable: (...args) => this.startable(...args),
    stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
    warnOfWakeRejudgmentFailure: (...args) => this.warnOfWakeRejudgmentFailure(...args),
    launches: () => this.launches,
    now: () => this.now,
    scheduleAttemptBook: () => this.scheduleAttemptBook,
    scheduleEvidence: () => this.scheduleEvidence,
    schedulePlanning: () => this.schedulePlanning,
    scheduleStartAdmissionClosed: () => this.scheduleStartAdmissionClosed,
    slots: () => this.slots,
    startsReserved: () => this.startsReserved,
    wakeUps: () => this.wakeUps,
    wordsHeld: () => this.wordsHeld,
  })

  private aScheduleRowWasKept(
    conversation: string,
    ordinal: number,
    event: { readonly type: string },
    at: number,
  ): void {
    return this.wakeUpArming.aScheduleRowWasKept(conversation, ordinal, event, at)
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
    return this.wakeUpArming.theLevelItPlans(conversation, plan, now, itsRuns, notStarted)
  }

  private settleWhatItSaw(conversation: string, plan: ReceiptSchedulePlan, now: number): boolean {
    return this.schedulePlanning.settleWhatItSaw(conversation, plan, now)
  }

  private planItsWake(
    conversation: string,
    now: number,
    lastKnown: ScheduleLevel | undefined = this.wakeUps.get(conversation)?.level,
  ): PlannedWake | null {
    return this.wakeUpArming.planItsWake(conversation, now, lastKnown)
  }

  private whatItsJobsAreOwed(
    conversation: string,
    plan: ReceiptSchedulePlan,
    now: number,
  ): OwedToItsJobs {
    return this.wakeUpArming.whatItsJobsAreOwed(conversation, plan, now)
  }

  private armTheWakeUpsTheLedgerHolds(
    elsewhere: ReadonlySet<string>,
    levels: ScheduleLevelsAtTheLaunch | null,
  ): void {
    return this.wakeUpArming.armTheWakeUpsTheLedgerHolds(elsewhere, levels)
  }

  placeTheWakeUpsAgain(): void {
    return this.wakeUpArming.placeTheWakeUpsAgain()
  }

  private armItsWakeUpAtItsStop(session: HostedSession): void {
    return this.wakeUpArming.armItsWakeUpAtItsStop(session)
  }

  private armItsWakeUp(
    conversation: string,
    lastLifeEnded: Promise<unknown>,
    /**
     * Why words an earlier arm held about its jobs end as these take their place; the launch's and
     * the archive's say so in their own words.
     */
    earlierWordsEndBecause: string = NEWER_WORDS_ABOUT_ITS_JOBS_NOW,
    lastKnown: ScheduleLevel | undefined = this.wakeUps.get(conversation)?.level,
    itsLedgerSays: Readonly<Record<string, NotStartedBecause>> | undefined = undefined,
  ): void {
    return this.wakeUpArming.armItsWakeUp(
      conversation,
      lastLifeEnded,
      earlierWordsEndBecause,
      lastKnown,
      itsLedgerSays,
    )
  }

  private judgeItsWakeUpAgain(conversation: string): boolean | Promise<boolean> {
    return this.wakeUpArming.judgeItsWakeUpAgain(conversation)
  }

  private warnOfWakeRejudgmentFailure(conversation: string, error: unknown): void {
    console.warn(
      `runtime host could not judge ${conversation}'s wake-up again: ${errorMessage(error)}`,
    )
  }

  private itsStartWasMade(conversation: string, wakeUp: WakeUp | undefined): void {
    return this.wakeUpArming.itsStartWasMade(conversation, wakeUp)
  }

  private theWordsAboutItsJobsWereSent(conversation: string): Promise<void> {
    return this.wakeUpArming.theWordsAboutItsJobsWereSent(conversation)
  }

  private setItsWakeUpTimer(conversation: string, wakeUp: WakeUp, wait: number): void {
    return this.wakeUpArming.setItsWakeUpTimer(conversation, wakeUp, wait)
  }

  /**
   * Whether the newest read of the saved key a conversation runs on, in this process, could not
   * read it ({@link ApiKeys.status}, which opens no key). A connection with no key answers no.
   */
  private itsSavedKeyCannotBeRead(conversation: string, provider: Provider): boolean {
    const id = this.deps.store.connectionOf(conversation)
    if (id === null) return false
    try {
      return this.deps.door.keys.saved(provider, id).readState === 'unreadable'
    } catch {
      return false
    }
  }

  private waitForItsKey(
    conversation: string,
    wakeUp: WakeUp,
    provider: Provider,
    error: unknown,
  ): void {
    if (wakeUp.timer !== null) clearTimeout(wakeUp.timer)
    wakeUp.timer = null
    wakeUp.waitingForItsKey = this.deps.store.connectionOf(conversation)
    console.warn(
      `runtime host: ${conversation}'s start for its scheduled jobs waits until its saved ` +
        `${provider} key is saved again or removed` +
        (error === null ? '' : `: ${errorMessage(error)}`),
    )
  }

  private letTheWakeUpsWaitingForItsKeyGo(connectionId: string): void {
    for (const [conversation, wakeUp] of this.wakeUps) {
      if (wakeUp.waitingForItsKey !== connectionId) continue
      wakeUp.waitingForItsKey = null
      wakeUp.failed = 0
      wakeUp.startAt = this.now()
      this.setItsWakeUpTimer(conversation, wakeUp, 0)
    }
  }

  private forgetItsWakeUp(conversation: string): void {
    const wakeUp = this.wakeUps.get(conversation)
    if (wakeUp === undefined) return
    if (wakeUp.timer !== null) clearTimeout(wakeUp.timer)
    this.wakeUps.delete(conversation)
    if (this.wakeUpsDue.get(conversation) === wakeUp) this.wakeUpsDue.delete(conversation)
  }

  private readonly wakeUpRuns = new WakeUpRuns(() => this.deps, {
    appendIntoItsLedger: (...args) => this.appendIntoItsLedger(...args),
    armItsWakeUp: (...args) => this.armItsWakeUp(...args),
    ensureRunning: (...args) => this.ensureRunning(...args),
    forgetItsWakeUp: (...args) => this.forgetItsWakeUp(...args),
    holdUntilItStarts: (...args) => this.holdUntilItStarts(...args),
    itsSavedKeyCannotBeRead: (...args) => this.itsSavedKeyCannotBeRead(...args),
    keepScheduleReservation: (...args) => this.keepScheduleReservation(...args),
    keptStopped: (...args) => this.keptStopped(...args),
    letGoOfItsReservation: (...args) => this.letGoOfItsReservation(...args),
    limitAccountOf: (...args) => this.limitAccountOf(...args),
    nameByItsWork: (...args) => this.nameByItsWork(...args),
    planItsWake: (...args) => this.planItsWake(...args),
    reserveItsStart: (...args) => this.reserveItsStart(...args),
    setItsWakeUpTimer: (...args) => this.setItsWakeUpTimer(...args),
    stallWhatItsJobWouldHaveDriven: (...args) => this.stallWhatItsJobWouldHaveDriven(...args),
    startable: (...args) => this.startable(...args),
    stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
    theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
    theResetItWaitsFor: (...args) => this.theResetItWaitsFor(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    waitForItsKey: (...args) => this.waitForItsKey(...args),
    wakeReconciliationRecipient: (...args) => this.wakeReconciliationRecipient(...args),
    writeWhileNothingRunsIt: (...args) => this.writeWhileNothingRunsIt(...args),
    aWakeUpHoldsATurn: () => this.aWakeUpHoldsATurn,
    setAWakeUpHoldsATurn: (value) => {
      this.aWakeUpHoldsATurn = value
    },
    afterALimitResetsMs: () => this.afterALimitResetsMs,
    closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
    heldAtAStop: () => this.heldAtAStop,
    lastPacedStart: () => this.lastPacedStart,
    setLastPacedStart: (value) => {
      this.lastPacedStart = value
    },
    launches: () => this.launches,
    now: () => this.now,
    restartWakes: () => this.restartWakes,
    setRestartWakes: (value) => {
      this.restartWakes = value
    },
    scheduleStartAdmissionClosed: () => this.scheduleStartAdmissionClosed,
    slots: () => this.slots,
    startGapMs: () => this.startGapMs,
    startsInFlight: () => this.startsInFlight,
    startsReserved: () => this.startsReserved,
    wakeUps: () => this.wakeUps,
    wakeUpsDue: () => this.wakeUpsDue,
    wakingForItsJobs: () => this.wakingForItsJobs,
    wordsHeld: () => this.wordsHeld,
  })

  private itsTimeCame(conversation: string, wakeUp: WakeUp): void {
    return this.wakeUpRuns.itsTimeCame(conversation, wakeUp)
  }

  private letGoOfItsMissedJobs(
    conversation: string,
    why: string,
    notice: AppNotice = 'a-scheduled-job-that-will-not-run',
  ): boolean {
    return this.wakeUpRuns.letGoOfItsMissedJobs(conversation, why, notice)
  }

  private tellGiverOfItsUnstartedBrief(
    holder: string,
    brief: Pick<WaitingMessage, 'kind' | 'piece' | 'rebrief'>,
    briefId: string,
    failure:
      'missing-session' | 'handoff-unconfirmed' | 'start-unconfirmed' | 'restart-unconfirmed',
  ): void {
    return this.wakeUpRuns.tellGiverOfItsUnstartedBrief(holder, brief, briefId, failure)
  }

  private givenBriefNoticeStillGoes(pieceId: string, noticeId: string): boolean {
    return this.wakeUpRuns.givenBriefNoticeStillGoes(pieceId, noticeId)
  }

  private recordItsMissingSessionWake(conversation: string): void {
    return this.wakeUpRuns.recordItsMissingSessionWake(conversation)
  }

  private letGoOfJobsItNeverRestored(session: HostedSession, until: number): void {
    return this.wakeUpRuns.letGoOfJobsItNeverRestored(session, until)
  }

  private announceTheWorkItHolds(sessionId: string): void {
    return this.wakeUpRuns.announceTheWorkItHolds(sessionId)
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
    connection: ProviderConnection,
  ): Promise<SessionHandle> {
    return this.launching.awaitLaunch(slot, opening, launch, connection)
  }

  cancelLaunch(launchKey: string, ownerId: string): Promise<boolean> {
    return this.launching.cancelLaunch(launchKey, ownerId)
  }

  async createSession(
    input: CreateSessionInput,
    /**
     * A null sink reserves no window owner and sends through NO_SURFACE. Events still
     * reach the ledger, and claimSession can attach a window later.
     */
    sink: RuntimeEventSink | null,
    commandedBy: CallerIdentity | null = null,
    spawn: AdmittedSpawn | null = null,
    firstGive?: ThePieceWrittenDown,
  ): Promise<CreatedSession> {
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
      const selected = input.connectionId
      const cwd = this.deps.door.workingFolder(spawn.profileId, input.cwd, selected)
      const connection = this.deps.door.chosen(input.provider, selected)
      const conversation: NewSessionRecord = {
        id,
        provider: input.provider,
        profileId: spawn.profileId,
        cwd,
        approvalMode: spawn.approvalMode,
        ...(spawn.parentSessionId === null ? {} : { parentSessionId: spawn.parentSessionId }),
        connectionId: connection.id,
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(input.reasoningEffort === undefined ? {} : { reasoningEffort: input.reasoningEffort }),
      }
      const queued = this.briefForTheNextStart(firstGive, {
        ownerId: agentCallerId(spawn.giverSessionId),
      })
      this.recordTheGive(id, firstGive, queued.messageId, null, { conversation, queued })
      input = { ...input, cwd }
    }
    const slot = this.refusalsTranslated(() =>
      this.reserve(
        id,
        {
          ownerId: sink?.ownerId ?? null,
          ownerIsAPerson: sink?.aPersonIsBehindIt ?? false,
          commandedBy: commander?.ownerId ?? null,
          spawnedBy: spawn?.parentSessionId ?? null,
          anAgentAskedForIt: spawn !== null,
          profileId: input.profileId ?? DEFAULT_PROFILE_ID,
          provider: input.provider,
          ...(recordingGive
            ? {}
            : {
                connectionId: input.connectionId,
              }),
        },
        input.launchKey ?? null,
      ),
    )
    if (spawn !== null) {
      await this.saveItsProvider(input.profileId ?? DEFAULT_PROFILE_ID, input.provider)
    }
    try {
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

  private aFolderThatIsGoneAsARefusal(
    error: unknown,
    cwd: string,
    id: string,
    folderIsGone: LaunchedAgent['folderIsGone'],
  ): unknown {
    return aFolderThatIsGoneAsARefusal(error, cwd, id, folderIsGone)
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
    const identity = this.deps.store.agentIdentityOf(profile)
    if (identity === null) return { is: 'no-agent-by-that-name' }
    const agent = this.profileReport(identity)
    const itself = me === null ? [] : this.theIdsItStandsFor(me)
    const unread = rowsUnreadOnce()
    const inReach = this.deps.store.conversationsOf(agent.profile)
    const shown = inReach.slice(0, CONVERSATIONS_ON_A_RECORD)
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
        piecesUnread: held.newest - held.rows.length,
        piecesNotListed: held.total - held.newest,
        files: made.made,
        filesNotListed: made.more,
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

  madeByItsProfile(sessionId: string): MadeByItsProfile {
    const profile = this.profileOf(sessionId)
    if (profile === null) return { is: 'no-profile' }
    return this.madeFilesOf(profile, MADE_FILES_LISTED)
  }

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

  private readonly pieceEndings = new PieceEndings(() => this.deps, {
    aPersonMayCloseIt: (...args) => this.aPersonMayCloseIt(...args),
    aServiceMayTakeItsNext: (...args) => this.aServiceMayTakeItsNext(...args),
    aStoppedConversation: (...args) => this.aStoppedConversation(...args),
    addressOf: (...args) => this.addressOf(...args),
    commandedNow: (...args) => this.commandedNow(...args),
    deliverWhenItRuns: (...args) => this.deliverWhenItRuns(...args),
    endThePiece: (...args) => this.endThePiece(...args),
    heldBy: (...args) => this.heldBy(...args),
    heldTaskLines: (...args) => this.heldTaskLines(...args),
    holdUntilItStarts: (...args) => this.holdUntilItStarts(...args),
    itIsAService: (...args) => this.itIsAService(...args),
    itsGiversWaitMayHaveMoved: (...args) => this.itsGiversWaitMayHaveMoved(...args),
    itsHolderStoppedWith: (...args) => this.itsHolderStoppedWith(...args),
    nameByItsWork: (...args) => this.nameByItsWork(...args),
    oneWaitReadPerAnswer: (...args) => this.oneWaitReadPerAnswer(...args),
    pieceNamed: (...args) => this.pieceNamed(...args),
    publishOurs: (...args) => this.publishOurs(...args),
    publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
    queueMessage: (...args) => this.queueMessage(...args),
    queuedAtAService: (...args) => this.queuedAtAService(...args),
    rebuiltFromItsRow: (...args) => this.rebuiltFromItsRow(...args),
    settlePieceBeforeUse: (...args) => this.settlePieceBeforeUse(...args),
    somethingIsOnItsWayTo: (...args) => this.somethingIsOnItsWayTo(...args),
    stopTheTurnItWaitsBehind: (...args) => this.stopTheTurnItWaitsBehind(...args),
    takeBackTheHeldMessages: (...args) => this.takeBackTheHeldMessages(...args),
    takeBackWhatALaterFactMadeFalse: (...args) => this.takeBackWhatALaterFactMadeFalse(...args),
    takeQueued: (...args) => this.takeQueued(...args),
    takesADeliveryNow: (...args) => this.takesADeliveryNow(...args),
    theIdsItStandsFor: (...args) => this.theIdsItStandsFor(...args),
    theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
    thePieceItIsOn: (...args) => this.thePieceItIsOn(...args),
    thePieceItIsOnFor: (...args) => this.thePieceItIsOnFor(...args),
    theServiceOf: (...args) => this.theServiceOf(...args),
    theWorkOnItsWayTo: (...args) => this.theWorkOnItsWayTo(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    writeIntoItsLedger: (...args) => this.writeIntoItsLedger(...args),
    writeRecord: (...args) => this.writeRecord(...args),
    writeThePiecesEnding: (...args) => this.writeThePiecesEnding(...args),
    acceptedWithoutReceipt: () => this.acceptedWithoutReceipt,
    deliveryWaitMs: () => this.deliveryWaitMs,
    heldAtAStop: () => this.heldAtAStop,
    interruptWaitMs: () => this.interruptWaitMs,
    now: () => this.now,
    slots: () => this.slots,
    startupRepairs: () => this.startupRepairs,
    stopsOnTheirWay: () => this.stopsOnTheirWay,
    workReads: () => this.workReads,
  })

  takeBackPiece(
    input: { readonly piece: string; readonly reason?: string },
    by: Caller,
  ): Promise<TakeBackOutcome> {
    return this.pieceEndings.takeBackPiece(input, by)
  }

  private aTakeBackReady(
    spelled: string,
    by: Caller,
  ): TakeBackReady | { readonly ok: false; readonly outcome: TakeBackRefused } {
    return this.pieceEndings.aTakeBackReady(spelled, by)
  }

  private writeTheTakeBack(ready: TakeBackReady): () => void {
    return this.pieceEndings.writeTheTakeBack(ready)
  }

  private afterTheTakeBackIsDown(
    ready: TakeBackReady,
    show: () => void,
    itsGiverStays: boolean,
  ): boolean {
    return this.pieceEndings.afterTheTakeBackIsDown(ready, show, itsGiverStays)
  }

  private tellOfTheTakeBack(
    ready: TakeBackReady,
    tookBackTheMessage: boolean,
    reason: string | undefined,
    itsGiverStays: boolean,
  ): Promise<TakeBackOutcome> {
    return this.pieceEndings.tellOfTheTakeBack(ready, tookBackTheMessage, reason, itsGiverStays)
  }

  takeBackForAPerson(spelled: string, by: Caller): Promise<WorkTakenBackByAPerson> {
    return this.pieceEndings.takeBackForAPerson(spelled, by)
  }

  closeForAPerson(spelled: string, by: Caller): Promise<WorkClosedByAPerson> {
    return this.pieceEndings.closeForAPerson(spelled, by)
  }

  private aPersonMayCloseIt(spelled: string): boolean {
    const row = this.pieceNamed(spelled)
    return row !== null && row.parent !== null
  }

  aPersonMayTakeItBack(spelled: string, by?: Caller): boolean {
    return this.pieceEndings.aPersonMayTakeItBack(spelled, by)
  }

  private itsHolderStoppedWith(row: Pick<PieceRow, 'owner' | 'piece'>): boolean {
    const held = this.deps.store.piecesOwnedBy(row.owner).find((one) => one.piece === row.piece)
    if (held === undefined) return false
    return this.theWorkThatStopped([held], this.oneWaitReadPerAnswer()).length > 0
  }

  private thePieceAServiceIsOn(owner: string): string | null {
    return this.pieceEndings.thePieceAServiceIsOn(owner)
  }

  /** `undefined` for an ordinary agent; `null` when a service has no readable active piece. */
  servicePieceForStatus(owner: string): string | null | undefined {
    if (this.theServiceOf(owner) === null) return undefined
    return this.thePieceAServiceIsOn(owner)
  }

  private markedForAPerson(edges: LedgerWalk<WorkEdge>): LedgerWalk<WorkEdge> {
    return this.pieceEndings.markedForAPerson(edges)
  }

  private tellItsGiverThePieceEnded(
    piece: PieceRow,
    act: 'took back' | 'closed',
    endedBy: string | null,
    actor: ActedBy,
    reason?: string,
  ): Promise<void> {
    return this.pieceEndings.tellItsGiverThePieceEnded(piece, act, endedBy, actor, reason)
  }

  private theTurnOnThePieceItIsOn(
    piece: PieceRow,
    session: HostedSession | null,
  ): TheTurnOnAPiece | null {
    return this.pieceEndings.theTurnOnThePieceItIsOn(piece, session)
  }

  private aTurnIsHandedOver(
    session: HostedSession,
    whose: WhoseTurnItIs,
    askedForTheStop: boolean,
    /** Whether its provider runs no turn as the words go, asked before the call that hands them over. */
    nothingRuns: boolean = session.handle.status() === 'idle',
  ): WhoseTurnItIs {
    return this.pieceEndings.aTurnIsHandedOver(session, whose, askedForTheStop, nothingRuns)
  }

  private itsNoticeAsksItsTurnToStop(
    piece: PieceRow,
    notice: AppNotice,
    by: Caller,
    itsTurn: TheTurnOnAPiece,
  ): boolean {
    return this.pieceEndings.itsNoticeAsksItsTurnToStop(piece, notice, by, itsTurn)
  }

  private itsNextPieceWaitsForTheStop(session: HostedSession, stop: Promise<void>): void {
    return this.pieceEndings.itsNextPieceWaitsForTheStop(session, stop)
  }

  private howThePieceEnded(
    piece: PieceRow,
    caller: string | null,
    yoursToRetitle: boolean,
  ): EndedPieceDetail {
    return this.pieceEndings.howThePieceEnded(piece, caller, yoursToRetitle)
  }

  private tellItsOwnerItWasClosed(
    piece: PieceRow,
    endedBy: string | null,
    actor?: ActedBy,
    reason?: string,
  ): Promise<Told> {
    return this.pieceEndings.tellItsOwnerItWasClosed(piece, endedBy, actor, reason)
  }

  private tellItsOwnerOfItsInputs(
    piece: Pick<PieceRow, 'piece' | 'label' | 'owner'> & { readonly title: string | null },
    giver: string,
    inputs: readonly { readonly resource: string; readonly name: string }[],
  ): Promise<Told> {
    return this.pieceEndings.tellItsOwnerOfItsInputs(piece, giver, inputs)
  }

  private tellItsOwnerItsNewBrief(
    piece: PieceAConversationGave,
    brief: string,
    by: Caller,
    withItsGive: boolean,
  ): Promise<Told<NewBriefDelivery>> {
    return this.pieceEndings.tellItsOwnerItsNewBrief(piece, brief, by, withItsGive)
  }

  private holdANoticeForItsNextInput(
    conversation: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<Told> {
    return this.pieceEndings.holdANoticeForItsNextInput(conversation, text, facts)
  }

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
    return this.pieceEndings.whereItsHolderStands(piece, by, aPersonMayEndIt)
  }

  private whereTheQueuedPieceStands(piece: PieceRow):
    | { readonly ok: true; readonly held: TheHeldMessagesCarrying }
    | {
        readonly ok: false
        readonly because: Extract<
          ToolRefusal,
          'that-conversation-has-not-started' | 'that-work-is-being-sent'
        >
      } {
    return this.pieceEndings.whereTheQueuedPieceStands(piece)
  }

  private theHeldMessagesCarrying(
    piece: PieceRow,
    slot: SessionSlot | undefined,
  ): TheHeldMessagesCarrying {
    return this.pieceEndings.theHeldMessagesCarrying(piece, slot)
  }

  private itsGiveStillWaits(piece: PieceRow): boolean {
    return this.pieceEndings.itsGiveStillWaits(piece)
  }

  private takeBackTheHeldMessages(piece: PieceRow, held: TheHeldMessagesCarrying): boolean {
    return this.pieceEndings.takeBackTheHeldMessages(piece, held)
  }

  private whatWaitsForItsStart(sessionId: string, messageId: string): QueuedMessage | undefined {
    return this.pieceEndings.whatWaitsForItsStart(sessionId, messageId)
  }

  private whatItsLedgerHoldsForItsStart(sessionId: string): QueuedMessage[] {
    return this.pieceEndings.whatItsLedgerHoldsForItsStart(sessionId)
  }

  private takeQueuedBack(
    session: HostedSession,
    queued: QueuedMessage,
    why: HowItWasTakenBack = { reason: 'cancelled' },
  ): void {
    return this.pieceEndings.takeQueuedBack(session, queued, why)
  }

  /** Whether this conversation has a profile whose memory it may save to. */
  maySaveMemory(sessionId: string): boolean {
    return this.profileOf(sessionId) !== null
  }

  private showWhatIsDown(entry: RuntimeEventMessage, show: () => void): void {
    return this.pieceEndings.showWhatIsDown(entry, show)
  }

  private writeTheRecord<T>(sessionId: string, table: string, write: () => Promise<T>): Promise<T> {
    return this.pieceEndings.writeTheRecord(sessionId, table, write)
  }

  async replyToParent(
    input: {
      /** The piece, as the caller named it — a label or an id. */
      piece: string
      outcome: TaskOutcome
      summary: string
      savedMethod?: string
      /** Files handed in with the reply, as the caller spelled them — relative to its own folder. */
      resourcePaths: readonly string[]
      resultDocument?: string
      needsUserAction: boolean
    },
    by: Caller,
  ): Promise<ReplyOutcome> {
    const speaking = sessionSpeakingAs(by)
    if (speaking === null) {
      return { ok: false, refusal: refuseReply('no-piece-by-that-name', { piece: input.piece }) }
    }
    if (this.startupRepairs.size > 0) await this.settlePieceBeforeUse(input.piece)
    const row = this.pieceNamed(input.piece)
    const itsOwn = row !== null && row.owner === speaking
    const piece = itsOwn
      ? this.deps.store.piecesOwnedBy(speaking).find((one) => one.piece === row.piece)
      : undefined
    const refusal = admitReply(input.piece, piece, itsOwn && row.parent === null, (conversation) =>
      this.whatToCallTheConversation(conversation),
    )
    if (refusal !== null) return { ok: false, refusal }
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

    const session = this.requireToCommand(speaking, THE_APP_ITSELF)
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
    const onItsWay = givenByAConversation(piece)
      ? this.aReplyOnItsWay(piece.giver, piece.piece)
      : null
    try {
      await this.writeTheRecord(session.id, 'events,work_resource', async () => {
        await this.workReplies.recordWorkReply({
          at,
          resources: toKeep,
          rows: [{ ...entry, ordinal }],
          // As it commits: the reply is shown.
          onAppended: () => {
            this.rememberLedgerOrdinal(session, ordinal)
            this.showWhatIsDown(entry, () => this.emitOurs(session, entry))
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
    this.theWorldMoved('work')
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
    const { to, delivered, why } = delivery
    if (REPLY_LANDED[delivered]) this.takeBackWhatALaterFactMadeFalse(piece, 'answered')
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

  private readonly questionDelivery: QuestionDelivery = new QuestionDelivery(() => this.deps, {
    afterWhatArrivedFirst: (...args) => this.afterWhatArrivedFirst(...args),
    ensureRunning: (...args) => this.ensureRunning(...args),
    howItsQuestionEnded: (...args) => this.howItsQuestionEnded(...args),
    keptStopped: (...args) => this.keptStopped(...args),
    keptUntilItStarts: (...args) => this.keptUntilItStarts(...args),
    limitAccountOf: (...args) => this.limitAccountOf(...args),
    oneLedgerReadPerAnswer: (...args) => this.oneLedgerReadPerAnswer(...args),
    oneOwedReadPerAnswer: (...args) => this.oneOwedReadPerAnswer(...args),
    onePieceAsItStandsNow: (...args) => this.onePieceAsItStandsNow(...args),
    publishOurs: (...args) => this.publishOurs(...args),
    queueMessage: (...args) => this.queueMessage(...args),
    recordOurs: (...args) => this.recordOurs(...args),
    sendFailedAfterRecording: (...args) => this.sendFailedAfterRecording(...args),
    stateOfARecordedMessage: (...args) => this.stateOfARecordedMessage(...args),
    takesADeliveryNow: (...args) => this.takesADeliveryNow(...args),
    theIdsItStandsFor: (...args) => this.theIdsItStandsFor(...args),
    theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
    theResetItWaitsFor: (...args) => this.theResetItWaitsFor(...args),
    theServiceOf: (...args) => this.theServiceOf(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    answersOnTheirWay: () => this.answersOnTheirWay,
    keptFiles: () => this.keptFiles,
    ledgerWrites: () => this.ledgerWrites,
    now: () => this.now,
    replyDelivery: () => this.replyDelivery,
    slots: () => this.slots,
  })

  private recordMadeFiles(
    piece: string,
    files: readonly (OfferedFile & { readonly title: string })[],
    addedBy: string,
    at: number,
  ): Promise<readonly ResourceRow[]> {
    return this.questionDelivery.recordMadeFiles(piece, files, addedBy, at)
  }

  private keptFor<T extends ReplyRefusal = never>(
    conversation: string,
    spelled: readonly string[],
    admitFiles?: (files: readonly OfferedFile[]) => T | null,
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal | T } {
    return this.questionDelivery.keptFor(conversation, spelled, admitFiles)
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
    return this.questionDelivery.keepFilesForSend(conversation, spelled)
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
    replier: HostedSession,
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    return this.questionDelivery.deliverReply(piece, input, resources, replier, aNewBriefWaited)
  }

  private keptForItsNextStart(
    giver: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<{ readonly where: WhereHeldWordsWait; readonly queueId?: string }> {
    return this.questionDelivery.keptForItsNextStart(giver, text, facts)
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

  private writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void {
    return this.questionDelivery.writeIntoItsLedger(sessionId, row, landed)
  }

  private holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind = 'notice',
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    id?: string,
    /** Sender and attachment facts when an outbound message is held before starting. */
    left?: WordsForTheNextStart,
  ): void {
    return this.questionDelivery.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left)
  }

  private wordsThisAppHolds(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    id?: string,
    left?: WordsForTheNextStart,
  ): { readonly held: QueuedMessage; readonly row: QueuedMessageEvent } {
    return this.questionDelivery.wordsThisAppHolds(sessionId, text, facts, kind, id, left)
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

  private routeRequest(
    session: HostedSession,
    event: RuntimeEvent,
    wire: RuntimeEvent,
  ): RuntimeEventMessage | null {
    return this.questionDelivery.routeRequest(session, event, wire)
  }

  private outboundQuestionWords(
    asker: string,
    receiver: string,
    request: Parameters<typeof questionText>[1] & { readonly piece?: string | null },
  ): string {
    return this.questionDelivery.outboundQuestionWords(asker, receiver, request)
  }

  private deliverQuestion(
    asked: string,
    parent: string,
    verdict: {
      id: string
      originalOpening: AskLedgerReference
      prompt: string
      questions: readonly UserInputQuestion[]
      files?: SendReceipt['attachments']
      label?: string | null
      piece?: string | null
    },
  ): Promise<{ readonly to: string; readonly state: SendRecipientState }> {
    return this.questionDelivery.deliverQuestion(asked, parent, verdict)
  }

  private isAnUnforwardedAppQuestion(
    asker: string,
    id: string,
    answererIds: readonly string[],
    ledgerOf: (conversation: string) => ItsLedger = this.oneLedgerReadPerAnswer(),
  ): boolean {
    return this.questionDelivery.isAnUnforwardedAppQuestion(asker, id, answererIds, ledgerOf)
  }

  private questionHasStalled(
    asker: string,
    id: string,
    answererIds: readonly string[],
    ledgerOf: (conversation: string) => ItsLedger = this.oneLedgerReadPerAnswer(),
  ): boolean {
    return this.questionDelivery.questionHasStalled(asker, id, answererIds, ledgerOf)
  }

  private stalledQuestionRecipient(request: RoutedRequest) {
    return this.questionDelivery.stalledQuestionRecipient(request)
  }

  private wakeForOwedQuestions(
    session: HostedSession,
    terminal: NonNullable<HostedSession['questionWakeDue']>,
  ): void {
    return this.questionDelivery.wakeForOwedQuestions(session, terminal)
  }

  private tellAskersTheirAnswererWasArchived(answerers: readonly string[]): void {
    return this.questionDelivery.tellAskersTheirAnswererWasArchived(answerers)
  }

  private questionConversation(conversation: string) {
    return this.questionDelivery.questionConversation(conversation)
  }

  withdrawQuestion(input: { requestId: string }, by: Caller): WithdrawQuestionOutcome {
    return this.questionDelivery.withdrawQuestion(input, by)
  }

  private whereAnAnswerCameFromSaid(
    asker: string,
    requestId: string,
    answerer: string,
  ): AnAnswersOrigin | null {
    return this.questionDelivery.whereAnAnswerCameFromSaid(asker, requestId, answerer)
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
    pieceForPersonOrParentAsk: (conversation, named, who) =>
      this.pieceForPersonOrParentAsk(conversation, named, who),
    prepareTextForSend: (sender, field, text, piece) =>
      this.prepareTextForSend(sender, field, text, piece),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    raiseAQuestion: (input, by) => this.raiseAQuestion(input, by),
    recordMadeFiles: (piece, files, addedBy, at) => this.recordMadeFiles(piece, files, addedBy, at),
    settleBeforeUse: (owner) => this.settleBeforeUse(owner),
    takeQueuedBack: (session, queued, why) => this.takeQueuedBack(session, queued, why),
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

  private endThePiece(owner: string, row: WorkTakenBackEvent | WorkClosedEvent): void {
    return this.actionsAndTakeBacks.endThePiece(owner, row)
  }

  private writeThePiecesEnding(
    owner: string,
    row: WorkTakenBackEvent | WorkClosedEvent,
  ): () => void {
    return this.actionsAndTakeBacks.writeThePiecesEnding(owner, row)
  }

  private appendInTheTransaction(conversation: string, event: IntoItsLedger): () => void {
    return this.actionsAndTakeBacks.appendInTheTransaction(conversation, event)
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
    archivedAt: (sessionId) => this.archived.archivedAt(sessionId),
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

  private tellWhoeverGaveTheWork(holder: string): void {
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

  waitingOnAPerson(): number {
    const reading = this.forAPerson(
      'waitingOnAPerson',
      () => {
        // The window's own reading of the same moment: one composition serves both.
        const queue = this.readWorkspace().needsYou
        const incidents = this.readWorkIncidentsForAPerson()
        const others = [this.stalledWorkForAPerson(), this.stoppedWorkForAPerson()]
        const work = theWorkListsPieces(incidents, ...others)
        const count = waitingTotal({
          queue: queue.counted === 'not-at-all' ? 0 : queue.count,
          incidents: incidents.rows.length,
          undriven: work.undriven,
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
          work.unread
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

  private readonly reconciliation: Reconciliation = new Reconciliation(() => this.deps, {
    afterWhatArrivedFirst: (...args) => this.afterWhatArrivedFirst(...args),
    holdUntilItStarts: (...args) => this.holdUntilItStarts(...args),
    itsResultWaitsForItsNextStart: (...args) => this.itsResultWaitsForItsNextStart(...args),
    limitAccountOf: (...args) => this.limitAccountOf(...args),
    nothingIsOnItsWayTo: (...args) => this.nothingIsOnItsWayTo(...args),
    oneStateLedgerReadPerAnswer: (...args) => this.oneStateLedgerReadPerAnswer(...args),
    oneStateWorkOutReadPerAnswer: (...args) => this.oneStateWorkOutReadPerAnswer(...args),
    oneWaitReadPerAnswer: (...args) => this.oneWaitReadPerAnswer(...args),
    prepareTextForSend: (...args) => this.prepareTextForSend(...args),
    questionConversation: (...args) => this.questionConversation(...args),
    reconciliationMayWake: (...args) => this.reconciliationMayWake(...args),
    reconciliationStoppedByPerson: (...args) => this.reconciliationStoppedByPerson(...args),
    takeQueuedBack: (...args) => this.takeQueuedBack(...args),
    tellGiverOfItsUnstartedBrief: (...args) => this.tellGiverOfItsUnstartedBrief(...args),
    theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
    theReplyIsOnItsWay: (...args) => this.theReplyIsOnItsWay(...args),
    theResetALimitsCutWaitsFor: (...args) => this.theResetALimitsCutWaitsFor(...args),
    theResetItWaitsFor: (...args) => this.theResetItWaitsFor(...args),
    unsentCutOf: (...args) => this.unsentCutOf(...args),
    wakeReconciliationRecipient: (...args) => this.wakeReconciliationRecipient(...args),
    whyItNoLongerGoes: (...args) => this.whyItNoLongerGoes(...args),
    workRunningElsewhere: () => workRunningElsewhere(this),
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    launches: () => this.launches,
    now: () => this.now,
    reconciliationNotices: () => this.reconciliationNotices,
    reopeningForWhatWaited: () => this.reopeningForWhatWaited,
    slots: () => this.slots,
    upSince: () => this.upSince,
    workReconciler: () => this.workReconciler,
  })

  private reconciliationReading(
    onlyPiece?: string,
    holders?: ReadonlySet<string>,
    boundary?: { next: number },
  ) {
    return this.reconciliation.reconciliationReading(onlyPiece, holders, boundary)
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
    archivedAt: (id) => this.archived.archivedAt(id),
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
    aCircleStands: (row, waitKey) => this.aCircleStands(row.piece, waitKey, row),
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

  private aCircleStands(
    piece: string,
    waitKey: string,
    current: ReconciliationPiece,
  ): CircleStands {
    return this.reconciliation.aCircleStands(piece, waitKey, current)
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
    return this.reconciliation.keepReconciliation(owner, event)
  }

  private reconciliationWords(piece: ReconciliationPiece, receipt: ReconciliationReceipt): string {
    return this.reconciliationNotices.reconciliationWords(piece, receipt)
  }

  private deliverReconciliation(
    piece: ReconciliationPiece,
    receipt: ReconciliationReceipt,
  ): Promise<boolean> {
    return this.reconciliation.deliverReconciliation(piece, receipt)
  }

  private wakeReconciliationRecipient(
    target: string,
    stillGoes: () => boolean,
    onStartFailure?: (error: unknown) => void,
  ): Promise<boolean> {
    return this.reconciliationNotices.wakeReconciliationRecipient(target, stillGoes, onStartFailure)
  }

  private reconciliationNoticeStillGoes(
    target: string,
    messageId: string,
    piece?: string,
  ): boolean {
    return this.reconciliation.reconciliationNoticeStillGoes(target, messageId, piece)
  }

  private providerFailureNoticeStillGoes(
    target: string,
    messageId: string,
    holder: string,
  ): boolean {
    return this.reconciliation.providerFailureNoticeStillGoes(target, messageId, holder)
  }

  private providerFailureReceipt(
    receipts: readonly HolderReconciliationReceipt[],
    target: string,
    episode: RecordedProviderFailure,
  ): (ProviderFailureReconciliationEvent & { readonly at: number }) | undefined {
    return this.reconciliation.providerFailureReceipt(receipts, target, episode)
  }

  private providerFailureRecipients(
    holder: string,
    episode: RecordedProviderFailure,
  ): ReturnType<ReconciliationNotices['providerFailureRecipients']> {
    return this.reconciliation.providerFailureRecipients(holder, episode)
  }

  private piecesCoveredByProviderFailureNotice(holder: string): ReadonlySet<string> {
    return this.reconciliation.piecesCoveredByProviderFailureNotice(holder)
  }

  providerFailureForItsAsker(
    holder: string,
    asker: string,
  ): NonNullable<PieceRow['providerTurnFailure']> | null {
    return this.reconciliation.providerFailureForItsAsker(holder, asker)
  }

  private readQuestionFailure(
    holder: string,
    asker: string,
  ): Pick<AgentStatusRead, 'questionFailure' | 'failureEvidence'> {
    return this.reconciliation.readQuestionFailure(holder, asker)
  }

  private originalBriefForItsStart(holder: string):
    | (QueuedMessageEvent & {
        kind: 'work'
        piece: string
        messageId: string
        at: number
      })
    | null {
    return this.reconciliation.originalBriefForItsStart(holder)
  }

  private reconcileFirstBriefNotices(
    rows: readonly (ReconciliationPiece & { readonly validWait: boolean })[],
  ): ReadonlySet<string> {
    return this.reconciliation.reconcileFirstBriefNotices(rows)
  }

  private reconcileProviderFailureNotices(holders: ReadonlySet<string>): void {
    return this.reconciliation.reconcileProviderFailureNotices(holders)
  }

  private dropObsoleteReconciliationNotices(session: HostedSession): void {
    return this.reconciliation.dropObsoleteReconciliationNotices(session)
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
    const cuts = [...holders].flatMap((holder): [string, string][] => {
      const cut = this.unsentCutOf(holder)
      return cut === undefined ? [] : [[holder, cut.turn]]
    })
    const query: WindowReadQuery = {
      kind: 'reconciliation-folds',
      holders: [...holders],
      ...(cuts.length === 0 ? {} : { cuts }),
    }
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
    return this.reconciliation.reconcileWork(holders)
  }

  /** A holder's cut whose words have not been sent: its recovery reads what that turn drove. */
  private unsentCutOf(owner: string): CutRecord | undefined {
    const cut = this.cutsAreReadable ? this.cutsKept.cuts[owner] : undefined
    return cut?.state === 'sent' ? undefined : cut
  }

  private reconciliationReceiptsFor(
    pieces: readonly ReconciliationPiece[],
  ): ReadonlyMap<string, readonly ReconciliationReceipt[]> {
    return this.reconciliation.reconciliationReceiptsFor(pieces)
  }

  workIncidentsForAPerson(): LedgerWalk<WorkIncident> {
    return this.windowIncidentReads.run(() => this.readWorkIncidentsForAPerson())
  }

  private readonly listingsAndWindowReads: ListingsAndWindowReads = new ListingsAndWindowReads(
    () => this.deps,
    {
      aCircleStands: (...args) => this.aCircleStands(...args),
      askTheFlush: (...args) => this.askTheFlush(...args),
      beginTheDeferredStartup: (...args) => this.beginTheDeferredStartup(...args),
      incidentsForWindow: (...args) => this.incidentsForWindow(...args),
      oneNamingPerAnswer: (...args) => this.oneNamingPerAnswer(...args),
      readConversationIdentity: (...args) => this.readConversationIdentity(...args),
      readForWindow: (...args) => this.readForWindow(...args),
      reconciliationReading: (...args) => this.reconciliationReading(...args),
      reconciliationReceiptsFor: (...args) => this.reconciliationReceiptsFor(...args),
      runningStateOf: (...args) => this.runningStateOf(...args),
      shown: (...args) => this.shown(...args),
      theIdsItStandsFor: (...args) => this.theIdsItStandsFor(...args),
      theListing: (...args) => this.theListing(...args),
      whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
      workIncidentsForAPerson: (...args) => this.workIncidentsForAPerson(...args),
      waitingOnAPerson: () => this.waitingOnAPerson(),
      workRunningElsewhere: () => workRunningElsewhere(this),
      aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
      archived: () => this.archived,
      arrivals: () => this.arrivals,
      cutsAreReadable: () => this.cutsAreReadable,
      cutsKept: () => this.cutsKept,
      heldAtAStop: () => this.heldAtAStop,
      keptFiles: () => this.keptFiles,
      launches: () => this.launches,
      publicationEpoch: () => this.publicationEpoch,
      publicationSeq: () => this.publicationSeq,
      reopeningForWhatWaited: () => this.reopeningForWhatWaited,
      slots: () => this.slots,
      startsInFlight: () => this.startsInFlight,
      statesToAsk: () => this.statesToAsk,
      wakeUps: () => this.wakeUps,
      workSearch: () => this.workSearch,
      workspaceReads: () => this.workspaceReads,
    },
  )

  workIncidentsForWindow(): Promise<LedgerWalk<WorkIncident>> {
    return this.listingsAndWindowReads.workIncidentsForWindow()
  }

  /** Compose incident facts from the worker snapshot; a failed read stays failed. */
  private async incidentsForWindow<T>(
    compose: () => T,
    onMain: () => T = () => this.windowIncidentReads.run(compose),
  ): Promise<T> {
    if (this.launches.closed) throw new WindowReadUnavailable()
    if (this.deps.windowReader === undefined) return onMain()
    return this.windowReads.withSlot(() => {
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
      // Archiving writes, so a snapshot asked for at this revision or later holds every move
      // before it; the archive filter then matches it if nothing moved since.
      const archived = {
        from: this.windowReads.sample({ kind: 'routes' }),
        moves: this.archived.moves(),
      }
      if (this.deps.windowReader !== undefined) {
        try {
          return await this.incidentsForWindow(() =>
            this.personsQueueAssembled(this.stampedIncidents(), archived),
          )
        } catch (error) {
          if (this.launches.closed) throw error
          return await this.readForWindow(() => this.personsQueueAssembled(null, archived))
        }
      }
      let incidents: StampedIncidents | null = null
      try {
        incidents = await this.incidentsForWindow(() => this.stampedIncidents())
      } catch (error) {
        if (this.launches.closed) throw error
      }
      return await this.readForWindow(() => this.personsQueueAssembled(incidents, archived))
    } catch (error) {
      return this.personsQueueRefused(errorMessage(error))
    }
  }

  listRecentConversations(): readonly RecentConversation[] {
    return this.listingsAndWindowReads.listRecentConversations()
  }

  listConversations(): Promise<ListingAnswer> {
    return this.listingsAndWindowReads.listConversations()
  }

  listingRefused(because: string): ListingRefused {
    return this.listingsAndWindowReads.listingRefused(because)
  }

  personsQueueRefused(because: string): PersonsQueueRefused {
    return this.listingsAndWindowReads.personsQueueRefused(because)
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
      // An overtaken walk is never kept as current; its own read publishes it as behind.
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

  private personsQueueAssembled(
    incidents: StampedIncidents | null,
    archived: { readonly from: WindowWriterStamp | null; readonly moves: number },
  ): PersonsQueueAnswer {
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
        incidents:
          incidents !== null &&
          incidents.seq === seq &&
          (this.windowReads.overtaken || this.now() < incidents.validUntil) &&
          this.incidentsLiveFacts(incidents.holders) === incidents.live
            ? incidents.walk
            : null,
        pendingCards: part(() => pendingCardsIn(this.slots, this.deps.store)),
      }
      // Another connection's commit heard in the middle: compose once more at the new stamp.
      if (this.publicationSeq !== seq) continue
      return {
        ...parts,
        published: {
          epoch: this.publicationEpoch,
          seq,
          covers: personsCoverage(
            parts,
            this.windowReads.overtaken,
            this.archived.moves() === archived.moves &&
              archived.from !== null &&
              this.windowReads.overtakenFrom?.writer === archived.from.writer &&
              this.windowReads.overtakenFrom.revision >= archived.from.revision,
          ),
        },
      }
    }
    return this.personsQueueRefused('The queue changed while it was read.')
  }

  private incidentsLiveFacts(holders: ReadonlySet<string>): string {
    return this.listingsAndWindowReads.incidentsLiveFacts(holders)
  }

  private readWorkIncidentsForAPerson(
    holders?: Set<string>,
    boundary?: { next: number },
  ): LedgerWalk<WorkIncident> {
    return this.listingsAndWindowReads.readWorkIncidentsForAPerson(holders, boundary)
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
    return this.listingsAndWindowReads.forestNodes(drawn, conversations)
  }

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

  private spawnEdge(conversation: string): SpawnEdge {
    return this.listingsAndWindowReads.spawnEdge(conversation)
  }

  private processMemoryRead: Promise<ProcessMemory> | null = null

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

  digest(from: number, to: number): DigestReading {
    return this.listingsAndWindowReads.digest(from, to)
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
    pieces?: (id: string) => readonly PieceRow[],
  ): (id: string) => readonly WorkInHand[] {
    return this.perAnswerReads.oneWorkReadPerAnswer(pieces)
  }

  private oneNamingPerAnswer(identities?: () => readonly AgentIdentity[]): (id: string) => string {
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

  nameByItsWorkUnder(conversation: string, piece: string | null): string {
    return this.calledUnder(conversation, piece).called
  }

  /** Read the name and address together for a sentence about one piece. */
  private calledUnder(
    conversation: string,
    piece: string | null,
    agent: string = this.whatToCallTheConversation(conversation),
  ): { readonly called: string; readonly address: string; readonly service?: true } {
    if (this.itIsAService(conversation)) {
      return { called: `${agent} (a service)`, address: conversation, service: true }
    }
    const named = theWorkAlone(this.theWorkThatNamesUnder(conversation, piece))
    return {
      called: theConversationCalled(agent, named),
      address: anAddressOf(named, conversation),
    }
  }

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

  questionsWaitingOn(sessionId: string, unread?: RowsUnread): readonly VisibleQuestion[] {
    return this.questionAnswers.questionsWaitingOn(sessionId, unread)
  }

  questionsListedFor(sessionId: string): {
    readonly questions: readonly VisibleQuestion[]
    readonly rowsUnread: number
    readonly ledgersSkipped?: number
  } {
    return this.questionAnswers.questionsListedFor(sessionId)
  }

  answerQuestion(
    input: {
      questionId: string
      answers: readonly { part: string; answer: readonly string[] }[]
      askedBy?: string | null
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

  readResource(
    resourceId: string,
  ):
    | { ok: true; resource: ResourceRow; form: DocumentForm; content: DocumentContent }
    | { ok: false; refusal: ResourceRefusal } {
    return this.listingsAndWindowReads.readResource(resourceId)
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
    return this.listingsAndWindowReads.filesLibraryForWindow(request, sink)
  }

  teamProfileGraphForWindow(
    request: TeamProfileGraphRequest,
    sink: RuntimeEventSink,
  ): Promise<TeamProfileGraphResult> {
    return this.listingsAndWindowReads.teamProfileGraphForWindow(request, sink)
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
    return this.listingsAndWindowReads.searchPastWork(asAgent, words, profile, cursor, transcript)
  }

  private settleTheNoticesFor(session: HostedSession): void {
    return this.stallNotices.settleTheNoticesFor(session)
  }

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

  private theReplyIsOnItsWay(owner: string, on: WaitOn): boolean {
    return (
      on.kind === 'agent' && 'piece' in on && this.repliesOnTheirWay.has(`${owner}\n${on.piece}`)
    )
  }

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
   * Launches an agent on its connection, once the profile's sign-in copies have settled.
   * `loginRenewed` records a renewal so the conversation can say so.
   */
  private async launchAnAgent(
    slot: SessionSlot,
    agent: Pick<
      AgentToLaunch,
      'provider' | 'connectionId' | 'profileId' | 'folder' | 'context' | 'pack'
    >,
  ): Promise<LaunchedAgent> {
    const sessionId = slot.id
    const { provider, profileId } = agent
    const key = profileSignInKey(provider, profileId)
    const barrier = this.homeCopyBarriers.get(key)
    const launch = this.slots.get(sessionId)?.launch
    const home = launch === undefined ? undefined : this.homeLaunches.get(launch)
    if (home !== undefined) home.key = key
    if (barrier !== undefined) {
      if (launch !== undefined) this.homeCopyWaitingLaunches.add(launch)
      void this.copyHomeWhenIdle(provider, key)
      try {
        const request = this.homeCopies.get(provider)?.get(key)
        if (request?.newerOnly !== true || request.stillWanted?.() === true) await barrier.ready
        await this.homeCopyJobs.get(key)
      } finally {
        if (launch !== undefined) this.homeCopyWaitingLaunches.delete(launch)
      }
    }
    await this.homeCopyJobs.get(key)
    const renewedForIt = this.renewedForItsReopen.delete(sessionId)
    const launched = await this.deps.door.launchAgent({
      ...agent,
      isCurrent: () => this.whyNotOurs(slot) === null && !slot.launch.signal.aborted,
      inUseUntil: slot.launch.settled,
      owned: (what, run) => this.withProviderLaunch(what, run),
    })
    return { ...launched, loginRenewed: renewedForIt || launched.loginRenewed }
  }

  private runtimeWithPlugins(
    runtime: AgentRuntime,
    connection: ProviderConnection,
    profileId: string | null,
  ): AgentRuntime {
    if (onAServer(connection) || !this.deps.pluginAttachments) return runtime
    try {
      return withManagedPluginAttachments(
        runtime,
        this.deps.pluginAttachments.agent([
          AGENT_TOOL_SERVER,
          ...(externalMcpContext(
            this.deps.store,
            connection.provider,
            profileId,
          ).externalMcp?.servers.map((one) => one.name) ?? []),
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
    const runsOn = input.connectionId ?? (recorded ? this.deps.store.connectionOf(id) : undefined)
    if (input.model === undefined || (!recorded && runsOn === undefined)) {
      throw new SessionUnavailable(
        'nothing-names-a-model',
        `${input.provider}: a new conversation names its connection and its model, and one was left out`,
      )
    }
    const folder = this.deps.door.workingFolder(profileId, input.cwd, runsOn ?? undefined)
    const connection = this.deps.door.chosen(input.provider, runsOn)
    slot.connectionId = connection.id
    const removals = this.providerCredentials.removalsOf(connection.id)
    // Everything else in the agent's folders for this start: the sign-in, the skills and the
    // instruction files (158).
    const agent = await this.launchAnAgent(slot, {
      provider: input.provider,
      connectionId: connection.id,
      profileId,
      folder,
      // The folder as asked; the launch answers with the one it runs in, which differs on a server.
      context: () => this.instructionContext(profileId, folder, parent, id),
      // One reading of a text pack for the whole launch: its skills and its core are the same one's.
      pack: this.deps.readTextPack?.(),
    })
    const { cwd, providerHome, loginRenewed, renewal, builtInSkills, instructions } = agent
    const appeared = this.profiles().filter(
      (named) => named !== profileId && !namedBefore.includes(named),
    )
    this.refusalsTranslated(() => assertProfileMayBeCreated(profileId, appeared))
    const selected = await this.theSelectedModel(
      input.provider,
      {
        model: input.model,
        ...(input.reasoningEffort === undefined ? {} : { effort: input.reasoningEffort }),
      },
      connection.id,
    )
    const model = selected.model
    const reasoningEffort = selected.effort ?? undefined
    // The composition root resolves the mode ONCE (078): absent ⇒ the prompting default, and only
    // the exact string `'auto'` opts out. Neither the renderer nor the adapters re-decide this.
    const approvalMode = input.approvalMode === 'auto' ? 'auto' : 'ask'
    const systemHint = instructions?.systemHint
    // Plan mode (030): propose first, act after. Wired on BOTH providers now — the comment here
    // said "Claude-only, the Codex adapter ignores it" until 057 measured that it does not, and a
    // fresh session is never mid-plan, so nothing is passed for the go-ahead half (060).
    const planMode = input.planMode
    const ultracode = input.ultracode
    const agentTools = this.agentToolsForSession(id)
    const handle = await this.awaitLaunch(
      slot,
      { provider: input.provider, kind: 'fresh' },
      (startPhases) => {
        if (builtInSkills && !builtInSkills.isCurrent()) throw new Error(BUILT_IN_SKILLS_FAILURE)
        const runtime = this.runtimeWithPlugins(agent.runtime, connection, profileId)
        return runtime.start({
          startPhases,
          startedByAgent: parent !== null,
          cwd,
          ...agent.folderOptions,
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
          ...externalMcpContext(this.deps.store, input.provider, profileId),
          ...workFoldersIn(this.theWorkFoldersALaunchCarries(id)),
        })
      },
      connection,
    )
    // Removed while this started: recorded now, it would run on the next key saved there.
    if (this.providerCredentials.removalsOf(connection.id) !== removals) {
      await this.handBack(slot, handle)
      throw new ProviderConnectionUnavailable()
    }
    // Nothing may await before register: a close in that gap can wait on this start.
    const refused = this.whyNotOurs(slot)
    if (refused !== null) {
      await this.handBack(slot, handle)
      throw new SessionUnavailable('lost-its-place', `session ${id} ${refused}`)
    }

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
      agent.readSavedMethods,
    )
    const { config, memoryNotes } = agent.afterStart()
    const session = this.register(slot, {
      memoryNotes,
      ...(agent.handedOnTheServer === undefined
        ? {}
        : { handedOnTheServer: agent.handedOnTheServer }),
      ...(onAServer(connection) ? { configNow: () => agent.afterStart().config } : {}),
      id,
      provider: input.provider,
      cwd,
      providerHome,
      profileId,
      connection,
      renewal,
      launchGave,
      promptStart: this.keptStart(instructions, model),
      createdApprovalMode: approvalMode,
      handle,
      sink,
      startingOrdinal: recorded ? this.deps.store.nextOrdinal(id) : 0,
      continuesARecording: recorded,
      instructions: instructions?.instructions,
      ...(builtInSkills ? { builtInSkills } : {}),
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
                connectionId: connection.id,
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
              connectionId: connection.id,
              cwd,
              approvalMode,
              profileId,
              ...(reasoningEffort ? { reasoningEffort } : {}),
              model,
              ...(planMode !== undefined ? { planMode } : {}),
              ...(spawn?.parentSessionId == null ? {} : { parentSessionId: spawn.parentSessionId }),
              ...(handle.launchedAs ? { launchedAs: handle.launchedAs } : {}),
            })
          },
          'provider_session',
        )
        if (instructions?.memoryLoaded) this.publishOurs(registered, instructions.memoryLoaded)
        this.publishOurs(registered, {
          type: 'launched',
          ...whichServerStarted(connection, handle),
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
      connectionId: connection.id,
      cwd,
      providerHome,
      profileId,
      // Codex has a ref the instant start() resolves; Claude's stays null until its
      // first turn's init — the canonical `session` event announces it either way.
      ref: handle.ref,
      config,
      instructions: instructionsFor(session),
      ...approvalDisclosure(session),
      // Read from the handle rather than echoed from `planMode` (060): the launcher asks for plan
      // mode, the adapter decides whether a go-ahead is a thing this provider's plan mode needs,
      // and only the second answer may drive a button.
      planNeedsGoAhead: handle.planNeedsGoAhead,
      // Read from the handle for the same reason (076): the launcher's request and what the session
      // is actually running with are two facts, and only the second may drive a control.
      settings: settingsDisclosure(session),
      queued: [],
      liveness: livenessFor(session),
      ...this.providerBlockDisclosure(session.id, session.provider),
      hasACommander: slot.commandedBy !== null,
      startedWithoutAWindow: slot.bornWithoutASurface,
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
    theOneInItsPlace: (sessionId) => this.theOneInItsPlace(sessionId),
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
      | { kind: 'model'; model: string | undefined; connectionId?: string }
      | { kind: 'reasoningEffort'; effort: string | undefined }
      | { kind: 'planMode'; on: boolean },
    by: Caller,
  ): Promise<SessionSettingChanged> {
    return this.sessionSettings.setSessionSetting(sessionId, change, by)
  }

  private whatWasReported(sessionId: string): { reported?: ReportedModel } {
    return this.sessionSettings.whatWasReported(sessionId)
  }

  async endPlanMode(sessionId: string, by: Caller, text?: string): Promise<void> {
    const session = this.require(sessionId, by)
    const status = session.handle.status()
    if (text === undefined ? status === 'ended' || status === 'errored' : status !== 'idle') {
      const why = status === 'ended' || status === 'errored' ? 'over' : 'still working'
      const what = text === undefined ? 'leave planning' : 'start work on the plan'
      throw new Error(`cannot ${what}: this conversation is ${why}`)
    }
    let copyWait: ItsSignInMovedOn | undefined
    if (text !== undefined) {
      try {
        await this.assertCanTakeTurn(session, 'send', { text, attached: 0, from: null })
      } catch (error) {
        if (
          !(error instanceof ItsSignInMovedOn) ||
          this.homeCopies.get(session.provider)?.get(sessionSignInKey(session))?.state !== 'pending'
        )
          throw error
        copyWait = error
      }
    }
    await session.handle.setPlanMode(false)
    try {
      await this.recordCommand(
        session,
        () => this.settingRows.endPlanMode(sessionId, this.now()),
        'provider_session',
      )
    } catch (error) {
      await session.handle.setPlanMode(true).catch(() => {})
      throw error
    }
    session.planAsRecorded = false
    this.stateMayHaveMoved(sessionId)
    // Published BEFORE the send as well as after: `send` republishes anyway, but a send that throws
    // must still leave the button gone, because the mode really has changed.
    this.publishStateIfChanged(session)
    if (text === undefined) {
      const key = sessionSignInKey(session)
      const copy = this.homeCopies.get(session.provider)?.get(key)
      if (copy?.newerOnly !== true || copy.stillWanted !== undefined)
        void this.copyHomeWhenIdle(session.provider, key)
      this.reopenForWhatWaits(session)
      return
    }
    const moveHandoff = this.beginMoveHandoff(session, false)
    try {
      if (copyWait !== undefined) throw copyWait
      session.wordsJustHandedOver = text
      session.wordsItWasHandedFor = [text]
      session.leadJustHandedOver = null
      session.handle.setWorkFolders(this.theWorkFoldersFor(session, []))
      this.aTurnIsHandedOver(session, { aPersons: true, names: [] }, false)
      await this.sendTheAppsWords(session, text)
    } catch (error) {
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
      throw theGoAheadWasNotSent(error)
    }
    this.publishStateIfChanged(session)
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
    drives: string | null,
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
    placement: WhatALaunchGave['placement'] | null,
    ordinal: number,
  ): Promise<ReturnType<typeof whatTheThreadHolds>['carried'] | null> {
    return this.turnHandover.theLeadsItsThreadHolds(sessionId, placement, ordinal)
  }

  private theLeadAReopenOwes(
    sessionId: string,
    launchGave: WhatALaunchGave | null,
    reopenedThreadLeads: readonly ThreadLeadRow[] | null,
  ): { leadOwed?: { readonly text: string; readonly is: LeadInFront['is'] } | null } {
    return this.turnHandover.theLeadAReopenOwes(sessionId, launchGave, reopenedThreadLeads)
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
    upcomingScheduledWork: (id) => this.scheduledWork.upcoming(this.theIdsItStandsFor(id)),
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
    handing: ThePieceATurnCarries | null,
    drives: string | null,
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
      paused: () => this.everythingPaused.paused,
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
    this.sendBlock.publishOurs(session, event, at, moveHandoff, personalHandover, askReceipt)
    if (event.type === 'work_interrupted') this.serverConversations.refreshStop(session)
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
    if (event.type === 'message_unqueued' && event.reason !== 'sent') {
      this.recordAnAnswerItsGiverNeverGot(session, event)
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
      | MessageSentEvent
      | UserTurnEvent
      | UserDecisionEvent
      | QueuedMessageEvent
      | UnqueuedMessageEvent
      | UserCommandEvent
      | MemoryNoteEvent
      | MemoryLoadedEvent
      | WorkRepliedEvent
      | WorkTakenBackEvent
      | WorkRetitledEvent
      | ConversationTitledEvent
      | CurrentRulesSetEvent
      | PendingCompactionEvent
      | WorkStatusSetEvent
      | WorkRebriefedEvent
      | WorkClosedEvent
      | WorkSentEvent
      | RequestRoutedEvent
      | QuestionAskedEvent
      | InstructionProposedEvent
      | InstructionChangedEvent
      | InstructionSettledEvent
      // An agent's request to register an MCP server — see {@link RuntimeHost.publishOurs}.
      | McpServerRequestedEvent
      | WorkInterruptedEvent
      | StopUnansweredEvent
      | RequestInterruptedEvent
      | QuestionWithdrawnEvent
      | RequestEscalatedEvent
      | WorkRestartedEvent
      | WorkStallTold
      | ToolRefusedEvent
      | ReplyUndeliveredEvent
      | ReopenedEvent
      | LaunchedEvent
      | ReplacesEvent
      | ReplacedByEvent
      | QuestionRecipientEndedEvent
      | QuestionEndedWithItsPieceEvent
      | RestoredFromTheArchiveEvent
      | Extract<RuntimeEvent, { type: 'scheduled_work' }>,
    /** See {@link publishOurs} — a deadline's moment, when it is not this one. */
    stamped?: number,
  ): RuntimeEventMessage {
    return this.askRecording.recordOurs(session, event, stamped)
  }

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
    now: () => this.now(),
    interruptWaitMs: () => this.interruptWaitMs,
    slots: () => this.slots,
    aPersonsWindowTakesIt: (sessionId, window) => this.aPersonsWindowTakesIt(sessionId, window),
    aReopenCarriesIt: (error, by, session) => this.aReopenCarriesIt(error, by, session),
    askTheWorkToStop: (session, by, reason) => this.askTheWorkToStop(session, by, reason),
    assertCanTakeTurn: (session, verb, content) => this.assertCanTakeTurn(session, verb, content),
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
    inLineWithItsRails: <T>(
      address: string,
      text: string,
      by: Caller,
      attachments: readonly HandedPath[],
      messageAct: string | undefined,
      atItsTurn: (to: string, runs: boolean) => Promise<T>,
    ) => this.inLineWithItsRails<T>(address, text, by, attachments, messageAct, atItsTurn),
    itStoppedUnder: (session) => this.itStoppedUnder(session),
    keptUntilItStarts: (to, text, facts, kind, left) =>
      this.keptUntilItStarts(to, text, facts, kind, left),
    messageDestination: (address) => this.messageDestination(address),
    nonPersonStopRefusal: (session, by) => this.nonPersonStopRefusal(session, by),
    noteUserCommand: (sessionId, command, by, target) =>
      this.noteUserCommand(sessionId, command, by, target),
    originOf: (by) => this.originOf(by),
    queueAs: (...args) => this.queueAs(...args),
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

  firstChoiceForMessage(
    conversation: string,
    names: Partial<ConversationStartChoice>,
  ): { choice?: ConversationStartChoice } | { refusal: SpawnRefusal } {
    const row = this.deps.store.findLive(conversation)
    if (this.runsNow(conversation) || row?.model !== null) return {}
    if (names.connectionId === undefined || names.model === undefined) {
      return {
        refusal: refuse('name-the-connection-and-model', {
          continuing: true,
          sendingMessage: true,
          missing: missingStartChoices(names),
          connections: this.connectionChoices(),
          models: this.modelChoices(names.connectionId),
        }),
      }
    }
    const provider = this.theProviderOfConversation(conversation)
    try {
      const connection = this.agentBookAndModels.theConnectionNamed(
        names.connectionId,
        provider,
        provider,
      )
      return {
        choice: {
          connectionId: connection.id,
          model: names.model,
          ...(names.effort === undefined ? {} : { effort: names.effort }),
        },
      }
    } catch (error) {
      if (!(error instanceof ProviderConnectionUnavailable)) throw error
      return { refusal: refuse('malformed-request', { problems: [error.message] }) }
    }
  }

  /** Keep the recipient's message before opening a stopped conversation. */
  holdAgentMessageForStart(
    sessionId: string,
    text: string,
    by: Caller,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    choice?: ConversationStartChoice,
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
          start: () => this.ensureRunning(to, null, choice),
          waitForFlush: () => this.slots.get(to)?.session?.flushing,
          state: () => this.stateOfARecordedMessage(to, id),
          failedStart: (error) => this.sendFailedAfterRecording(error),
        },
      )
    })
  }

  private readonly stopAsks = new StopAsks(() => this.deps, {
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    close: (sessionId, by) => this.close(sessionId, by),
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

  private runsNow(sessionId: string): boolean {
    const slot = this.slots.get(sessionId)
    if (slot === undefined || slot.session === null || onItsWayOut(slot)) return false
    const status = slot.session.handle.status()
    return status !== 'ended' && status !== 'errored'
  }

  private grantsOf(conversation: string): readonly HeldGrant[] {
    return grantsOf(this.deps, conversation)
  }

  private theWorkFoldersFor(
    session: HostedSession,
    carrying: readonly ThePieceATurnCarries[],
  ): string[] {
    return theWorkFoldersFor(this.deps, session, carrying, this.runsOnAServer(session.id))
  }

  private theWorkFoldersALaunchCarries(conversation: string): string[] {
    return theWorkFoldersALaunchCarries(this.deps, conversation, this.runsOnAServer(conversation))
  }

  private whatAGrantReaches(conversation: string): 'writes' | 'reads' | 'already' {
    return whatAGrantReaches(this.deps, conversation)
  }

  private readonly giveWorkDoors = this.makeGiveWorkDoors()

  private makeGiveWorkDoors(): GiveWorkDoors {
    return new GiveWorkDoors({
      giveWorkRunner: () => this.giveWorkRunner,
      heldBy: (...args) => this.heldBy(...args),
      thePieceItIsOn: (...args) => this.thePieceItIsOn(...args),
      filesForKeeping: (...args) => this.filesForKeeping(...args),
      keepFilesForSend: (...args) => this.keepFilesForSend(...args),
      writeTheRecord: (...args) => this.writeTheRecord(...args),
      recordMadeFiles: (...args) => this.recordMadeFiles(...args),
      now: (...args) => this.now(...args),
      deps: () => this.deps,
      keptFiles: () => this.keptFiles,
      theServiceOf: (...args) => this.theServiceOf(...args),
      heldBehindATurn: (...args) => this.heldBehindATurn(...args),
      slots: () => this.slots,
      modelCatalogues: () => this.modelCatalogues,
      creationBook: () => this.creationBook,
      theIdsItStandsFor: (...args) => this.theIdsItStandsFor(...args),
      oneWaitReadPerAnswer: (...args) => this.oneWaitReadPerAnswer(...args),
      record: (...args) => this.record(...args),
    })
  }

  giveWork(input: unknown, by: Caller): Promise<GiveOutcome> {
    return this.giveWorkDoors.giveWork(input, by)
  }

  prepareFilesForSend(
    sender: string,
    paths: readonly string[],
    piece?: string,
  ): Promise<PreparedSendFiles> {
    return this.giveWorkDoors.prepareFilesForSend(sender, paths, piece)
  }

  prepareTextForSend(
    sender: string,
    field: string,
    text: string,
    piece?: string,
  ): Promise<PreparedSendText> {
    return this.giveWorkDoors.prepareTextForSend(sender, field, text, piece)
  }

  receiptForSend(facts: SendFacts): ReturnType<typeof sendReceipt> {
    return this.giveWorkDoors.receiptForSend(facts)
  }

  private contextOfConversation(
    sessionId: string,
    live = this.slots.get(sessionId)?.session ?? null,
  ): ContextReading | null {
    return this.giveWorkDoors.contextOfConversation(sessionId, live)
  }

  stateOfARecordedMessage(owner: string, id: string): SendRecipientState {
    return this.giveWorkDoors.stateOfARecordedMessage(owner, id)
  }

  private sendFailedAfterRecording(
    error: unknown,
  ): Extract<SendRecipientState, { kind: 'cannot-run' }> {
    return this.giveWorkDoors.sendFailedAfterRecording(error)
  }

  private itsProvider(profileSlug: string): ItsProvider {
    return this.giveWorkDoors.itsProvider(profileSlug)
  }

  private saveItsProvider(profileSlug: string, starting: Provider): Promise<void> {
    return this.giveWorkDoors.saveItsProvider(profileSlug, starting)
  }

  private theProviderOfConversation(conversation: string): Provider | null {
    return this.giveWorkDoors.theProviderOfConversation(conversation)
  }

  private stallsIn(
    conversation: string,
    giver: string,
    stalledWhenRecorded: readonly AStallAGiveNames[] = [],
  ): readonly AStallAGiveNames[] {
    return this.giveWorkDoors.stallsIn(conversation, giver, stalledWhenRecorded)
  }

  private thePairItRunsOn(conversation: string): ModelAndEffort | null {
    return this.giveWorkDoors.thePairItRunsOn(conversation)
  }

  private switchedFor(conversation: string, choice: ModelAndEffort): WhatItRunsOn['how'] {
    return this.giveWorkDoors.switchedFor(conversation, choice)
  }

  private switchedBack(
    conversation: string,
    wrote: ModelAndEffort,
    was: ModelAndEffort | null,
  ): void {
    return this.giveWorkDoors.switchedBack(conversation, wrote, was)
  }

  private thePairSetOn(conversation: string, pair: ModelAndEffort | null): void {
    return this.giveWorkDoors.thePairSetOn(conversation, pair)
  }

  private readonly givenWork = this.makeGivenWork()

  private makeGivenWork(): GivenWork {
    return new GivenWork({
      whatACardSaysItRunsOn: (...args) => this.whatACardSaysItRunsOn(...args),
      theProviderOfConversation: (...args) => this.theProviderOfConversation(...args),
      slots: () => this.slots,
      deps: () => this.deps,
      startupRepairs: () => this.startupRepairs,
      pieceNamed: (...args) => this.pieceNamed(...args),
      itIsAService: (...args) => this.itIsAService(...args),
      queuedAtAService: (...args) => this.queuedAtAService(...args),
      theParentInItsPlace: (...args) => this.theParentInItsPlace(...args),
      keptFor: (...args) => this.keptFor<never>(...args),
      now: (...args) => this.now(...args),
      workRecords: () => this.workRecords,
      emitOurs: (...args) => this.emitOurs(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
      queueMessage: (...args) => this.queueMessage(...args),
      theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
      whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
      aServiceMayTakeItsNext: (...args) => this.aServiceMayTakeItsNext(...args),
      itStoppedUnder: (...args) => this.itStoppedUnder(...args),
      recordTheGive: (...args) => this.recordTheGive(...args),
      ensureRunning: (...args) => this.ensureRunning(...args),
      afterWhatArrivedFirst: (...args) => this.afterWhatArrivedFirst(...args),
      settleBeforeUse: (...args) => this.settleBeforeUse(...args),
      runsNow: (...args) => this.runsNow(...args),
      takesADeliveryNow: (...args) => this.takesADeliveryNow(...args),
      profileOf: (...args) => this.profileOf(...args),
      replacedBy: () => this.replacedBy,
      itsGiveStillWaits: (...args) => this.itsGiveStillWaits(...args),
      itWaitsQueuedThere: (...args) => this.itWaitsQueuedThere(...args),
      theIdsItStandsFor: (...args) => this.theIdsItStandsFor(...args),
      wakeUps: () => this.wakeUps,
      howThePieceEnded: (...args) => this.howThePieceEnded(...args),
      whereTheQueuedPieceStands: (...args) => this.whereTheQueuedPieceStands(...args),
      whereItsHolderStands: (...args) => this.whereItsHolderStands(...args),
      theTurnOnThePieceItIsOn: (...args) => this.theTurnOnThePieceItIsOn(...args),
      headOf,
      writeIntoItsLedger: (...args) => this.writeIntoItsLedger(...args),
      keptForAPiece: (...args) => this.keptForAPiece(...args),
      endThePiece: (...args) => this.endThePiece(...args),
      takeBackTheHeldMessages: (...args) => this.takeBackTheHeldMessages(...args),
      takeBackWhatALaterFactMadeFalse: (...args) => this.takeBackWhatALaterFactMadeFalse(...args),
      reconcileWork: (...args) => this.reconcileWork(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      noteWhatItGave: (...args) => this.noteWhatItGave(...args),
      tellItsOwnerItsNewBrief: (...args) => this.tellItsOwnerItsNewBrief(...args),
      tellItsOwnerItWasClosed: (...args) => this.tellItsOwnerItWasClosed(...args),
      tellItsGiverThePieceEnded: (...args) => this.tellItsGiverThePieceEnded(...args),
      tellItsOwnerOfItsInputs: (...args) => this.tellItsOwnerOfItsInputs(...args),
      overflowsKept,
      itsNoticeAsksItsTurnToStop: (...args) => this.itsNoticeAsksItsTurnToStop(...args),
    })
  }

  private whatItRunsOnNow(
    conversation: string,
    /** The provider the give judged for — the conversation's own, when its row says nothing. */
    judged: Provider,
    how: WhatItRunsOn['how'],
    from: WhereItCameFrom | null,
    named: WhatItRunsOn['named'],
  ): WhatItRunsOn {
    return this.givenWork.whatItRunsOnNow(conversation, judged, how, from, named)
  }

  takeOnWork(input: unknown, by: Caller): Promise<TakeOnWorkOutcome> {
    return this.givenWork.takeOnWork(input, by)
  }

  private theBriefTo(
    conversation: string,
    giving: ThePieceWrittenDown,
    by: Caller,
    onRecorded: (to: string) => void,
    deliver: (to: string, onAStop?: (to: string) => Promise<QueueOutcome>) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome> {
    return this.givenWork.theBriefTo(conversation, giving, by, onRecorded, deliver)
  }

  private briefForTheNextStart(
    piece: ThePieceWrittenDown,
    by: Caller,
  ): QueuedMessageEvent & { readonly messageId: string } {
    return this.givenWork.briefForTheNextStart(piece, by)
  }

  private aRecordedBriefWasDelivered(owner: string, piece: string): Promise<boolean> {
    return this.givenWork.aRecordedBriefWasDelivered(owner, piece)
  }

  private workerTerminalAgreesWithRouting(birth: string, terminal: string): boolean {
    return this.givenWork.workerTerminalAgreesWithRouting(birth, terminal)
  }

  private heldBy(conversation: string): readonly HeldPiece[] {
    return this.givenWork.heldBy(conversation)
  }

  private heldTaskLines(held: readonly HeldPiece[], limit: number): readonly string[] {
    return this.givenWork.heldTaskLines(held, limit)
  }

  replyTaskChoice(caller: string): string | undefined {
    return this.givenWork.replyTaskChoice(caller)
  }

  private settlePieceBeforeUse(spelled: string): Promise<void> {
    return this.givenWork.settlePieceBeforeUse(spelled)
  }

  pieceNamed(spelled: string): WorkRow | null {
    return this.givenWork.pieceNamed(spelled)
  }

  whatAPieceIsTo(sender: string, agent: string, spelled: string): WhatAPieceIsToIt {
    return this.givenWork.whatAPieceIsTo(sender, agent, spelled)
  }

  updateWork(
    input: {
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
    return this.givenWork.updateWork(input, by)
  }

  retitleForAPerson(spelled: string, title: string, by?: Caller): WorkRetitled {
    return this.givenWork.retitleForAPerson(spelled, title, by)
  }

  private readonly deliveryAndWindow = this.makeDeliveryAndWindow()

  private makeDeliveryAndWindow(): DeliveryAndWindow {
    return new DeliveryAndWindow({
      restoreArchiveForADelivery: (conversation) =>
        this.finalizeAndArchive.restoreArchiveForADelivery(conversation),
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
    _says: AgentMessageKind | null,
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

  private ensureRunning(
    sessionId: string,
    window: RuntimeEventSink | null,
    choice?: ConversationStartChoice,
  ): Promise<string> {
    return this.deliveryAndWindow.ensureRunning(sessionId, window, choice)
  }

  private startForADelivery(sessionId: string, window: RuntimeEventSink | null): Promise<string> {
    return this.deliveryAndWindow.startForADelivery(sessionId, window)
  }

  private startTheRecordedConversation(
    conversation: string,
    window: RuntimeEventSink | null,
    reopen?: { launchKey: string | null },
    choice?: ConversationStartChoice,
  ): Promise<CreatedSession> {
    return this.deliveryAndWindow.startTheRecordedConversation(conversation, window, reopen, choice)
  }

  /** A recorded conversation with no thread to resume, started as a first message starts it. */
  private async startItAfresh(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey: string | null,
    page: 'handed-on' | 'not-read',
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession> {
    const started = await this.startTheRecordedConversation(sessionId, sink, { launchKey }, choice)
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
    anEarlierPressIsUnsettled: (conversation, pressed) =>
      this.sendAndQueue.anEarlierPressIsUnsettled(conversation, pressed),
    slots: () => this.slots,
    deliveryWaitMs: () => this.deliveryWaitMs,
    profileOf: () => this.profileOf,
    homeCopies: () => this.homeCopies,
    requireToMessage: (sessionId, by, messageAct) =>
      this.requireToMessage(sessionId, by, messageAct),
    sessionFor: (sessionId, gate) => this.sessionFor(sessionId, gate),
    assertCanTakeTurn: (session, verb, content) => this.assertCanTakeTurn(session, verb, content),
    originOf: (by) => this.originOf(by),
    itJoinsWhatWaits: (session, text, from) => this.itJoinsWhatWaits(session, text, from),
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
    copyHomeWhenIdle: (provider, key) => this.copyHomeWhenIdle(provider, key),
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

  private queueAs(...args: Parameters<QueuedDeliveries['queueAs']>): Promise<QueueOutcome> {
    return this.queuedDeliveries.queueAs(...args)
  }

  private recordTheGive(...args: Parameters<QueuedDeliveries['recordTheGive']>): void {
    this.queuedDeliveries.recordTheGive(...args)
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
    slots: () => this.slots,
    theProgramLoginReaches: (session) => this.theProgramLoginReaches(session),
    keyChangedSince: (connectionId, mark) =>
      this.providerCredentials.keyChangedSince(connectionId, mark),
    forgetTheUsage: (provider, connections) => this.forgetTheUsage(provider, connections),
    queueANewerHomeCopy: (provider, profileId, stillWanted, connection) =>
      this.queueANewerHomeCopy(provider, profileId, stillWanted, connection),
    providersMoved: (message) => this.providersMoved(message),
    noteASignInChange: (provider, lifeSince, oldTag, reporter) =>
      this.noteASignInChange(provider, lifeSince, oldTag, reporter),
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

  private readonly heldQueue = new HeldQueue(() => this.deps, {
    paused: () => this.everythingPaused.paused,
    anEarlierPressIsUnsettled: (conversation, pressed) =>
      this.sendAndQueue.anEarlierPressIsUnsettled(conversation, pressed),
    aContinuationLetGo: (...args) => this.aContinuationLetGo(...args),
    aServiceBrief: (...args) => this.aServiceBrief(...args),
    compactBeforeTheNextInput: (...args) => this.compactBeforeTheNextInput(...args),
    flushQueued: (...args) => this.flushQueued(...args),
    givenBriefNoticeStillGoes: (...args) => this.givenBriefNoticeStillGoes(...args),
    howItsQuestionEnded: (...args) => this.howItsQuestionEnded(...args),
    limitAccountOf: (...args) => this.limitAccountOf(...args),
    originOf: (...args) => this.originOf(...args),
    providerFailureNoticeStillGoes: (...args) => this.providerFailureNoticeStillGoes(...args),
    publishOurs: (...args) => this.publishOurs(...args),
    publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
    rebuiltFromItsRow: (...args) => this.rebuiltFromItsRow(...args),
    retryAskRecording: (...args) => this.retryAskRecording(...args),
    somethingIsOnItsWayTo: (...args) => this.somethingIsOnItsWayTo(...args),
    stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
    theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
    theReachOfACallersWords: (...args) => this.theReachOfACallersWords(...args),
    theReachOfHeldWords: (...args) => this.theReachOfHeldWords(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatItsLimitHolds: (...args) => this.whatItsLimitHolds(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    whyItNoLongerGoes: (...args) => this.whyItNoLongerGoes(...args),
    wordsThisAppHolds: (...args) => this.wordsThisAppHolds(...args),
    acceptedWithoutReceipt: () => this.acceptedWithoutReceipt,
    arrivals: () => this.arrivals,
    caughtSendsAwaitingAStart: () => this.caughtSendsAwaitingAStart,
    deliveriesInFlight: () => this.deliveriesInFlight,
    deliveryWaitMs: () => this.deliveryWaitMs,
    heldAtAStop: () => this.heldAtAStop,
    launches: () => this.launches,
    now: () => this.now,
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    usageRefusedMail: () => this.usageRefusedMail,
  })

  private holdsQueued(session: HostedSession, queued: QueuedMessage): boolean {
    return this.heldQueue.holdsQueued(session, queued)
  }

  private takeQueued(session: HostedSession, queued: QueuedMessage): boolean {
    return this.heldQueue.takeQueued(session, queued)
  }

  private workSetsOffTo(session: HostedSession): { arrived: () => void } {
    return this.heldQueue.workSetsOffTo(session)
  }

  private somethingIsOnItsWayTo(session: HostedSession): boolean {
    return (this.deliveriesInFlight.get(session)?.size ?? 0) > 0 || session.flushing !== null
  }

  private idleEnoughToStop(conversation: string): boolean {
    return this.heldQueue.idleEnoughToStop(conversation)
  }

  private theWorkOnItsWayTo(session: HostedSession, giveUpAt: number): Promise<void> {
    return this.heldQueue.theWorkOnItsWayTo(session, giveUpAt)
  }

  private itTakesAMessageStraightIn(
    session: HostedSession,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
  ): boolean {
    return this.heldQueue.itTakesAMessageStraightIn(session, mode)
  }

  private flushQueued(session: HostedSession): void {
    if (this.everythingPaused.paused) return
    if (
      this.pendingAskRecording.has(session) &&
      (session.flushing !== null || !this.retryAskRecording(session, false))
    )
      return
    if (somethingRunnableIsHeld(session)) this.compactBeforeTheNextInput(session)
    if (session.explicitCompaction !== undefined) return
    if (session.compactionWhenIdle !== undefined && !aReplacementGoesFirst(session)) return
    const key = sessionSignInKey(session)
    const copy = this.homeCopies.get(session.provider)?.get(key)
    if (copy?.state === 'pending' && (copy.newerOnly !== true || copy.stillWanted !== undefined)) {
      void this.copyHomeWhenIdle(session.provider, key)
      if (this.homeCopyJobs.has(key)) return
    }
    // A reopen for the tools a person approved goes before anything held: what is held goes in as
    // the conversation starts again.
    if (
      (session.itsToolsMoved !== undefined || session.reopeningForItsTools === true) &&
      this.reopenWhenItsToolsMoved(session)
    ) {
      return
    }
    if (session.mailbox.length === 0 || session.flushing) return
    this.dropObsoleteReconciliationNotices(session)
    this.letGoOfAContinuationNotForThisLife(session)
    if (!somethingRunnableIsHeld(session)) return
    if (this.cutHoldsTheFirstBatch.has(session.id) && !session.mailbox.some(aPersonsOwn)) return
    const atItsLimit = this.itWaitsForItsLimit(session, false)
    // The host is deliberately putting a turn on this session right now, so the queue waits its
    // place in the order the user asked for. See {@link sendInterrupting}.
    if (session.holdingQueue) return
    if (session.handle.status() !== 'idle') return
    const itsQueueIsUnread = this.aCallersWordsWaitForItsQueue(session)
    if (atItsLimit && !session.mailbox.some(aPersonsOwn)) {
      this.reopenForWhatWaits(session)
      return
    }
    session.flushing = this.runFlush(session, atItsLimit || itsQueueIsUnread).then(
      (endedWhatItTookWithoutATurn) => {
        session.flushing = null
        this.stateMayHaveMoved(session.id)
        if (endedWhatItTookWithoutATurn) this.flushQueued(session)
        else this.reopenForWhatWaits(session)
      },
      (error: unknown) => {
        session.flushing = null
        this.stateMayHaveMoved(session.id)
        throw error
      },
    )
  }

  private endAHeldCommandThatCarriesFiles(
    session: HostedSession,
    queued: QueuedMessage,
    said: string,
  ): void {
    return this.heldQueue.endAHeldCommandThatCarriesFiles(session, queued, said)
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
        this.wakeTheLimitsCuts(provider)
        void this.noticeAMovedSignIn(provider)
      },
      Math.max(0, at - now),
    )
    timer.unref?.()
    this.theResets.set(provider, { at, timer })
  }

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

  private aSignInChanged(
    provider: Provider,
    lifeSince: number,
    oldTag: string | null,
    reporter: string,
  ): void {
    if (this.noteASignInChange(provider, lifeSince, oldTag, reporter)) {
      this.whatWaitedForTheSignInBeforeGoes(provider)
    }
  }

  private noteASignInChange(
    provider: Provider,
    lifeSince: number,
    oldTag: string | null,
    reporter: string,
  ): boolean {
    this.deps.limitsReader?.signInChanged()
    const onTheSignIn = providerDescriptor(provider).signIn.changeReaches === 'lives-on-the-sign-in'
    if (onTheSignIn) {
      // A sign-in every profile shares moves the reporter and the lives on the account it named,
      // wherever they are, that began strictly before it: two lives begun at one clock reading are
      // not ordered. A later one, or one on a key or an account nobody can name, is left to its own
      // check, and no moment for the whole provider is set.
      for (const { session } of this.slots.values()) {
        if (
          oldTag !== null &&
          session?.provider === provider &&
          this.theProgramLoginReaches(session) &&
          session.handle.signInTag?.() === oldTag &&
          (session.id === reporter || session.lifeSince < lifeSince)
        ) {
          session.runsOnAnOlderLogin = true
        }
      }
    } else {
      // Lives that began no later than the reporter used the previous login. Later lives can match
      // a confirmed native account tag. Claude has no tag, so its later lives are marked only by
      // their own turn gate when they next send (assertSignInCurrent).
      const olderLogins = new Set<string>()
      for (const { session } of this.slots.values()) {
        if (
          session?.provider === provider &&
          this.theProgramLoginReaches(session) &&
          session.lifeSince <= lifeSince
        ) {
          session.runsOnAnOlderLogin = true
          const tag = session.handle.signInTag?.() ?? null
          if (tag !== null) olderLogins.add(tag)
        }
      }
      for (const { session } of this.slots.values()) {
        if (
          session?.provider === provider &&
          this.theProgramLoginReaches(session) &&
          olderLogins.has(session.handle.signInTag?.() ?? '')
        ) {
          session.runsOnAnOlderLogin = true
        }
      }
    }
    const changed = [...this.slots.values()].flatMap(({ session }) =>
      session?.provider === provider &&
      this.theProgramLoginReaches(session) &&
      session.runsOnAnOlderLogin === true
        ? [session.id]
        : [],
    )
    this.providerLimitEpoch++
    this.providerLimitFacts.signInChanged(changed)
    for (const [id, waiting] of this.usageRefusedMail) {
      if (waiting.provider !== provider) continue
      const old = this.slots.get(id)?.session
      // A stopped conversation has no account tag to match, yet nothing else starts it for mail that
      // only a release sends: a sign-in change after its life began sends it, whichever sign-in is shared.
      if (old == null ? waiting.lifeSince > lifeSince : !changed.includes(id)) continue
      if (this.releaseUsageRefusedMail(id, () => true))
        queueMicrotask(() => this.deliverReleasedUsageMail(id))
    }
    this.publishProviderLimitFactsSoon()
    if (onTheSignIn) return false
    const noted = this.signInChangedAt.get(provider)
    if (noted !== undefined && lifeSince < noted) return false
    this.signInChangedAt.set(provider, this.now())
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

  private whatWaitedForTheSignInBeforeGoes(provider: Provider): void {
    if (this.theResets.has(provider)) this.lookAtTheLimitAgain(provider)
  }

  private async noticeAMovedSignIn(provider: Provider): Promise<void> {
    if (this.launches.closed) return
    const noted = this.signInChangedAt.get(provider)
    let oldest: HostedSession | null = null
    for (const slot of this.slots.values()) {
      const session = slot.session
      if (session === null || session.provider !== provider) continue
      if (!this.theProgramLoginReaches(session)) continue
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

  private settleUsageRefusableInput(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
    at: number,
  ): void {
    const input = session.usageRefusableInput ?? []
    delete session.usageRefusableInput
    if (event.state === 'failed' && event.limit !== undefined && event.limit.resetsAt == null) {
      if (input.length === 0) return
      const account = this.limitAccountOf(session.id, at)
      for (const message of input) {
        if (
          aPersonsOwn(message) ||
          message.moveHandoverStarted ||
          message.authorship.appNotice === 'a-turn-the-app-cut'
        )
          continue
        const retry: QueuedMessage = {
          ...message,
          id: newQueuedMessageId(),
          since: at,
          retryAfterUsageRefusal: { account, at },
        }
        this.publishOurs(session, rowOfHeldMessage(retry))
        session.mailbox.push(retry)
        this.usageRefusedMail.set(session.id, {
          provider: session.provider,
          profileId: session.profileId,
          lifeSince: session.lifeSince,
        })
      }
      if (this.usageRefusedMail.has(session.id)) this.publishStateIfChanged(session)
      return
    }
    if (
      event.state !== 'completed' ||
      event.wordOf === 'this-app' ||
      this.usageRefusedMail.size === 0 ||
      this.readsAnOlderLogin(session)
    )
      return
    const account = this.limitAccountOf(session.id, at)
    for (const [id, waiting] of this.usageRefusedMail) {
      if (waiting.provider !== session.provider) continue
      const released = this.releaseUsageRefusedMail(
        id,
        (retry) =>
          at >= retry.at && (id === session.id || (account !== null && retry.account === account)),
      )
      if (released && id !== session.id) this.deliverReleasedUsageMail(id)
    }
  }

  private releaseUsageRefusedMail(
    sessionId: string,
    canGo: (retry: NonNullable<QueuedMessage['retryAfterUsageRefusal']>) => boolean,
  ): boolean {
    let released = false
    let stillHeld = false
    const messages =
      this.slots.get(sessionId)?.session?.mailbox ?? this.heldAtAStop.get(sessionId) ?? []
    for (const message of messages) {
      const retry = message.retryAfterUsageRefusal
      if (retry === undefined) continue
      if (canGo(retry)) {
        delete message.retryAfterUsageRefusal
        released = true
      } else stillHeld = true
    }
    if (!stillHeld) this.usageRefusedMail.delete(sessionId)
    return released
  }

  private deliverReleasedUsageMail(sessionId: string): void {
    const session = this.slots.get(sessionId)?.session
    if (session == null) void this.finalizeAndArchive.startToSendWhatItHeld(sessionId, null)
    else this.flushQueued(session)
  }

  private letWhatWaitsGo(provider: Provider): void {
    return this.heldQueue.letWhatWaitsGo(provider)
  }

  private whyItWaitsForItsLimit(sessionId: string, behindAPerson = false): string | null {
    return this.heldQueue.whyItWaitsForItsLimit(sessionId, behindAPerson)
  }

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
      ? `It goes sooner if ${name} takes work again first: at once when ${name} says that limit has cleared, or when this app finds the ${name} sign-in changed under a ${name} conversation running here that started on the sign-in before; and ${turn}. If the sign-in was only renewed or is also at a limit, the app may try sending; if it does, that turn is refused.`
      : `It goes sooner if ${name} takes work again first: ${turn}.`
    return `${name}’s usage limit is reached, so it waits until the limit resets, at ${at}. ${sooner}`
  }

  private theTurnItTakes(session: HostedSession, onlyAPersons = false): readonly QueuedMessage[] {
    return this.heldQueue.theTurnItTakes(session, onlyAPersons)
  }

  private itJoinsWhatWaits(session: HostedSession, text: string, from: TurnOrigin | null): boolean {
    return this.heldQueue.itJoinsWhatWaits(session, text, from)
  }

  private aCallersWordsNoLongerGoStraightIn(sessionId: string, by: Caller): boolean {
    return this.heldQueue.aCallersWordsNoLongerGoStraightIn(sessionId, by)
  }

  private aCallersWordsGoNow(session: HostedSession, queued: QueuedMessage): boolean {
    return this.heldQueue.aCallersWordsGoNow(session, queued)
  }

  private readyToGo(
    session: HostedSession,
    queued: QueuedMessage,
  ): Promise<{ readonly paths: HandedPath[] } | null> {
    return this.heldQueue.readyToGo(session, queued)
  }

  private async runFlush(session: HostedSession, onlyAPersons = false): Promise<boolean> {
    const took = this.theTurnItTakes(session, onlyAPersons)
    if (took.length === 0) return false
    const checked = await Promise.all(took.map((queued) => this.readyToGo(session, queued)))
    let going = took.flatMap((queued, at) => {
      const handed = checked[at] ?? null
      return handed !== null && this.holdsQueued(session, queued) ? [{ queued, handed }] : []
    })
    if (going.length === 0) return true
    let sending: readonly OneMessageOfATurn[] = []
    let usageRefusableInput: readonly QueuedMessage[] | undefined
    const personalWorkTurnBefore = session.personalWorkTurn
    let personalHandover: number | undefined
    let moveHandoff: object | undefined
    let askAttempt: RecordedAskAttempt | undefined
    let handover: ProviderHandover
    try {
      const [only] = going
      await this.assertCanTakeTurn(session, 'send', {
        text: going.map(({ queued }) => queued.text).join('\n\n'),
        attached: going.reduce((all, { handed }) => all + handed.paths.length, 0),
        from: going.length === 1 && only !== undefined ? (only.queued.origin ?? null) : null,
      })
      if (this.everythingPaused.paused) return false
      this.dropObsoleteReconciliationNotices(session)
      this.letGoOfAContinuationNotForThisLife(session)
      going = going.filter(({ queued }) => this.holdsQueued(session, queued))
      if (going.length === 0) return true
      const someWait = going.some(
        ({ queued }) => this.theReachOfHeldWords(session.id, queued) === 'unknown',
      )
      going = going.filter(
        ({ queued }) =>
          this.aCallersWordsGoNow(session, queued) && (!someWait || aPersonsOwn(queued)),
      )
      if (going.length === 0) return true
      const pieces = going.some(({ queued }) => queued.piece !== undefined)
        ? this.deps.store.piecesOwnedBy(session.id)
        : []
      sending = going.map(({ queued, handed }) => {
        const now =
          queued.piece === undefined ? undefined : pieces.find((one) => one.piece === queued.piece)
        let words = queued.text
        if (now !== undefined && queued.rebrief !== true) words = now.brief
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
        usageRefusableInput = sending.map(({ queued }) => queued)
        session.usageRefusableInput = usageRefusableInput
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
                one.queued.interrupting,
              )
            : this.handTogetherToProvider(session, sending)
        await handover.accepted
      } finally {
        session.handingOver = []
      }
    } catch (error) {
      if (session.usageRefusableInput === usageRefusableInput) delete session.usageRefusableInput
      this.settleUnacceptedAsk(session, askAttempt, error)
      if (error instanceof TurnInProgress && session.personalHandover === personalHandover)
        session.personalWorkTurn = personalWorkTurnBefore
      if (session.moveRequestHandoff === moveHandoff) session.moveRequestRowPending = false
      // An opaque handoff may have reached the provider. A move never retries that attempt.
      for (const { queued } of sending) {
        if (queued.moveHandoverStarted) this.takeQueued(session, queued)
      }
      const still = going.filter(({ queued }) => this.holdsQueued(session, queued))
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
      return false
    }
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
    const recorded = (): false => {
      if (askReceipt === undefined) handover.noteInputRecorded?.()
      return false
    }
    const askedForTheStop = went.some((one) => one.queued.interrupting !== undefined)
    if (went.length > 1) {
      this.publishOurs(
        session,
        {
          type: 'user_turn',
          ...(askAttempt === undefined ? {} : { askHandoffAttempt: askAttempt.reference }),
          humanInitiated: went.some((one) => one.queued.authorship.humanInitiated === true),
          text: went.map(({ words }) => words).join('\n\n'),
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
        text: words,
        ...(handed.paths.length > 0 ? { attachments: handed.paths } : {}),
        ...queued.authorship,
        ...this.originalAskPart(queued),
        ...(queued.piece === undefined || queued.label === undefined
          ? {}
          : { piece: queued.piece, label: queued.label }),
        ...(queued.drives === undefined ? {} : { drives: queued.drives }),
        ...(askedForTheStop ? { askedForTheStop } : {}),
      },
      undefined,
      moveHandoff,
      personalHandover,
      askReceipt,
    )
    return recorded()
  }

  private handOnWhatItHeld(session: HostedSession): void {
    return this.heldQueue.handOnWhatItHeld(session)
  }

  private putBackWhatWaitedForThisStart(session: HostedSession): void {
    return this.heldQueue.putBackWhatWaitedForThisStart(session)
  }

  private whyItNoLongerGoes(
    sessionId: string,
    queued: QueuedMessage,
  ): { readonly reason: 'retracted' | 'abandoned'; readonly detail: string } | null {
    return this.heldQueue.whyItNoLongerGoes(sessionId, queued)
  }

  private readonly movesAndAnswers = new MovesAndAnswers(() => this.deps, {
    aPersonsWindowTakesIt: (...args) => this.aPersonsWindowTakesIt(...args),
    appendInTheTransaction: (...args) => this.appendInTheTransaction(...args),
    assertCanTakeTurn: (...args) => this.assertCanTakeTurn(...args),
    deliverAnswer: (...args) => this.deliverAnswer(...args),
    deliverWhenItRuns: (...args) => this.deliverWhenItRuns(...args),
    emitOurs: (...args) => this.emitOurs(...args),
    flushQueued: (...args) => this.flushQueued(...args),
    itStoppedUnder: (...args) => this.itStoppedUnder(...args),
    nameByItsWork: (...args) => this.nameByItsWork(...args),
    originOf: (...args) => this.originOf(...args),
    publishArchiveRestoration: (...args) => this.publishArchiveRestoration(...args),
    publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
    requireToMessage: (...args) => this.requireToMessage(...args),
    runsNow: (...args) => this.runsNow(...args),
    settleBeforeUse: (...args) => this.settleBeforeUse(...args),
    showTheWindowsLookingAt: (...args) => this.showTheWindowsLookingAt(...args),
    showWhatIsDown: (...args) => this.showWhatIsDown(...args),
    stateOf: (...args) => this.stateOf(...args),
    theOneInItsPlace: (...args) => this.theOneInItsPlace(...args),
    theWordsOf: (...args) => this.theWordsOf(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    workThatNames: (...args) => this.workThatNames(...args),
    writeRecord: (...args) => this.writeRecord(...args),
    answeredInThisRun: () => this.answeredInThisRun,
    archived: () => this.archived,
    finalizeAndArchive: () => this.finalizeAndArchive,
    movedRequests: () => this.movedRequests,
    now: () => this.now,
    offersClosedWithTheReply: () => this.offersClosedWithTheReply,
    profileOf: () => this.profileOf,
    providerAnswers: () => this.providerAnswers,
    settingAside: () => this.settingAside,
    slots: () => this.slots,
    startupRepairs: () => this.startupRepairs,
  })

  private howItsQuestionEnded(
    asker: string,
    requestId: string,
  ): Exclude<RequestState, 'open'> | null {
    return this.movesAndAnswers.howItsQuestionEnded(asker, requestId)
  }

  private rebuiltFromItsRow(row: WaitingMessage): QueuedMessage {
    return this.movesAndAnswers.rebuiltFromItsRow(row)
  }

  private waitForIdle(session: HostedSession): Promise<void> {
    return this.movesAndAnswers.waitForIdle(session)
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
    return this.movesAndAnswers.respondPermission(sessionId, requestId, decision, by)
  }

  /** When the provider raised the card it now waits on under this id, if it waits on one. */
  openCardAt(sessionId: string, requestId: string): number | undefined {
    return this.slots.get(sessionId)?.session?.openCards.get(requestId)?.at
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
    return this.movesAndAnswers.readLink(parsed)
  }

  private closeOffersForRecordedHandoff(session: HostedSession, handoff?: object): void {
    return this.movesAndAnswers.closeOffersForRecordedHandoff(session, handoff)
  }

  private closeMoveOffersForReply(session: HostedSession, by: Caller): void {
    return this.movesAndAnswers.closeMoveOffersForReply(session, by)
  }

  private forgetTheMoveHandoff(session: HostedSession, by: Caller): void {
    return this.movesAndAnswers.forgetTheMoveHandoff(session, by)
  }

  decideMoveRequest(input: DecideMoveRequestInput, by: Caller): Promise<MoveRequestAck> {
    return this.movesAndAnswers.decideMoveRequest(input, by)
  }

  respondUserInput(
    sessionId: string,
    requestId: string,
    response: UserInputResponse,
    by: Caller,
  ): Promise<ProviderAnswerAck> {
    return this.movesAndAnswers.respondUserInput(sessionId, requestId, response, by)
  }

  private aPersonAnswersAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    asked: TheWordsOfAQuestion,
    response: UserInputResponse,
    by: Caller,
  ): Promise<AnswerAck> {
    return this.movesAndAnswers.aPersonAnswersAQuestionThisAppAsked(
      askedBy,
      requestId,
      asked,
      response,
      by,
    )
  }

  private decideAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    outcome: 'answered' | 'rejected',
    by: Caller,
    move?: MoveOffer,
  ): Promise<boolean> {
    return this.movesAndAnswers.decideAQuestionThisAppAsked(askedBy, requestId, outcome, by, move)
  }

  private recordPlanPhase(session: HostedSession): void {
    return this.providerAnswers.recordPlanPhase(session)
  }

  interrupt(sessionId: string, by: Caller): Promise<void> {
    return this.stopAsks.interrupt(sessionId, by)
  }

  /** The person's pause over every conversation ({@link EverythingPaused}). */
  pause(act: PauseAct, by: Caller): Promise<boolean> {
    return this.everythingPaused.act(act, by)
  }

  private readonly everythingPaused = new EverythingPaused(() => this.deps.pause ?? NOT_KEPT, {
    slots: () => this.slots,
    heldAtAStop: () => this.heldAtAStop.keys(),
    interrupt: (id, by) => {
      this.noteUserCommand(id, 'interrupted', by)
      return this.interrupt(id, by)
    },
    close: (id, by) => {
      this.noteUserCommand(id, 'closed', by)
      return this.close(id, by)
    },
    release: (id) => this.deliverReleasedUsageMail(id),
    compactBeforeTheNextInput: (session) => this.compactBeforeTheNextInput(session),
    endProviderReads: () => this.launches.endWhatNoConversationHolds(),
  })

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
    paused: () => this.everythingPaused.paused,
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
      // The provider already took the notice, even if its receipt cannot be saved.
      session.noticesForItsNextInput.splice(index, 1)
      try {
        this.publishOurs(session, {
          type: 'message_unqueued',
          messageId: notice.id,
          reason: 'sent',
          text: notice.text,
          ...notice.authorship,
        })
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
    forgetTheUsageOfALogin: (provider, changedKey) =>
      this.usageReadings.forgetTheUsageOfALogin(provider, changedKey),
    publishProviderLimitFactsSoon: () => this.publishProviderLimitFactsSoon(),
    letTheWakeUpsWaitingForItsKeyGo: (id) => this.letTheWakeUpsWaitingForItsKeyGo(id),
    connectionFor: (provider, connectionId) => this.deps.door.chosen(provider, connectionId),
    logAuthDiagnostic: (verb, provider, error) => this.logAuthDiagnostic(verb, provider, error),
    rememberHomeLaunch: (provider, profileId, launch) =>
      this.rememberHomeLaunch(provider, profileId, launch),
    readsAnOlderLogin: (session) => this.readsAnOlderLogin(session),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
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

  apiKeyStatus(provider: Provider, connectionId?: string): Promise<ApiKeyStatus> {
    return this.providerCredentials.apiKeyStatus(provider, connectionId)
  }

  private noteWhatATurnSaysOfTheKey(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void {
    return this.providerCredentials.noteWhatATurnSaysOfTheKey(session, event)
  }

  private readonly modelLink: ModelLink

  /**
   * Run once at startup. A send or reopen of a conversation with no model waits for it
   * ({@link afterTheModelLink}); everything else runs while it reads.
   */
  linkOlderConversations(logModelLink: (message: string) => void = () => {}): Promise<void> {
    this.providerCredentials.linkOlderConversations()
    return this.modelLink.link(logModelLink)
  }

  /** What a conversation with no model yet waits for before it is started or asked for a pair. */
  afterTheModelLink(conversation: string): Promise<void> | null {
    return this.modelLink.after(conversation)
  }

  setApiKey(provider: Provider, key: string, connectionId?: string): Promise<ApiKeyChanged> {
    return this.providerCredentials.setApiKey(provider, key, connectionId)
  }

  removeApiKey(provider: Provider, connectionId?: string): Promise<ApiKeyChanged> {
    return this.providerCredentials.removeApiKey(provider, connectionId)
  }

  checkApiKey(provider: Provider, connectionId?: string): Promise<ApiKeyCheck> {
    return this.providerCredentials.checkApiKey(provider, connectionId)
  }

  addProviderConnection(input: {
    provider: Provider
    name: string
    key: string
  }): Promise<AddedProviderConnection> {
    return this.providerCredentials.addConnection(input)
  }

  addServerConnection(input: { provider: Provider; name: string; host: string }): ConnectionView {
    return this.providerCredentials.addServer(input)
  }

  removeProviderConnection(input: { provider: Provider; connectionId: string }): Promise<void> {
    return this.providerCredentials.removeConnection(input)
  }

  providerVersions(
    connection?: ProviderConnection,
  ): Promise<Readonly<Record<Provider, ProviderVersion>>> {
    return this.providerCredentials.providerVersions(connection)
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

  private providerLoginChanged(provider: Provider, profileId?: string, changedKey?: string): void {
    return this.providerCredentials.providerLoginChanged(provider, profileId, changedKey)
  }

  /** Whether a change of the program's own login reaches what this life runs on. */
  private theProgramLoginReaches(session: HostedSession): boolean {
    return this.deps.door.reachedByTheProgramLogin(session.provider).has(session.connection.id)
  }

  providerSetupCompleted(provider: Provider, kind: 'install' | 'signIn' = 'signIn'): void {
    return this.providerCredentials.providerSetupCompleted(provider, kind)
  }

  private readsAnOlderLogin(session: HostedSession): boolean {
    return session.runsOnAnOlderLogin === true || session.itsSignInMovedOn === true
  }

  private doubtTheUsage(provider: Provider): void {
    return this.usageReadings.doubtTheUsage(provider)
  }

  private forgetTheUsage(provider: Provider, connections?: ReadonlySet<string | null>): void {
    return this.usageReadings.forgetTheUsage(provider, connections)
  }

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

  checkProviderAuth(
    provider: Provider,
    profileId: string,
    probe = false,
    connectionId?: string,
  ): Promise<AuthState> {
    return this.providerCredentials.checkProviderAuth(provider, profileId, probe, connectionId)
  }

  private readonly homeCopies = new Map<
    Provider,
    Map<
      string,
      ProviderHomesReprovision['profiles'][number] & {
        connection?: ProviderConnection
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
  private readonly homeLaunches = new Map<Launch, { key: string; uncertain?: boolean }>()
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
    profiles: (provider) => this.profiles(provider),
    aTurnRunsIn: (session) => this.aTurnRunsIn(session),
    whatAReopenWaitsFor: (session) => this.whatAReopenWaitsFor(session),
    close: (sessionId, by) => this.close(sessionId, by),
    keptStopped: (sessionId) => this.keptStopped(sessionId),
    resumeSession: (sessionId, sink, launchKey, because, page) =>
      this.resumeSession(sessionId, sink, launchKey, because, page),
    providerLoginChanged: (provider, profileId) => this.providerLoginChanged(provider, profileId),
    forgetModels: (provider, connectionId) => this.forgetModels(provider, connectionId),
    runSignIn: (admitted, provider, profileId, key, connection) =>
      this.runSignIn(admitted, provider, profileId, key, connection),
  })

  private rememberHomeLaunch(provider: Provider, profileId: string, launch: Launch): void {
    return this.homeLaunchesAndSignIns.rememberHomeLaunch(provider, profileId, launch)
  }

  private queueANewerHomeCopy(
    provider: Provider,
    profileId: string,
    /** A real-401 requester may replace a refused copy once siblings are idle. */
    stillWanted: (() => boolean) | undefined,
    connection: ProviderConnection,
  ): boolean {
    return this.homeLaunchesAndSignIns.queueANewerHomeCopy(
      provider,
      profileId,
      stillWanted,
      connection,
    )
  }

  reprovisionProviderHomes(
    provider: Provider,
    statusOnly = false,
  ): Promise<ProviderHomesReprovision> {
    return this.homeLaunchesAndSignIns.reprovisionProviderHomes(provider, statusOnly)
  }

  private copyHomeWhenIdle(provider: Provider, key: string): Promise<void> {
    return this.homeLaunchesAndSignIns.copyHomeWhenIdle(provider, key)
  }

  reprovisionProviderAuth(
    provider: Provider,
    profileId: string,
    newerOnly?: true,
    stillWanted?: () => boolean,
    connectionId?: string,
  ): Promise<ReprovisionOutcome> {
    return this.homeLaunchesAndSignIns.reprovisionProviderAuth(
      provider,
      profileId,
      newerOnly,
      stillWanted,
      connectionId,
    )
  }

  private startedAfterARefusedCopy(
    provider: Provider,
    profileId: string | null,
    launch: () => Promise<SessionHandle>,
    stillWanted: () => boolean,
    connection: ProviderConnection,
  ): Promise<SessionHandle> {
    return this.homeLaunchesAndSignIns.startedAfterARefusedCopy(
      provider,
      profileId,
      launch,
      stillWanted,
      connection,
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
    connection: ProviderConnection,
  ): Promise<boolean> {
    return this.homeLaunchesAndSignIns.replaceARefusedCopy(
      provider,
      profileId,
      refused,
      copy,
      stillWanted,
      connection,
    )
  }

  signInProvider(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ProviderSignInResult> {
    return this.homeLaunchesAndSignIns.signInProvider(provider, profileId, connectionId)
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
    forgetModels: (provider, connectionId) => this.forgetModels(provider, connectionId),
    nonPersonStopRefusal: (session, by) => this.nonPersonStopRefusal(session, by),
    refusedLoginOfProfile: (provider, profileId) => this.refusedLoginOfProfile(provider, profileId),
    runFinalize: (session, ending) => this.runFinalize(session, ending),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    theWorldMoved: (what) => this.theWorldMoved(what),
    settledWithin: (promise, ms) => settledWithin(promise, ms),
  })

  private runSignIn(
    admitted: AdmittedSignIn,
    provider: Provider,
    profileId: string,
    key: string,
    connection: ProviderConnection,
  ): Promise<ProviderSignInResult> {
    return this.teardown.runSignIn(admitted, provider, profileId, key, connection)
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
    quitRecorded: () => this.quitRecorded,
    paused: () => this.everythingPaused.paused,
    aServiceMayTakeItsNext: (conversation) => this.aServiceMayTakeItsNext(conversation),
    tellAskersTheirAnswererWasArchived: (answerers) =>
      this.tellAskersTheirAnswererWasArchived(answerers),
    tellWhoeverGaveTheWork: (holder) => this.tellWhoeverGaveTheWork(holder),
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
    copyHomeWhenIdle: (provider, key) => this.copyHomeWhenIdle(provider, key),
    ensureRunning: (sessionId, window) => this.ensureRunning(sessionId, window),
    forgetItsWakeUp: (conversation) => this.forgetItsWakeUp(conversation),
    handOnWhatItHeld: (session) => this.handOnWhatItHeld(session),
    hasRunnableMessagesWaitingIn: (sessionId) => {
      const accepted = this.acceptedWithoutReceipt.get(sessionId)
      return this.deps.store
        .messagesWaitingIn(sessionId)
        .some((row) => !accepted?.has(row.messageId) && isRunnableHeldMessage(row))
    },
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
    emitOurs: (session, message) => this.emitOurs(session, message),
    showTheWindowsLookingAt: (sessionId, message) =>
      this.showTheWindowsLookingAt(sessionId, message),
  })

  private readonly deleteAndArchive = new DeleteAndArchive(() => this.deps, {
    providerHomeFor: (row) => this.providerHomeFor(row),
    aTakeBackReady: (...args) => this.aTakeBackReady(...args),
    afterTheTakeBackIsDown: (...args) => this.afterTheTakeBackIsDown(...args),
    forgetTheConversations: (...args) => this.forgetTheConversations(...args),
    markNormalPoolsRemoving: (...args) => this.markNormalPoolsRemoving(...args),
    moveTheListing: (...args) => this.moveTheListing(...args),
    moveThePersons: (...args) => this.moveThePersons(...args),
    normalPoolsInTree: (...args) => this.normalPoolsInTree(...args),
    pieceNamed: (...args) => this.pieceNamed(...args),
    settleBeforeUse: (...args) => this.settleBeforeUse(...args),
    settlePieceBeforeUse: (...args) => this.settlePieceBeforeUse(...args),
    settledForAPersonsWrite: (...args) => this.settledForAPersonsWrite(...args),
    stopTheTree: (...args) => this.stopTheTree(...args),
    takeBackWhatALaterFactMadeFalse: (...args) => this.takeBackWhatALaterFactMadeFalse(...args),
    takeTheProfileExecution: (...args) => this.takeTheProfileExecution(...args),
    tellItsGiverThePieceEnded: (...args) => this.tellItsGiverThePieceEnded(...args),
    tellOfTheTakeBack: (...args) => this.tellOfTheTakeBack(...args),
    theServiceConversationIs: (...args) => this.theServiceConversationIs(...args),
    theServiceOf: (...args) => this.theServiceOf(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    writeTheTakeBack: (...args) => this.writeTheTakeBack(...args),
    aTurnWentIn: () => this.aTurnWentIn,
    archived: () => this.archived,
    finalizeAndArchive: () => this.finalizeAndArchive,
    ledgerWrites: () => this.ledgerWrites,
    libraryImport: () => this.libraryImport,
    linkAnswers: () => this.linkAnswers,
    recordDeletions: () => this.recordDeletions,
    settingAside: () => this.settingAside,
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    startupRepairs: () => this.startupRepairs,
  })

  private aLaunchThatWroteNothing(session: HostedSession, ending: SessionEnding): string | null {
    return this.deleteAndArchive.aLaunchThatWroteNothing(session, ending)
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

  private stopTheTree(tree: readonly string[]): Promise<void> {
    return this.finalizeAndArchive.stopTheTree(tree)
  }

  deleteVerdict(sessionId: string): DeleteVerdict {
    return this.deleteAndArchive.deleteVerdict(sessionId)
  }

  deleteConversation(
    sessionId: string,
    ticked: readonly string[],
    by: Caller,
  ): Promise<DeleteOutcome> {
    return this.deleteAndArchive.deleteConversation(sessionId, ticked, by)
  }

  private readonly recordDeletions = new Map<Promise<DeleteOutcome>, () => void>()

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

  resumableSessions(): ResumableSessionInfo[] {
    return this.theListing().resumable
  }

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
      connectionId: this.deps.store.connectionOf(session.sessionId),
      ...(reportedModel === null
        ? {}
        : {
            reported: {
              model: reportedModel,
              ...(reportedEffort === null ? {} : { effort: reportedEffort }),
            },
          }),
      child: libraryChild(session.child ?? undefined),
      running: this.runningStateOf(session.sessionId),
      ...this.workerFields(session.sessionId),
      state: stateOf(session.sessionId),
      ...this.providerBlockDisclosure(session.sessionId, session.provider),
      ...itsWork(session.sessionId),
    }))
  }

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
            namingTaskStatus: namingTaskStatus.slice(0, headOf(namingTaskStatus, PREVIEW_CHARS)),
          }),
    }
    if (waitingOnPurpose === null) return work
    const [piece] = composeWhatEachPieceIsWaitingOn([waitingOnPurpose], waiting)
    const line = waitingOnPurpose.statusLine
    if (piece?.state !== waitingOnPurpose.state || line === null) return work
    return {
      ...work,
      waitingOnPurpose: {
        label: waitingOnPurpose.label,
        status: line.text.slice(0, headOf(line.text, PREVIEW_CHARS)),
        ...(line.on === undefined ? {} : { on: line.on }),
        ...this.theAgentAWaitIsOn(line.on, conversation, line.by),
      },
    }
  }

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

  readCommandOutput(
    sessionId: string,
    toolCallId: string,
  ): CommandTail | null | Promise<CommandTail | null> {
    return this.listingReads.readCommandOutput(sessionId, toolCallId)
  }

  readToolAnswer(
    sessionId: string,
    toolCallId: string,
  ): ToolAnswer | null | Promise<ToolAnswer | null> {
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
   * Whether a conversation's program runs on a server: the connection it is live on, else the one
   * recorded for it. What it keeps in folders is then on that machine, not on this Mac's disk.
   */
  private runsOnAServer(sessionId: string): boolean {
    const live = this.slots.get(sessionId)?.session?.connection
    if (live !== undefined) return onAServer(live)
    if (recordedServerLaunch(this.deps.store, sessionId)) return true
    const id = this.deps.store.connectionOf(sessionId)
    const provider = this.theProviderOfConversation(sessionId)
    return onAServer(
      this.deps.door.recorded().find((one) => one.id === id) ??
        (id === null || provider === null ? undefined : this.deps.door.removed(provider, id)),
    )
  }

  /** Where this Mac keeps the provider home of a conversation, or `null` for one on a server. */
  private providerHomeFor(
    session: Pick<ResumableSession, 'sessionId' | 'adoptedAt' | 'profileId' | 'provider'>,
  ): string | null {
    if (this.runsOnAServer(session.sessionId)) return null
    if (session.adoptedAt !== null && session.profileId === null) {
      return userProviderHomePath(session.provider)
    }
    const profileId = session.profileId ?? DEFAULT_PROFILE_ID
    return this.deps.providerHomePath(session.provider, profileId)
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
    modelList: (...args) => this.modelList(...args),
    slots: () => this.slots,
    theProviderOfConversation: (conversation) => this.theProviderOfConversation(conversation),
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

  targetHistory(
    sessionId: string,
    target: import('../../shared/transcript-target').TranscriptTarget,
  ): Promise<HistoryWindow | null> {
    return this.conversationInspection.targetHistory(sessionId, target)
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

  updateProviderConnection(input: UpdateProviderConnectionInput): Promise<ProviderConnection> {
    return this.providerCredentials.updateConnection(input)
  }
  providerCatalogue(): ReturnType<typeof registeredProviderCatalogue> {
    return this.agentBookAndModels.providerCatalogue()
  }

  connectionReads() {
    return this.deps.door.connections
  }
  providerConnections(): readonly ProviderConnection[] {
    return this.agentBookAndModels.providerConnections()
  }

  profiles(provider?: Provider): string[] {
    return this.agentBookAndModels.profiles(provider)
  }

  checkCwd(path: string, connectionId?: string): CwdVerdict {
    return this.agentBookAndModels.checkCwd(path, connectionId)
  }

  createAgent(said: NewAgent, by?: Caller): Promise<AgentIdentity> {
    return this.agentBookAndModels.createAgent(said, by)
  }

  createAgentFor(
    me: string,
    said: NewAgent,
    by: Caller,
    itsOwnRules: string | null,
  ): Promise<CreateAgentOutcome> {
    return this.agentBookAndModels.createAgentFor(me, said, by, itsOwnRules)
  }

  private connectionChoices(connections = this.connectionReads().list()): readonly string[] {
    return connections.map((one) => `${one.name} (${one.id}), ${PROVIDER_NAME[one.provider]}`)
  }

  private async launchChoicesForGive() {
    const connections = this.connectionReads().list()
    const lists = await Promise.all(
      connections.map(async ({ id, name, provider, status }) => {
        const label = `${name} (${id})`
        if (status.state === 'absent' || status.state === 'stale') {
          return { problem: `The model list is unavailable for ${label}.` }
        }
        const list = await this.modelCatalogues.listForRefusal(provider, id)
        if (list.notAsked === null) {
          return { models: `${label}: ${list.rows.map((row) => row.id).join(', ') || 'none'}` }
        }
        return {
          problem:
            list.notAsked.reason === 'refused' && list.notAsked.tooSlow
              ? `The model list could not be read in time for ${label}.`
              : `The model list is unavailable for ${label}.`,
        }
      }),
    )
    return {
      connections: this.connectionChoices(connections),
      models: lists.flatMap(({ models }) => (models === undefined ? [] : [models])),
      modelListProblems:
        connections.length === 0
          ? ['Model lists are unavailable.']
          : lists.flatMap(({ problem }) => (problem === undefined ? [] : [problem])),
    }
  }

  private modelChoices(connectionId?: string): readonly string[] {
    const provider = this.deps.door.recorded().find((one) => one.id === connectionId)?.provider
    return Object.entries(this.modelCatalogues.theListsAsLastRead(provider, connectionId)).map(
      ([provider, rows]) =>
        `${PROVIDER_NAME[provider as Provider]}: ${rows.map((row) => row.id).join(', ') || 'none'}`,
    )
  }

  /** What creating an agent writes, as awaited commands; the store is read when used. */
  private readonly creationBook: AgentCreationBook = asyncAgentCreationBook(() => this.deps.store)

  private readonly agentCreation: AgentCreation = new AgentCreation({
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
    serviceConnection: (id, fallback) => {
      const provider = this.deps.door.recorded().find((one) => one.id === id)?.provider ?? null
      return this.agentBookAndModels.theConnectionNamed(id, provider, fallback)
    },
    connectionChoices: () => this.connectionChoices(),
    modelChoices: (connectionId) => this.modelChoices(connectionId),
    recordServiceConversation: (created, start) =>
      this.recordTheServiceConversation(
        created.slug,
        start.connection.provider,
        true,
        start.connection.id,
        start,
      ),
    removeAgent: (profile) => this.removeAgent(profile),
    theProviderOfConversation: (conversation) => this.theProviderOfConversation(conversation),
    rulesAuthor: (me, by) => this.rulesAuthor(me, by),
    theWorldMoved: (what) => this.theWorldMoved(what),
    now: () => this.now(),
  })

  private agentToolsForSession(sessionId: string): AgentToolset {
    return agentToolsFor(
      this,
      sessionId,
      this.theListsAsLastRead(sessionId),
      this.theConnectionsAgentsCanUse(),
    )
  }

  theConnectionsAgentsCanUse(): string {
    return this.agentBookAndModels.theConnectionsAgentsCanUse()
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
    title?: string,
  ): Promise<AgentOwnNotesOutcome<AgentOwnNotesReading>> {
    return this.agentBookAndModels.readOwnNotes(me, about, by, title)
  }

  writeOwnNotes(
    me: string,
    said: OwnNoteWrite,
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

  private readonly resuming = new Resuming(() => this.deps, {
    aPersonsWindowTakesIt: (...args) => this.aPersonsWindowTakesIt(...args),
    aRefusalAPersonReads: (...args) => this.aRefusalAPersonReads(...args),
    assertSurfaceIsStillThere: (...args) => this.assertSurfaceIsStillThere(...args),
    attachHeldSession: (...args) => this.attachHeldSession(...args),
    beginOwnedWait: (...args) => this.beginOwnedWait(...args),
    bringBackFromTheArchive: (...args) => this.bringBackFromTheArchive(...args),
    canFirstStartAsANormalConversation: (...args) =>
      this.canFirstStartAsANormalConversation(...args),
    cleanUpAFailedStart: (...args) => this.cleanUpAFailedStart(...args),
    judgeItsWakeUpAgain: (...args) => this.judgeItsWakeUpAgain(...args),
    keptStopped: (...args) => this.keptStopped(...args),
    putBackWhatAFailedStartBroughtBack: (...args) =>
      this.putBackWhatAFailedStartBroughtBack(...args),
    refusalTranslated: (...args) => this.refusalTranslated(...args),
    refusalsTranslated: (...args) => this.refusalsTranslated(...args),
    reopenSession: (...args) => this.reopenSession(...args),
    reopenWhenItsToolsMoved: (...args) => this.reopenWhenItsToolsMoved(...args),
    reserve: (...args) => this.reserve(...args),
    restoreConversation: (...args) => this.restoreConversation(...args),
    runsNow: (...args) => this.runsNow(...args),
    afterTheModelLink: (...args) => this.afterTheModelLink(...args),
    settleBeforeUse: (...args) => this.settleBeforeUse(...args),
    settleTeardown: (...args) => this.settleTeardown(...args),
    settleTheLastLaunch: (...args) => this.settleTheLastLaunch(...args),
    startItAfresh: (...args) => this.startItAfresh(...args),
    tellTheAsker: (...args) => this.tellTheAsker(...args),
    archived: () => this.archived,
    contextAsLastRead: () => this.contextAsLastRead,
    filesToSay: () => this.filesToSay,
    heldAsLastRead: () => this.heldAsLastRead,
    launches: () => this.launches,
    listingKept: () => this.listingKept,
    ownedWaits: () => this.ownedWaits,
    profileOf: () => this.profileOf,
    registration: () => this.registration,
    replacedBy: () => this.replacedBy,
    routedTo: () => this.routedTo,
    settingAside: () => this.settingAside,
    slots: () => this.slots,
    startingForADelivery: () => this.startingForADelivery,
    startsInFlight: () => this.startsInFlight,
    startupRepairs: () => this.startupRepairs,
    stateSaid: () => this.stateSaid,
    waitAsLastRead: () => this.waitAsLastRead,
    wakeUps: () => this.wakeUps,
    wakingForItsJobs: () => this.wakingForItsJobs,
    windowReads: () => this.windowReads,
    workOutAsLastRead: () => this.workOutAsLastRead,
    workspaceAnswers: () => this.workspaceAnswers,
  })

  private reopenForItsTools(conversation: string, told: ItsToolsMoved): boolean {
    return this.resuming.reopenForItsTools(conversation, told)
  }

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

  private aCardIsOpenIn(session: HostedSession): boolean {
    return this.resuming.aCardIsOpenIn(session)
  }

  private aCardMayHaveEnded(conversation: string): void {
    return this.resuming.aCardMayHaveEnded(conversation)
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

  modelList(
    provider: Provider,
    profileId: string = DEFAULT_PROFILE_ID,
    connectionId?: string,
  ): Promise<ModelList> {
    return this.agentBookAndModels.modelList(provider, profileId, connectionId)
  }

  providerLaunchChoices(
    provider: Provider,
    profileId: string = DEFAULT_PROFILE_ID,
    connectionId?: string,
  ): Promise<ProviderLaunchChoices> {
    return this.agentBookAndModels.providerLaunchChoices(provider, profileId, connectionId)
  }

  resolveProviderLaunch(input: ResolveProviderLaunchInput): ResolvedProviderLaunch {
    return this.agentBookAndModels.resolveProviderLaunch(input)
  }

  addHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.agentBookAndModels.addHandAddedModel(provider, model)
  }

  aPersonPicked(
    provider: Provider,
    profileId: string,
    pair: ModelAndEffort,
    connectionId?: string,
  ): Promise<void> {
    return this.agentBookAndModels.aPersonPicked(provider, profileId, pair, connectionId)
  }

  deleteHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.agentBookAndModels.deleteHandAddedModel(provider, model)
  }

  private theListsAsLastRead(sessionId: string): ListsAsLastRead {
    return this.agentBookAndModels.theListsAsLastRead(sessionId)
  }

  private theSelectedModel(
    provider: Provider,
    named: { readonly model: string; readonly effort?: string },
    connectionId?: string,
  ): Promise<SelectedModel> {
    return this.agentBookAndModels.theSelectedModel(provider, named, connectionId)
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
    theLeadsItsThreadHolds: (sessionId, placement, ordinal) =>
      this.theLeadsItsThreadHolds(sessionId, placement, ordinal),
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
    /** The launched agent's reading of its saved methods; a read for a look asks this machine. */
    readSavedMethods?: LaunchedAgent['readSavedMethods'],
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
      readSavedMethods,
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

  decideInstruction(askId: string, approve: boolean, by: Caller): Promise<AnswerAck> {
    return this.instructionDecisions.decideInstruction(askId, approve, by)
  }

  agentMethods(profile: string, offset: number, limit: number): MethodLibrary | null {
    return this.deps.savedMethods?.list(foldProfileName(profile), offset, limit) ?? null
  }

  agentMethodBody(profile: string, key: string): MethodBody | null {
    return this.deps.savedMethods?.body(foldProfileName(profile), key) ?? null
  }

  agentMethodChanges(profile: string, offset: number, limit: number): MethodHistoryResult {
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

  async checkInterruptedAgentMethods(profile: string, by: Caller): Promise<MethodChangeResult> {
    const actor = whoDidIt(by)
    return (
      this.deps.savedMethods?.checkInterrupted(foldProfileName(profile), actor) ?? {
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

  async setDefaultApprovalMode(
    mode: 'ask' | 'auto',
  ): Promise<{ defaultApprovalMode: 'ask' | 'auto' }> {
    await this.settingRows.setDefaultApprovalMode(mode)
    return { defaultApprovalMode: this.deps.store.defaultApprovalMode() }
  }

  providerModels(
    profileId: string,
    provider: Provider,
    connectionId?: string,
  ): Promise<ModelCatalogue> {
    if (connectionId === undefined) return this.modelCatalogues.providerModels(profileId, provider)
    const selected = this.deps.door.chosen(provider, connectionId).id
    return this.modelCatalogues.providerModels(profileId, provider, selected)
  }

  private forgetModels(provider: Provider, connectionId?: string): void {
    return this.modelCatalogues.forgetModels(provider, connectionId)
  }

  private readonly modelProbe = new ModelProbe(() => this.deps, {
    launches: () => this.launches,
    homeCopyJobs: () => this.homeCopyJobs,
    rememberHomeLaunch: (provider, profileId, launch) =>
      this.rememberHomeLaunch(provider, profileId, launch),
    howAFailureReads: (error) => this.howAFailureReads(error),
  })

  private askProviderForModels(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ModelCatalogue> {
    return this.modelProbe.askProviderForModels(provider, profileId, connectionId)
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
    restoreArchiveForADelivery: (conversation) =>
      this.finalizeAndArchive.restoreArchiveForADelivery(conversation),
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
    resumeSession: (...args) => this.resumeSession(...args),
  })

  startAndSend(
    sessionId: string,
    text: string,
    sink: RuntimeEventSink,
    attachments: readonly HandedPath[] = [],
    launchKey: string | null = null,
    choice?: ConversationStartChoice,
  ): Promise<FirstMessageAnswer> {
    if (this.serverConversations.needsStatus(sessionId)) {
      return Promise.resolve({
        notSent: {
          refusedBy: 'before-the-start',
          said: 'Check status before sending.',
          launch: null,
          running: null,
        },
      })
    }
    return this.firstMessageStarts.startAndSend(
      sessionId,
      text,
      sink,
      attachments,
      launchKey,
      choice,
    )
  }

  reopenForAPerson(
    sessionId: string,
    sink: RuntimeEventSink,
    launchKey: string | null,
    intent: 'reopen' | 'message' = 'reopen',
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession> {
    return this.firstMessageStarts.reopenForAPerson(sessionId, sink, launchKey, intent, choice)
  }

  resumeSession(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey: string | null = null,
    because: ReopenedEvent['because'] = undefined,
    /** Whether the caller hands the page of history on; a start this app makes for itself does not. */
    page: 'handed-on' | 'not-read' = 'handed-on',
    restoreArchive = false,
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession> {
    if (this.serverConversations.needsStatus(sessionId))
      return Promise.reject(new Error('Check status before reopening.'))
    return this.resuming.resumeSession(
      sessionId,
      sink,
      launchKey,
      because,
      page,
      restoreArchive,
      choice,
    )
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

  private readonly reopenAndAttach = this.makeReopenAndAttach()

  private makeReopenAndAttach(): ReopenAndAttach {
    const readHost = (): RuntimeHost => this
    return new ReopenAndAttach({
      get deps() {
        return readHost().deps
      },
      launchAnAgent: (...args) => this.launchAnAgent(...args),
      now: (...args) => this.now(...args),
      theSelectedModel: (...args) => this.theSelectedModel(...args),
      sessionLives: () => this.sessionLives,
      agentToolsForSession: (...args) => this.agentToolsForSession(...args),
      whyNotOurs: (...args) => this.whyNotOurs(...args),
      awaitLaunch: (...args) => this.awaitLaunch(...args),
      readThreadLeads: (...args) => this.readThreadLeads(...args),
      runtimeWithPlugins: (...args) => this.runtimeWithPlugins(...args),
      theWorkFoldersALaunchCarries: (...args) => this.theWorkFoldersALaunchCarries(...args),
      aFolderThatIsGoneAsARefusal: (...args) => this.aFolderThatIsGoneAsARefusal(...args),
      withinTheLeadsGrace: (...args) => this.withinTheLeadsGrace(...args),
      handBack: (...args) => this.handBack(...args),
      whatALaunchGave: (...args) => this.whatALaunchGave(...args),
      instructionContext: (...args) => this.instructionContext(...args),
      historyWindow: (...args) => this.historyWindow(...args),
      register: (...args) => this.register(...args),
      keptStart: (...args) => this.keptStart(...args),
      theLeadAReopenOwes: (...args) => this.theLeadAReopenOwes(...args),
      takeQueuedCompaction: (...args) => this.takeQueuedCompaction(...args),
      record: (...args) => this.record(...args),
      get reopeningForWhatWaited() {
        return readHost().reopeningForWhatWaited
      },
      finishItsReturnFromTheArchive: (...args) => this.finishItsReturnFromTheArchive(...args),
      get reopenedOnAReplacedCopy() {
        return readHost().reopenedOnAReplacedCopy
      },
      publishOurs: (...args) => this.publishOurs(...args),
      renewalNotice: (...args) => this.renewalNotice(...args),
      putBackWhatWaitedForThisStart: (...args) => this.putBackWhatWaitedForThisStart(...args),
      providerLimitDisclosures: (...args) => this.providerLimitDisclosures(...args),
      providerBlockDisclosure: (...args) => this.providerBlockDisclosure(...args),
      get slots() {
        return readHost().slots
      },
      theWorldMoved: (...args) => this.theWorldMoved(...args),
      attachHeldSession: (...args) => this.attachHeldSession(...args),
    })
  }

  private reopenSession(
    slot: SessionSlot,
    sink: RuntimeEventSink,
    because?: ReopenedEvent['because'],
    page: 'handed-on' | 'not-read' = 'handed-on',
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession> {
    return this.reopenAndAttach.reopenSession(slot, sink, because, page, choice)
  }

  private attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    how: 'attach' | 'claim',
  ): ResumedSession | null {
    return this.reopenAndAttach.attachHeldSession(sessionId, sink, how)
  }

  attachOpenSessions(sink: RuntimeEventSink): ResumedSession[] {
    return this.reopenAndAttach.attachOpenSessions(sink)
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

  private readonly serverConversations = new ServerConversationRecovery(() => this.deps, {
    slot: (id) => this.slots.get(id),
    quitting: () => this.quitRecorded,
    assertMayControl: (slot, sink) => this.assertMayControl(slot, sink),
    reserve: (id, held) => this.reserve(id, held, null),
    finishReservation: (slot) => this.cleanUpAFailedStart(slot),
    register: (slot, options) => this.register(slot, options),
    tools: (id) => this.agentToolsForSession(id),
    pump: (session) => this.pumpEvents(session),
    deliver: (session, event) => this.deliver(session, event),
    interruptRequest: (session, requestId) =>
      this.publishOurs(session, { type: 'request_interrupted', requestId }),
    sendTheStopStillOwed: (session, stillWorking) =>
      this.stopAsks.sendTheStopStillOwed(session, stillWorking),
    finalize: (session, ending) => this.finalize(session, ending),
    terminate: (id) => this.sessionLives.terminate(id, 'ended', 'unknown', this.now(), null),
    look: (id, sink, claim) => this.look(id, sink, claim),
    recordedHandover: (id, sink) => this.recordedHandover(id, sink),
  })

  checkServerStatus(sessionId: string, sink: RuntimeEventSink): Promise<ResumedSession> {
    return this.serverConversations.checkStatus(sessionId, sink)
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

  private recordCommand(
    session: HostedSession,
    command: () => Promise<void>,
    table = 'events',
    saying?: string,
  ): Promise<void> {
    return this.resuming.recordCommand(session, command, table, saying)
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
    return this.resuming.heldRootCounts()
  }

  recordOpenForQuit(): Promise<void> {
    if (this.quitRecorded) return this.quitClosedRecorded
    this.quitRecorded = true
    try {
      this.sessionSettings.keepThePendingPicks()
      const closing = this.whatTheQuitCloses()
      this.keepTheTurnsTheQuitCuts(
        closing.filter(
          (session) => !whichServerStarted(session.connection, session.handle).onServer,
        ),
      )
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
        () => this.modelLink.close(),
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
      for (const conversation of [...this.wakeUps.keys()]) this.forgetItsWakeUp(conversation)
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
    const outstanding = this.launches.size
    if (!confirmed && outstanding > 0) {
      console.warn(
        `runtime host: ${outstanding} provider launch(es) had not confirmed termination within ` +
          `${this.closeDrainTimeoutMs * 2}ms — a provider process may still be running`,
      )
    }
  }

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

  private startable(sessionId: string): Startable | null {
    return this.resuming.startable(sessionId)
  }

  private aStoppedConversation(sessionId: string): Startable | null {
    return this.resuming.aStoppedConversation(sessionId)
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

  private ofOneIdentity(one: string, other: string): boolean {
    return this.resuming.ofOneIdentity(one, other)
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

  private pumpEvents(session: HostedSession): Promise<void> {
    return this.eventDelivery.pump(session, (event) => this.deliver(session, event))
  }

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
        session.connection,
      )
      session.copyToReplaceAfterExit = {
        refused: refusedCopy,
        replacement: this.homeCopyBarriers.get(sessionSignInKey(session))?.ready,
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
    return this.doReopenOnARenewedSignIn(session)
  }

  private async carryOnAfterARepair(
    sessionId: string,
    decided: RefusedInputReference,
    continuation?: { readonly text: string; readonly ref: SessionRef },
  ): Promise<void> {
    const again = () => this.carryOnAfterARepair(sessionId, decided, continuation)
    if (this.everythingPaused.keepsForResume(again)) return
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
      const current = whatACarryOnWouldAnswer(
        this.deps.store,
        this.livesWithUnrecordedWrites,
        session,
        decided.piece !== null,
      )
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
    if (this.everythingPaused.keepsForResume(again)) return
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
      session.itCarriedOnAfterARepair = true
      if (continuation !== undefined) session.itRetriedRejectedLogin = true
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
    runsOnTheProgramLogin: (provider, id) => this.deps.door.runsOnTheProgramLogin(provider, id),
    signInReopens: () => this.signInReopens,
    writeIntoItsLedger: (sessionId, row, landed) => this.writeIntoItsLedger(sessionId, row, landed),
    timedReopen: (phase, work) => this.timedReopen(phase, work),
    runsNow: (sessionId) => this.runsNow(sessionId),
    aSignInChanged: (provider, lifeSince, oldTag, reporter) =>
      this.aSignInChanged(provider, lifeSince, oldTag, reporter),
    withProviderLaunch: (what, run) => this.withProviderLaunch(what, run),
    whatACarryOnWouldAnswer: (life, onlyAGive) =>
      whatACarryOnWouldAnswer(this.deps.store, this.livesWithUnrecordedWrites, life, onlyAGive),
    theCopyHeldNow: (session) => this.theCopyHeldNow(session),
    startForWhatItHeld: (session) => this.startForWhatItHeld(session),
    somethingIsOnItsWayTo: (session) => this.somethingIsOnItsWayTo(session),
    resumeSession: (...args) => this.resumeSession(...args),
    replaceARefusedCopy: (provider, profileId, refused, copy, stillWanted, connection) =>
      this.replaceARefusedCopy(provider, profileId, refused, copy, stillWanted, connection),
    refusedLoginOfSession: (session) => this.refusedLoginOfSession(session),
    reconcileWork: (holders) => this.reconcileWork(holders),
    queueANewerHomeCopy: (provider, profileId, stillWanted, connection) =>
      this.queueANewerHomeCopy(provider, profileId, stillWanted, connection),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    letGoOfItsMissedJobs: (conversation, why, notice) =>
      this.letGoOfItsMissedJobs(conversation, why, notice),
    itsReopenDidNotHelp: (session) => this.itsReopenDidNotHelp(session),
    holdUntilItStarts: (sessionId, text, facts, kind, kept, id, left) =>
      this.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left),
    forgetARefusedLogin: (key, provider) => this.forgetARefusedLogin(key, provider),
    copyHomeWhenIdle: (provider, key) => this.copyHomeWhenIdle(provider, key),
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

  private reopenForWhatWaits(
    session: HostedSession,
    waived: WhatAReopenWaitsFor | null = null,
  ): void {
    const nothingElseWaits = (): boolean => {
      const waits = this.whatAReopenWaitsFor(session)
      return waits === null || waits === waived
    }
    const connectionPicked = session.nextConnectionPick() !== undefined
    if ((!connectionPicked && session.itsSignInMovedOn !== true) || !this.aReopenIsOwedFor(session))
      return
    if (session.reopeningOnTheCurrentSignIn === true || this.launches.closed) return
    if (!connectionPicked && this.itsReopenDidNotHelp(session)) {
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
      connectionPicked
        ? `runtime host: ${session.id} reopening on its selected connection for what is held for it`
        : `runtime host: ${session.id} reopening on the current sign-in for what is held for it`,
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

  private aReopenIsOwedFor(session: HostedSession): boolean {
    return somethingRunnableIsHeld(session)
  }

  private itsReopenDidNotHelp(session: HostedSession): boolean {
    const reopened = session.reopenedForWhatWaited
    return reopened?.didNotHelp === true && this.now() - reopened.at < REOPEN_LOOP_GUARD_MS
  }

  private readonly waitsStaleAndLevels = this.makeWaitsStaleAndLevels()

  private makeWaitsStaleAndLevels(): WaitsStaleAndLevels {
    return new WaitsStaleAndLevels({
      paused: () => this.everythingPaused.paused,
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

  private publishStateIfChanged(session: HostedSession): void {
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

  private sayWhatIsScheduled(
    session: HostedSession,
    at: number,
    stated: ScheduleLevel | null,
  ): RuntimeEventMessage | null {
    if (stated !== null) session.levelWritten = stated
    const plan = this.planItsSchedule(session.id, at)
    const evidence = plan === null ? null : this.itsEvidence(session.id)
    const partOnly = evidence !== null && evidence.historyIsCut && !evidence.readALevel
    if (plan === null || partOnly) {
      if (stated !== null) {
        session.scheduled = stated
        this.conversationIdle.countTheIdleMinutes(session.id)
      }
      return null
    }
    this.settleWhatItSaw(session.id, plan, at)
    const { notStarted } = this.whatItsJobsAreOwed(session.id, plan, at)
    const level = this.theLevelItPlans(session.id, plan, at, undefined, notStarted)
    session.scheduled = level
    this.conversationIdle.countTheIdleMinutes(session.id)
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

  private markItsProvidersReset(session: HostedSession, at: number): RuntimeEventMessage[] {
    if (!scheduleHeld(session.scheduled) && !this.scheduleEvidence.has(session.id)) return []
    let marked: RuntimeEventMessage | null = null
    try {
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
      if (itsLedgerSays !== undefined && theSameIsSaid(said, itsLedgerSays)) {
        void this.keepItsAttempts(
          conversation,
          this.scheduleAttemptBook.noteNotStarted(conversation, said, now),
        )
        return
      }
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
    scheduleSave: (id) => this.scheduleAttemptBook.pendingSaveFor(id),
    isClosing: () => this.launches.closed,
    stateMayHaveMoved: (id) => this.stateMayHaveMoved(id),
    streamBroke: (session) => {
      this.itsStreamBroke.add(session)
    },
    finishStream: (session, ending) =>
      this.finalize(session, ending).then(() => this.reopenOnARenewedSignIn(session)),
    confirmedTurn: (session) => this.serverConversations.refreshStop(session),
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
    aScheduleRowWasKept: (conversation, ordinal, event, at) =>
      this.aScheduleRowWasKept(conversation, ordinal, event, at),
    aWindowSeesIt: (session) => this.aWindowSeesIt(session),
    compactBeforeTheNextInput: (session) => this.compactBeforeTheNextInput(session),
    copyHomeWhenIdle: (provider, key) => this.copyHomeWhenIdle(provider, key),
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
    settleUsageRefusableInput: (session, event, at) =>
      this.settleUsageRefusableInput(session, event, at),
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
    theProgramLoginReaches: (session) => this.theProgramLoginReaches(session),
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

  private recordMemoryNotes(session: HostedSession): RuntimeEventMessage | null {
    const { event, names } = notesThatAppeared(
      session.memoryNoteDir,
      session.memoryNotes,
      session.memoryNotesListedAtOpening,
    )
    session.memoryNotes = names
    if (!session.turnOpened) return null
    session.turnOpened = false
    return event === null ? null : this.recordOurs(session, event)
  }
}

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

function overflowsKept(kept: readonly (readonly [SendOverflow | null, ResourceRow | null])[]): {
  readonly overflow?: readonly SendOverflow[]
} {
  const overflow = kept.flatMap(([one, row]) =>
    one === null || row === null ? [] : [{ ...one, file: { ...one.file, resource: row.resource } }],
  )
  return overflow.length === 0 ? {} : { overflow }
}
