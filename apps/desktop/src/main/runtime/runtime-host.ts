import { routedAskersByParent } from '../database/index'
import type { ConnectionView } from '../../shared/connection-views'
import type { PersonsQuestionsRead } from '../../shared/persons-questions-read'
import type { AddedProviderConnection } from '../../shared/provider-connection-edit'
import { ServerConversationRecovery } from './host-split/server-conversation-recovery'
import type { RecordWriteFailed } from './record-write'
import { pluginConversationDelivery } from './plugin-messages'
import { runtimePluginAttachments } from './plugin-runtime'
import { InstructionDecisions } from './host-split/instruction-decisions'
import { WorkspaceAnswers } from './host-split/workspace-answers'
import { AgentCreation } from './agent-creation'
import type {
  TakeBackOutcome,
  AgentRecordReading,
  UpdateWorkInput,
  UpdateWorkOutcome,
  TakeOnWorkOutcome,
  CreateAgentOutcome,
  ProposeRulesOutcome,
  RulesProposal,
  AgentOwnNotesOutcome,
  AgentRulesOutcome,
  McpServerRequestOutcome,
  McpServerAsked,
} from './host-split/host-command-contracts'
import { CompactionRequests } from './host-split/compaction-requests'
import { SignInReopens } from './host-split/signin-reopens'
import { ProviderLimitReads } from './host-split/provider-limits-and-person-reads'
import { ProviderLimitHold } from './host-split/provider-limit-hold'
import { LIMITS_READ_BOUNDS } from '../database/limits-bounds'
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
import { SchedulePlanning } from './host-split/schedule-planning'
import { QuestionAnswers } from './host-split/question-answers'
import { LedgerWrites } from './host-split/ledger-writes'
import { whyItsMessagesWait } from './host-split/why-its-messages-wait'
import { Launching } from './host-split/launching'
import { StallNotices } from './host-split/stall-notices'
import { GiveWorkDoors } from './host-split/give-work-doors'
import { GivenWork } from './host-split/given-work'
import { ListingReads } from './host-split/listing-reads'
import { RegistrationAndLedger } from './host-split/registration-and-ledger'
import { WorkCardReads } from './host-split/work-card-reads'
import { ReplacedConversations } from './host-split/replaced-conversations'
import { EventDelivery } from './host-split/event-delivery'
import { SendBlock, type CaughtSendHold } from './host-split/send-block'
import { WorkspaceReads } from './host-split/workspace-reads'
import { LaunchInstructionFacts } from './host-split/launch-instruction-facts'
import { ProcessMemoryReads } from './host-split/process-memory-reads'
import { SendAndQueue } from './host-split/send-and-queue'
import { WaitsStaleAndLevels } from './host-split/waits-stale-and-levels'
import { DeliveryAndWindow } from './host-split/delivery-and-window'
import { theSameLevel } from './state-publication-inputs'
import { LocationAccess } from './host-split/location-access'
import type { RuntimeHostDeps } from './host-dependencies'
export type { RuntimeHostDeps } from './host-dependencies'
import { ConversationIdle } from './conversation-idle'
import { AssistantMaking } from './assistant-making'
import { TheAssistant } from './the-assistant'
import { catalogueMoves, ModelCatalogues } from '../models/catalogues'
import type { ALaunch, PickAsked } from '../models/model-picks'
import { ModelProbe } from './host-split/model-probe'
import { catalogueConnections, recordedServerLaunch } from './host-connections'
import type {
  AddProviderConnectionInput,
  UpdateProviderConnectionInput,
} from '../../shared/provider-connection-edit'
import { AgentKnowledge } from './host-split/agent-knowledge'
import { AgentInputReads } from './host-split/agent-input-reads'
import { ProviderSignIns } from './host-split/provider-sign-ins'
import { SessionBundles } from './host-split/session-bundles'
import { FirstMessageStarts } from './host-split/first-message-starts'
import { FirstLaunches } from './host-split/first-launches'
import { ProviderUsage } from './host-split/provider-usage'
import { PreviousAccount } from './host-split/previous-account'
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
  TurnFacts,
  InterruptOutcome,
  AnswerQuestionInput,
  AnswerWithItsStop,
  MessageNowOutcome,
  RecordedAgentMessage,
  TheDoorsReach,
} from './message-records'
export type {
  TurnFacts,
  InterruptOutcome,
  AnswerWithItsStop,
  MessageNowOutcome,
  TheDoorsReach,
} from './message-records'
import type { FindFilesAsked, FoundFiles } from './kept-file-search'
import { KeptFiles } from './kept-files'
import { startRecordedMessage } from './start-recorded-message'
import { AskRecording } from './host-split/ask-recording'
import { QuitRecord } from './host-split/quit-record'
import { WorkReply } from './host-split/work-reply'
import { PerAnswerReads } from './host-split/per-answer-reads'
import { WorkReads, type WaitReadForAnswer } from './work-reads'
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
import { canonicalAddressOf, resolveConversationAddress } from '../../shared/conversation-address'
import type { WorkReplies } from '../database/work-replies'
import type { WorkRecords } from '../database/work-records'
import type { KeptResources } from '../database/kept-resources'
import type { MovedRequests } from '../database/moved-requests'
import type { LedgerAppends } from '../database/ledger-appends'
import { sendReceipt, type SendFacts } from './send-receipt'
import { type PreparedSendFiles, type PreparedSendText, type SendOverflow } from './send-overflow'
import type { SendRecipientState } from '../../shared/tool-outcome'
import type { NewSessionRecord } from '../db/session-store'
import type {
  ItsLedger,
  PieceBoard,
  PieceRecord,
  TaskRecordSelection,
  MadeByItsProfile,
  WhatAPieceIsToIt,
  WorkOutOf,
} from './work-records'
export type {
  PieceBoard,
  PieceRecord,
  MadeByItsProfile,
  EndedPieceDetail,
  WhatAPieceIsToIt,
} from './work-records'
import type {
  ProfileReading,
  RulesOnARecord,
  ConversationOnARecord,
  PieceOnARecord,
  WhatThePersonCanEnd,
} from './agent-records'
export type { ProfileReading } from './agent-records'
import {
  theGoAheadWasNotSent,
  type WhatAFailedTurnWasFor,
  type HeldGrant,
  type SessionEnding,
  thePickThatComesFirst,
} from './session-disclosures'
export type { WhatAFailedTurnWasFor } from './session-disclosures'
import { theSameIsSaid, whatItSaysIsNotStarted } from './schedule-notices'
export { scheduleNoticesText, type NoticeAboutAJob } from './schedule-notices'

import {
  type AgentsListed,
  type DirectoryPageInput,
  type ArchivedListed,
  type AgentCard,
} from './agent-directory'
export type { AgentsListed, ArchivedListed, AgentCard } from './agent-directory'
export type { FindFilesAsked, FoundFiles } from './kept-file-search'
import {
  THE_APP_ITSELF,
  whoDidIt,
  aPersonIsAsking,
  agentCallerId,
  everyAgentIn,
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
import type { PauseAct, QueuedMessageDisclosure } from '../../shared/runtime-ipc'
import { providerAuthPolicies } from '../providers/index'
import type { AgentToLaunch, LaunchedAgent } from '../agent-launch'
import type { IdentityFact } from '@brobot2/runtime/provider-module'
import {
  providerDefinitions,
  providerCatalogue as registeredProviderCatalogue,
} from '../providers/index'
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
import { WorkReconciler, WORK_RECONCILIATION_MS } from './work-reconciliation'
import type { StartAttemptLine } from '../start-attempt-line'
import type { SetStarredConversation } from '../../shared/runtime-ipc'
import type { MoveRequestAck, DecideMoveRequestInput } from '../../shared/move-contracts'
import { randomUUID } from 'node:crypto'
import { CurrentProviderLimitFacts } from './current-provider-limit-facts'
import type {
  AuthState,
  NotStartedBecause,
  ReprovisionOutcome,
  RuntimeEvent,
  SessionAccount,
} from '@brobot2/runtime'
import { TurnInProgress, type AgentToolset, type AgentToolAnswer } from '@brobot2/runtime'
import { aServerNotReached, mayHaveArrived, ServerNotReached } from '@brobot2/runtime/remote'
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
import { notesThatAppeared } from './memory-notes'
import type { ProviderSignIn } from '@brobot2/runtime/provider-module'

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
import type { ModelList } from '../../shared/model-choice-contracts'

import type { AdmittedSpawn, GiveOutcome } from './spawn-rails'
export type { GiveOutcome } from './spawn-rails'
import type { SpawnRefusal } from './spawn-rails'
import { StartChoices } from './host-split/start-choices'
import { foldProfileName } from '../../shared/identity'
import type { AgentCreationBook, AgentNotes, AgentRulesBook } from '../database/agents'
import { LinkAnswers } from './link-answers'
import { LinkStateReads } from './link-state'
import type { ReceivedInATurn, TranscriptAsked } from '../../shared/last-exchange'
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
import { MADE_FILES_LISTED, type DocumentContent, type DocumentForm } from '../../shared/documents'
import { type ResourceRefusal } from '../resources/resources'
import {
  libraryChild,
  type LibraryEntry,
  type LibraryPage,
  type LibraryQuery,
} from '../library/session-library'
import type { SessionBundle } from '../archive/export-session'
import type { TurnAsSent } from '../../shared/turn-as-sent'
import { createLaunchRegistry } from './launch-registry'
import { joinLiveHosts, workRunningElsewhere, type LiveHost } from './live-hosts'
import {
  type AdoptionReport,
  type ApiKeyChanged,
  type ApiKeyCheck,
  type ProviderResources,
  type ProvidersChangedMessage,
  type KeptOnThePreviousAccount,
  type ProviderUsageReading,
  type UsageWindowSeen,
  type ProviderProgramNow,
  type KeptRuleNamed,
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
  type MessagePathPress,
  type MessagePathTarget,
  type OpenMessagePathResult,
  type ConfigFileResult,
  type SessionPathTarget,
  type ResumableSessionInfo,
  type UnresumableSessionInfo,
} from '../../shared/runtime-ipc'
import type { UserTurnEvent } from '../../shared/human-answer-contracts'
import type { SessionSettingChanged, ModelCatalogue } from '../../shared/model-choice-contracts'
import type { HandedPath } from '../../shared/attachment-contracts'
import type {
  ReopenedEvent,
  UnqueuedMessageEvent,
  UserCommandEvent,
} from '../../shared/conversation-events'
import type { KeptPromptStart } from '../../shared/instruction-contracts'
import { aPersonsOwnWords } from '../../shared/a-persons-own-words'
import type { AssistantStands, AssistantStarted } from '../../shared/assistant'
import { ledgersSkippedOf, oncePerAnswer } from '../db/session-store'
import { rowsUnreadOnce } from '../../shared/rows-unread'
import type {
  ResumableSession,
  ResourceRow,
  SessionStore,
  WaitingMessage,
  WorkRow,
} from '../db/session-store'
import type { RowsUnread } from '../../shared/rows-unread'
import { agentToolsFor } from './agent-tools'
import { type ExternalMcpServerReach, type ExternalMcpServerRow } from '../../shared/external-mcp'
import type { RefusalFacts } from '../../shared/refusals'
import type { ToolName } from './agent-tools'
import type { AgentStatusRead } from './tool-families/host'

import type { ReplyOutcome } from './reply-rails'
import { composeWhatEachPieceIsWaitingOn } from '../../shared/task-wait-vocabulary'
import { thePiecesTheTurnNames } from '../../shared/piece-fold'
import type { AgentMessageKind, WaitOn } from '../../shared/task-contracts'
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import type {
  PieceRow,
  WhatAConversationIsWaitingOn,
  WhatEachConversationIsWaitingOn,
} from '../../shared/task-contracts'
import { REQUEST_IS_OPEN } from '../../shared/questions'
import type {
  LedgerWalk,
  PersonsDecision,
  PersonsQuestion,
  RoutedRequest,
  VisibleQuestion,
} from '../../shared/question-contracts'
import type { WorkspaceReading } from '../../shared/workspace-reading'
import type { WorkSearchQuery, WorkSearchResult } from '../../shared/work-search'
import { WorkSearch } from './work-search'
import { PersonsQuestions } from './persons-questions'
import type { WindowReadQuery, WindowReadResult } from '../database/window-read-protocol'
import {
  WindowReadMissed,
  WindowReadUnavailable,
  windowReadWasBusy,
} from '../database/window-reads'

import type { AgentInstructionsReading, InstructionAskWaiting } from '../../shared/own-instructions'
import { howTheRulesBegin } from '../../shared/own-instructions'
import {
  type OwnNoteSave,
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
import type { WhatTheModelGot, WhatThisAgentWasGiven } from '../../shared/what-this-agent-was-given'
import type {
  AgentRulesReading,
  AgentRulesReceipt,
  AgentRulesWrite,
  RulesBaseline,
} from '../../shared/agent-rules'
import type { LastReported, WhoCalledWhom } from '../../shared/who-called-whom'
import type { HeldMessage, HeldMessageFate } from '../../shared/held-messages'
import {
  type ForestNodesPage,
  type ForestReading,
  type ForestScope,
} from '../../shared/the-whole-forest'
import type { WorkUnder, WorkUnderAsked } from '../../shared/work-under'
import { readWorkUnder } from '../db/work-under'

import { type WorkIncident } from '../../shared/work-incidents'
import type { PublicationEpoch } from '../../shared/data-version'
import {
  type ListingAnswer,
  type ListingRefused,
  type RecentConversation,
} from '../../shared/listing-published'
import { type PersonsQueueAnswer, type PersonsQueueRefused } from '../../shared/persons-published'
import { limitIdentity } from '../usage-readings/limits-in-use'
import { THE_ACCOUNT_READING_FAILED } from '../restart-disposition'
import type { AgentRemoved } from '../../shared/agent-roster'
import { type WithdrawQuestionOutcome, type AskOutcome } from './question-rails'
import { type ExplicitStopNotice } from './stop-turn'
import {
  type CompactConversationInput,
  type CompactConversationOutcome,
} from './compact-conversation'
import { type DigestReading } from '../../shared/digest'
import { queuedDisclosure, type QueuedMessage } from './queued-message'
import { DEFAULT_PROFILE_ID } from '../profiles'
import type { WhatIsBeingDone } from '../../shared/what-is-being-done'
import { backgroundWhat } from '../../shared/agent-state'
import type { AgentState, ScheduleLevel } from '../../shared/agent-state-contracts'
import { theZoneReadNow, type LocalZone } from '../../shared/local-time'
import { type CalendarSource } from '../../shared/schedule-wake'
import type { ToldNotice } from '../schedule-attempts-file'
import {
  createScheduleAttemptsOwner,
  type ScheduleStartReservation,
} from './schedule-attempts-owner'
import type { ProfileKind } from '../profile-execution-file'
import { ProfileExecutionRoster } from './host-split/profile-execution-roster'
import { NO_CUTS_KEPT, type KeptCuts } from '../turns-the-app-cut-file'
import { hostCalendar, RECEIPTS_LEVEL_SOURCE, ScheduleEvidence } from './schedule-evidence'
import { ItsSignInMovedOn } from './host-split/sign-ins'
import { TOLD_ABOUT_A_SERVER_REQUEST } from './host-split/server-requests'
import { ConversationInspection, noPageBefore } from './host-split/conversation-inspection'
import {
  WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
  aPersonsOwn,
  keptFileOf,
} from './host-split/whose-words'
import { type UnclaimedSession, NO_SURFACE } from './host-split/unclaimed-sessions'
import { ReopenAndAttach } from './host-split/reopen-and-attach'
import {
  AStartAfterItsWordsWereKept,
  isRunnableHeldMessage,
  somethingRunnableIsHeld,
  type OwedQuestion,
} from './host-split/deliveries'
import {
  handBackTheMainProcess,
  type OneLook,
  type ListingReadFloor,
} from './host-split/answer-reads'
import { openWindowReads } from '../database/open-window-reads'
import type { ListingAsked } from '../../shared/listed-work'
import { openGivenWork, readWindowFact, withoutBrief } from '../database/window-work-reading'
import {
  asyncAgentCreationBook,
  asyncAgentRulesBook,
  asyncBundleImports,
  asyncSessionLives,
  asyncSessionSettingRows,
  asyncWindowCheckpoint,
  createSqliteAgentNotes,
  sqliteKeptResources,
  sqliteLedgerAppends,
  sqliteMovedRequests,
  sqliteWorkRecords,
  sqliteWorkReplies,
} from '../database/index'
import type { HostedSession } from './host-split/hosted-session'
import {
  type WhatAReopenWaitsFor,
  REOPEN_LOOP_GUARD_MS,
  type RefusedInputReference,
  type RefusedTurnContinuation,
  type SetAsideFor,
  type BringingBack,
  whatACarryOnWouldAnswer,
} from './host-split/reopens'
import {
  DEFAULT_INTERRUPT_WAIT_MS,
  DEFAULT_CLOSE_DRAIN_TIMEOUT_MS,
  DEFAULT_DELIVERY_WAIT_MS,
  DEFAULT_COMMAND_LIST_WAIT_MS,
  settledWithin,
} from './host-split/host-waits'
import {
  type ScheduleLevelsAtTheLaunch,
  RESTART_WAKE_GAP_MS,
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
  NOT_STARTED_A_SERVICE,
} from './host-split/services-and-records'
import { aStartAPersonMayStop, type SessionSlot, onItsWayOut } from './host-split/session-slot'
import { FinalizeAndArchive } from './host-split/finalize-and-archive'
import { McpServerRequests } from './host-split/mcp-server-decisions'
import type { SessionSettingRows } from '../database/session-settings'
import type { SessionLives } from '../database/session-lives'
import type { BundleImports } from '../database/bundle-imports'
import type { WindowCheckpoint } from '../database/window-checkpoint'
import { LibraryImport } from './host-split/library-import'
import { CURRENT_RULES_CHARS, PREVIEW_CHARS } from '../../shared/text-budgets'
import type { AcceptedAskReceipt } from './host-split/ask-handoffs'
import { Teardown } from './host-split/teardown'
import { ServiceConversations } from './host-split/service-conversations'
import { PieceEndings } from './host-split/piece-endings'
import { PieceUpdateDelivery } from './host-split/piece-update-delivery'
import { Reconciliation } from './host-split/reconciliation'
import { PersonDocuments } from './person-documents'
import { ScheduledWork } from './host-split/scheduled-work'
import type { AgentSchedules, ScheduledOccurrence } from '../../shared/scheduled-work-contract'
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
  private readonly recordStartAttempt: ((line: StartAttemptLine) => void) | undefined
  private readonly monotonicNow: () => number
  private readonly deliveryWaitMs: number
  private readonly commandListWaitMs: number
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
  private readonly signInRestarts = new WeakSet<HostedSession>()

  private readonly replacedBy = new ReplacedConversations()

  private readonly statesToAsk = new Set<string>()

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
  /**
   * The last listing built over a worker answer, kept by that answer: the callers that join one
   * answer are given one build, not one each. A read that overlaps a write is built and then
   * forgotten from {@link listingKept}, because its answer is older than the next one.
   */
  private listingBuiltOver:
    | { readonly answer: object; readonly listing: NonNullable<RuntimeHost['listingKept']> }
    | undefined
  private personsVersion = 0
  /** This run's publisher, said to every window that asks; `n` moves only on a resync. */
  private publicationEpoch: PublicationEpoch = { run: randomUUID(), n: 0 }
  /**
   * The sequence every stamped answer and notice carries. It moves with every version a window
   * reads ({@link moveTheListing}, {@link moveThePersons}), and with nothing else.
   */
  private publicationSeq = 0
  /** Stops {@link heardACommit} being called, once this host closes. */
  private stopHearingCommits: () => void = () => undefined

  /** If the roster could not be read, recheck all dependants on the next announcement. */
  private rosterAsLastAnnounced: readonly AgentIdentity[] | null = null

  private readonly wakeUps = new Map<string, WakeUp>()

  private readonly wakingForItsJobs = new Set<string>()

  private readonly scheduleEvidence = new Map<string, ScheduleEvidence>()

  private readonly scheduleAttemptBook: ReturnType<typeof createScheduleAttemptsOwner>
  private readonly roster = new ProfileExecutionRoster({
    deps: () => this.deps,
    moveTheListing: () => this.moveTheListing(),
    workerTerminalAgreesWithRouting: (birth, terminal) =>
      this.givenWork.workerTerminalAgreesWithRouting(birth, terminal),
  })

  /** The calendar built for the zone last read ({@link itsCalendar}). */
  private calendarRead: {
    readonly zone: LocalZone | null
    readonly calendar: CalendarSource
  } | null = null

  /** Hold stalled notices while a restart or cut continuation is about to drive the work. */
  private readonly startComingAfterTheRestart = new Set<string>()
  /** Hold stalled notices until the renewed-login reopen is decided. */
  private readonly aReopenIsBeingDecidedFor = new Map<string, number>()
  /** Those whose cut turn was kept for Resume, from Resume until it has gone on. */
  private readonly goingOnAfterResume = new Set<string>()
  /** Those a person stopped before their cut turn went on: it then doesn't. */
  private readonly stoppedBeforeGoingOn = new Set<string>()

  /** Conversations whose reopen the person's Claude Code renewed the login for, until it launches. */
  private readonly renewedForItsReopen = new Set<string>()
  private readonly answersOnTheirWay = new Set<string>()
  private readonly providerLimitFacts = new CurrentProviderLimitFacts()
  private readonly providerLimitLives = new Map<
    string,
    { readonly provider: Provider; readonly life: object }
  >()
  private readonly providerBlockSaid = new Map<string, string>()
  private providerLimitEpoch = 0
  private providerLimitExpiry: ReturnType<typeof setTimeout> | null = null

  /** Limits recorded before a sign-in change must not hold the new sign-in. */
  private readonly signInChangedAt = new Map<Provider, number>()
  private readonly notStalledAtTheLaunch = new Set<string>()
  private restartWakes: Promise<void> = Promise.resolve()
  private workReconciler: WorkReconciler | undefined
  private initialReconciliation: Promise<void> | undefined
  private reconciliationTimer: ReturnType<typeof setInterval> | undefined
  /** When the last start in that line ended, on a clock that is never set. */
  private lastPacedStart = Number.NEGATIVE_INFINITY
  private cutsKept: KeptCuts = NO_CUTS_KEPT
  private cutsAreReadable = true
  private readonly cutsThisLaunchContinues = new Set<string>()
  private readonly itsIdentity = new WeakMap<HostedSession, Promise<string | null>>()
  private readonly identityKnown = new WeakMap<HostedSession, string | null>()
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

  private readonly askAgainOnceItArrived = new Set<string>()

  /** What a person whose message did not go in is told of the failure that stopped it. */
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

  get textOfRecording(): RuntimeHostDeps['textOfRecording'] {
    return this.deps.textOfRecording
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
    keepWindowFoldCheckpoint: (...args) => this.windowCheckpoint.keep(...args),
    invalidateListing: () => {
      this.listingKept = undefined
    },
  })
  /** The window reader's folds, kept as an awaited command; the store is read when used. */
  private readonly windowCheckpoint: WindowCheckpoint
  private readonly windowRoutingReads = this.windowReading.routing
  private readonly windowIncidentReads = this.windowReading.incidents
  private readonly windowReads = this.windowReading.cache

  readonly locationAccess: LocationAccess
  private readonly workReads: WorkReads
  private readonly giveWorkRunner: GiveWork
  private readonly schedulePlanning: SchedulePlanning
  private readonly conversationInspection: ConversationInspection
  private readonly agentNotes: AgentNotes
  private readonly workspaceAnswers: WorkspaceAnswers
  /** The awaited write commands a Move and a reply are recorded through (card 327). */
  private readonly workReplies: WorkReplies
  private readonly keptResources: KeptResources
  /** The awaited command this app's own ledger rows are written through (card 327). */
  private readonly ledgerAppends: LedgerAppends
  private readonly workRecords: WorkRecords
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
      runningStateOf: (sessionId) => this.listingReads.runningStateOf(sessionId),
      theWorldMoved: (what) => this.theWorldMoved(what),
      whileBuilding: (sessionId, run) => this.whileBuilding(sessionId, run),
      howAFailureReads: (error, readsTranscripts) => this.howAFailureReads(error, readsTranscripts),
      settleBeforeUse: (owner) => this.startupAfterRestart.settleBeforeUse(owner),
      status: (sessionId) => this.status(sessionId),
      providerHomeFor: (session) => this.providerHomeFor(session),
      now: () => this.now(),
    })
    this.mcpServerRequests = new McpServerRequests(this.deps, {
      slotOf: (sessionId) => this.slots.get(sessionId),
      runningAs: (sessionId) => this.agentDirectoryReads.runningAs(sessionId),
      heldBy: (conversation) => this.givenWork.heldBy(conversation),
      publishOurs: (session, event) => this.publishOurs(session, event),
      theWorldMoved: (what) => this.theWorldMoved(what),
      theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
      showTheWindowsLookingAt: (...args) => this.ledgerWrites.showTheWindowsLookingAt(...args),
      stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
      emitOurs: (session, message) => this.emitOurs(session, message),
      holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
      keptStopped: (sessionId) => this.finalizeAndArchive.keptStopped(sessionId),
      runsNow: (sessionId) => this.runsNow(sessionId),
      ensureRunning: (sessionId, window) => this.deliveryAndWindow.ensureRunning(sessionId, window),
      reopenForItsTools: (...args) => this.resuming.reopenForItsTools(...args),
      now: () => this.now(),
    })
    this.conversationInspection = new ConversationInspection(this.deps, {
      providerHomeFor: (row) => this.providerHomeFor(row),
      liveSessionForHistory: (id) => this.slots.get(id)?.session,
      freshWindowQuery: (query, compose, signal) => this.windowReads.query(query, compose, signal),
      slotOf: (sessionId) => this.slots.get(sessionId),
      assertMayControl: (slot, by) => this.callerGates.assertMayControl(slot, by),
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
      itsEvidence: (conversation) => this.serviceStarts.itsEvidence(conversation),
      itsAttempts: (conversation) => this.scheduleAttemptBook.of(conversation),
      settleNotices: (conversation, notices, now) =>
        void this.serviceStarts.keepItsAttempts(
          conversation,
          this.scheduleAttemptBook.settleNotices(conversation, notices, now),
        ),
      forgetJobs: (conversation, named, now) =>
        void this.serviceStarts.keepItsAttempts(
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
      runningAs: (sessionId) => this.agentDirectoryReads.runningAs(sessionId),
      heldBy: (conversation) => this.givenWork.heldBy(conversation),
      theTurnDrives: (conversation) => {
        const session = this.slots.get(conversation)?.session ?? null
        return session !== null && session.turnOpened ? session.itsTurnDrives : null
      },
      theServiceAtAGive: (profile) => this.serviceConversations.theServiceAtAGive(profile),
      theServiceStartAGiveMeets: (input) =>
        this.serviceConversations.theServiceStartAGiveMeets(input),
      itsProvider: (profileSlug) => this.giveWorkDoors.itsProvider(profileSlug),
      checkCwd: (path, connectionId) => this.checkCwd(path, connectionId),
      addressOf: (conversation) => canonicalAddressOf(this.deps.store, conversation),
      resolveConversationAddress: (address) => resolveConversationAddress(address, this.deps.store),
      isAConversation: (conversation) =>
        this.slots.has(conversation) || this.deps.store.recordedOne(conversation) !== null,
      profileOf: (conversation) =>
        this.profileOf(conversation) ?? this.slots.get(conversation)?.profileId ?? null,
      connectionNamed: (...asked) => this.agentBookAndModels.theConnectionNamed(...asked),
      launchChoices: (giver) => this.startChoices.launchChoicesForGive(giver),
      connectionOf: (conversation) => this.agentBookAndModels.connectionIdOf(conversation),
      theProviderOfConversation: (conversation) =>
        this.giveWorkDoors.theProviderOfConversation(conversation),
      thePairItRunsOn: (conversation) => this.giveWorkDoors.thePairItRunsOn(conversation),
      whyItKeepsItsConnection: (...args) => this.giveWorkDoors.whyItKeepsItsConnection(...args),
      switchedFor: (...args) => this.giveWorkDoors.switchedFor(...args),
      aGiveNamed: (conversation, named) => this.sessionSettings.aGiveNamed(conversation, named),
      aGiveLeftUnsent: (...args) => this.giveWorkDoors.aGiveLeftUnsent(...args),
      keptFor: (conversation, spelled) =>
        this.questionDelivery.keepFilesForSend(conversation, spelled),
      theBriefTo: (conversation, giving, by, onRecorded, deliver) =>
        this.givenWork.theBriefTo(conversation, giving, by, onRecorded, deliver),
      queueTheBrief: (to, brief, by, giving, onAStop) =>
        this.queuedDeliveries.queueAs(
          to,
          brief,
          by,
          [],
          'work',
          { giving },
          null,
          'as-it-finds-it',
          onAStop,
        ),
      giveToService: (...args) => this.serviceConversations.giveToService(...args),
      whenItsActivePieceStalled: (service) => this.serviceStarts.whenItsActivePieceStalled(service),
      queuedAhead: (piece, owner) => this.serviceStarts.queuedAhead(piece, owner),
      stallsIn: (...args) => this.giveWorkDoors.stallsIn(...args),
      whatAGrantReaches: (conversation) => this.whatAGrantReaches(conversation),
      whatItRunsOnNow: (conversation, judged, how, from, named) =>
        this.givenWork.whatItRunsOnNow(conversation, judged, how, from, named),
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
      firstBriefWasDelivered: (to, piece) => this.givenWork.aRecordedBriefWasDelivered(to, piece),
      cannotRunAfterGive: (error) => {
        console.warn('give_work: the start did not happen', error)
        return this.giveWorkDoors.sendFailedAfterRecording(error)
      },
    })
    this.workReads = new WorkReads({
      prepareWaits: (owners) => this.prepareWorkWaits(owners),
      currentStore: () => this.deps.store,
      checkCommitted: () => this.deps.store.checkCommitted(),
      idsForTurnRead: (id) => this.deliveryAndWindow.theIdsItStandsFor(id),
      isPersonsConversation: (id) =>
        this.deliveryAndWindow.theParentInItsPlace(id) === null &&
        !this.serviceStarts.itIsAService(id),
      waitForTurnRead: (unread, ledger, workOut) =>
        this.perAnswerReads.oneWaitReadPerAnswer(unread, ledger, workOut),
      queueForTurnRead: (row, bounded) => this.serviceStarts.withItsPlaceInTheQueue(row, bounded),
      conversationLine: (id) => this.nameByItsWork(id),
      whatToCallTheConversation: (id) => this.whatToCallTheConversation(id),
      store: this.deps.store,
      oneWaitReadPerAnswer: (unread) => this.perAnswerReads.oneWaitReadPerAnswer(unread),
      theIdsItStandsFor: (sessionId) => this.deliveryAndWindow.theIdsItStandsFor(sessionId),
      withItsPlaceInTheQueue: (row) => this.serviceStarts.withItsPlaceInTheQueue(row),
      pieceNamed: (spelled) => this.pieceNamed(spelled),
      ofOneIdentity: (one, other) => this.resuming.ofOneIdentity(one, other),
      theExchangeShownWith: (piece) => this.serviceStarts.theExchangeShownWith(piece),
      taskRecordExchange: (piece) =>
        this.ownsTheExchangeShownWith(piece)
          ? this.deps.store.lastExchangeForTaskRecord(piece.owner)
          : { exchange: { received: null, answer: null }, revision: '' },
      spawnEdge: (conversation) => this.listingsAndWindowReads.spawnEdge(conversation),
      runningStateOf: (sessionId) => this.listingReads.runningStateOf(sessionId),
      markedForAPerson: (edges) => this.pieceEndings.markedForAPerson(edges),
      lastReportedOf: (conversations) => this.workspaceReads.lastReportedOf(conversations),
      openWorkGivenBy: (givers) => this.openWorkGivenBy(givers),
    })
    this.locationAccess = new LocationAccess(
      this.deps,
      (sessionId) => this.slots.get(sessionId)?.session,
      (row) => this.providerHomeFor(row),
      (sessionId) => this.runsOnAServer(sessionId),
      (sender, paths) => this.giveWorkDoors.prepareFilesForSend(sender, paths),
      this.personDocuments,
    )
    this.signInReopens = new ReopenQueue(deps.mainThreadWork)
    if (deps.mainThreadWork !== undefined) {
      this.deliver = this.timedMethod('runtime provider event delivery', this.deliver)
      this.ledgerWrites.emit = this.timedMethod(
        'runtime conversation event send',
        this.ledgerWrites.emit.bind(this.ledgerWrites),
      )
      this.ledgerWrites.publishStateIfChanged = this.timedMethod(
        'runtime liveness build and send',
        this.ledgerWrites.publishStateIfChanged.bind(this.ledgerWrites),
      )
      this.changeTracking.sayWhatMoved = this.timedMethod(
        'runtime state flush',
        this.changeTracking.sayWhatMoved.bind(this.changeTracking),
      )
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
      this.limitHold.whatWaitedForTheSignInBeforeGoes = this.timedMethod(
        'runtime sign-in held-work release',
        this.limitHold.whatWaitedForTheSignInBeforeGoes.bind(this.limitHold),
      )
      this.recordMemoryNotes = this.timedMethod('runtime memory-note scan', this.recordMemoryNotes)
    }

    this.archived = deps.archived ?? archivedInMemory()
    const itsStore = this.deps.store
    const current = (): SessionStore => itsStore
    this.windowCheckpoint = asyncWindowCheckpoint(current)
    this.workRecords = sqliteWorkRecords(current)
    this.settingRows = asyncSessionSettingRows(current)
    this.sessionLives = asyncSessionLives(current)
    this.creationBook = asyncAgentCreationBook(current)
    this.rulesBook = asyncAgentRulesBook(current)
    this.bundleImports = asyncBundleImports(current)
    this.agentNotes = createSqliteAgentNotes(itsStore)
    this.workReplies = sqliteWorkReplies(itsStore)
    this.keptResources = sqliteKeptResources(itsStore)
    this.ledgerAppends = sqliteLedgerAppends(itsStore)
    this.movedRequests = sqliteMovedRequests(itsStore, this.archived)
    this.workSearch = new WorkSearch(this.deps, this.launches, this.archived)
    this.personsQuestions = new PersonsQuestions({
      store: this.deps.store,
      shown: (walk, conversationOf) => this.workspaceReads.shown(walk, conversationOf),
      oneNamingPerAnswer: () => this.perAnswerReads.oneNamingPerAnswer(),
      oneWorkReadPerAnswer: (pieces) => this.perAnswerReads.oneWorkReadPerAnswer(pieces),
      oneQuestionReadPerAnswer: () => this.perAnswerReads.oneQuestionReadPerAnswer(),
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
    this.recordStartAttempt = deps.recordStartAttempt
    this.monotonicNow = deps.monotonicNow ?? (() => performance.now())
    this.deliveryWaitMs = deps.deliveryWaitMs ?? DEFAULT_DELIVERY_WAIT_MS
    this.commandListWaitMs = deps.commandListWaitMs ?? DEFAULT_COMMAND_LIST_WAIT_MS
    this.conversationIdle = new ConversationIdle(
      {
        closed: () => this.launches.closed,
        isStillIdle: (conversation) => this.heldQueue.idleEnoughToStop(conversation),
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
        theIdsItStandsFor: (id) => this.deliveryAndWindow.theIdsItStandsFor(id),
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
          ? this.modelProbe.askProviderForModels(provider, profileId)
          : this.modelProbe.askProviderForModels(provider, profileId, connectionId),
      () => this.launches.closed,
      () => this.now(),
      catalogueMoves(this.theWorldMoved.bind(this), this.providersMoved.bind(this)),
      errorMessage,
      async (provider, connectionId) => {
        const connection = this.deps.door.chosen(provider, connectionId)
        return (await this.providerCredentials.providerVersionOf(connection)).version
      },
      catalogueConnections(() => this.deps),
    )
    deps.limitsReader?.observeReads({
      before: () => ({
        epoch: this.providerLimitEpoch,
        stamp: deps.limitsWriterStamp?.() ?? null,
      }),
      completed: (input, result, token) =>
        this.providerLimitReads.acceptWorkerProviderLimits(input, result, token),
      scopeChanged: (change) => {
        if (change.why === 'unavailable') return
        this.providerLimitFacts.retireHistory()
        this.providerLimitReads.publishProviderLimitFactsSoon()
      },
    })
    this.usageReadings.takeTheKeptUsage()
    // …and what it had already done about each stopped conversation's scheduled jobs.
    this.serviceStarts.takeTheKeptAttempts()
    // …and how each profile runs its work.
    this.roster.take()
    this.restartCuts.takeTheKeptCuts()
    this.usageReadings.takeTheKnownAccount()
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
    const onItsServer = (id: string) => recordedServerLaunch(store, id) !== undefined
    const remoteStillOpen = new Set(store.startupRepairOwners('runs').filter(onItsServer))
    // What one left running in the background there goes on, until its server says otherwise.
    const behindThere = new Set(
      store
        .backgroundTheRestartStopped(
          store.startupRepairOwners('unfinished').filter(onItsServer),
          launchedAt,
          0,
          undefined,
          [],
        )
        .map(({ conversation }) => conversation),
    )
    const leftRunning = this.restartCuts.whatACrashLeftRunning(
      new Set([...elsewhere, ...remoteStillOpen]),
    )
    let orphans = 0
    let stranded = 0
    const quitClosed = this.startupAfterRestart.readWhatTheQuitsClosed()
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
        ].filter((id) => !behindThere.has(id))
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
      const scheduled = listening ? this.changeTracking.theScheduleLevelsAtTheLaunch() : null
      if (scheduled !== null) levels.push(...scheduled)
      for (const one of this.startupAfterRestart.whoAWakeUpWillStartForAJob(
        runningNow(),
        scheduled,
      )) {
        woken.add(one)
        this.notStalledAtTheLaunch.add(one)
      }
      if (listening) {
        for (const one of this.restartCuts.theCutsToContinue(leftRunning, launchedAt))
          continuing.add(one)
      }
    }
    const repairWork = (owners?: ReadonlySet<string>): void => {
      undriven += this.deps.store.settleRestartedWork(
        repairTime(),
        new Set([...runningNow(), ...behindThere]),
        undrivenSkipped,
        woken,
        diedInTheBackground,
        continuing,
        owners,
      )
      this.restartCuts.markTheTurnsTheStopCut(leftRunning, continuing, repairTime(), owners)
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
      this.roster.refreshWorkerReadings()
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
        this.wakeUpArming.armTheWakeUpsTheLedgerHolds(running, levels)
        this.startupAfterRestart.wakeWhatTheRestartStopped(stoppedBackground, foreign)
        this.restartCuts.continueTheCutTurns(
          deps.deferStartupUntilFirstList
            ? new Set([...continuing].filter((one) => this.restartCuts.aCutToContinue(one)))
            : continuing,
          foreign,
        )
      }
      if (deps.deferStartupUntilFirstList) this.theWorldMoved('persons')
      this.startupAfterRestart.wakeForBriefsTheQuitLeft(quitClosed, running)
      try {
        for (const one of this.deps.store.servicesBorn()) {
          if (running.has(one.conversation)) continue
          this.serviceConversations.aServiceMayTakeItsNext(one.conversation)
          this.serviceStarts.startForWhatWaits(one.conversation)
        }
      } catch (error) {
        console.warn(
          `runtime host could not read which conversations serve: ${errorMessage(error)}`,
        )
      }
      this.restartCuts.sayWhichWait()
    }
    this.workReconciler = new WorkReconciler({
      holders: () => this.deps.store.reconciliationOwners(true),
      scheduledWork: () => this.scheduledWork.settle(),
      providerFailures: (holders) => this.reconciliation.reconcileProviderFailureNotices(holders),
      ...(deps.windowReader === undefined
        ? {}
        : {
            prepareHolders: () => this.reconciliation.prepareHolders(),
            preparePieces: (holders: ReadonlySet<string>, partly?: true) =>
              this.reconciliation.preparePieces(holders, partly),
          }),
      pieces: (holders) => this.reconciliation.reconciliationPiecesForHolders(holders),
      receiptsFor: (pieces) => this.reconciliation.reconciliationReceiptsFor(pieces),
      receipts: (piece) => {
        const work = this.deps.store.workById(piece)
        return work === null ? [] : this.deps.store.reconciliationReceipts(work.owner, piece)
      },
      keep: (owner, event) => this.reconciliation.keepReconciliation(owner, event),
      progress: (receipt) =>
        this.deps.store.reconciliationDelivery(receipt.target!, receipt.messageId!),
      deliver: (piece, receipt) => this.reconciliation.deliverReconciliation(piece, receipt),
      id: () => randomUUID(),
      now: () => this.now(),
      verdictsMoved: () => this.theWorldMoved('persons'),
    })
    const reconcileAfterRepairs = (): void => {
      void (deps.afterFirstWindowLoad ?? Promise.resolve()).then(() => {
        if (this.launches.closed) return
        this.reconciliationTimer = setInterval(
          () => this.reconciliation.reconcileWork(),
          WORK_RECONCILIATION_MS,
        )
        this.reconciliationTimer.unref?.()
        this.windowReading.startCheckpointing()
        this.initialReconciliation = new Promise<void>((resolve) => setImmediate(resolve))
          .then(() => {
            this.reconciliation.reconcileWork()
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
    this.stopHearingCommits = this.deps.store.onCommitted((change) =>
      this.changeTracking.heardACommit(change),
    )
    void this.serverConversations.reattachAfterRestart(workRunningElsewhere(this))
  }

  private beginTheDeferredStartup(): void {
    if (this.startupBegun || this.launches.closed) return
    this.startupBegun = true
    void this.startupAfterRestart.finishTheDeferredStartup().finally(() => {
      if (this.finishStartup === undefined) return
      this.finishStartup = undefined
      this.theWorldMoved('persons')
    })
  }

  private readonly startupAfterRestart = new StartupAfterRestart(() => this.deps, {
    aCutToContinue: (...args) => this.restartCuts.aCutToContinue(...args),
    aPersonEndedItAlone: (...args) => this.heldQueue.aPersonEndedItAlone(...args),
    aPacedStartEnded: (...args) => this.restartCuts.aPacedStartEnded(...args),
    aStoppedConversation: (...args) => this.resuming.aStoppedConversation(...args),
    continueOnItsLife: (...args) => this.cutTurnContinuations.continueOnItsLife(...args),
    ensureRunning: (...args) => this.deliveryAndWindow.ensureRunning(...args),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    keptStopped: (...args) => this.finalizeAndArchive.keptStopped(...args),
    letGoOfItsMissedJobs: (...args) => this.wakeUpRuns.letGoOfItsMissedJobs(...args),
    notContinued: (...args) => this.cutTurnContinuations.notContinued(...args),
    originalBriefForItsStart: (...args) => this.reconciliation.originalBriefForItsStart(...args),
    pausedSince: () => this.everythingPaused.since,
    planItsWake: (...args) => this.wakeUpArming.planItsWake(...args),
    rebuiltFromItsRow: (...args) => this.movesAndAnswers.rebuiltFromItsRow(...args),
    releaseTheFirstBatch: (...args) => this.cutTurnContinuations.releaseTheFirstBatch(...args),
    runsOrStartsHere: (...args) => this.runsOrStartsHere(...args),
    startable: (...args) => this.resuming.startable(...args),
    heldAtAStop: () => this.heldAtAStop.keys(),
    tellWhoeverGaveTheWork: (...args) => this.stallNotices.tellWhoeverGaveTheWork(...args),
    theCutsStartBegins: (...args) => this.restartCuts.theCutsStartBegins(...args),
    thePieceItIsOn: (...args) => this.serviceConversations.thePieceItIsOn(...args),
    theServiceOf: (...args) => this.roster.theServiceOf(...args),
    wakeInRestartOrder: (...args) => this.wakeInRestartOrder(...args),
    waitsForItsServer: (id): boolean => this.serverConversations.waitsForItsServer(id),
    whyItNoLongerGoes: (...args) => this.heldQueue.whyItNoLongerGoes(...args),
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

  private readonly limitHold: ProviderLimitHold = new ProviderLimitHold(() => this.deps, {
    now: () => this.now(),
    slots: () => this.slots,
    heldAtAStop: () => this.heldAtAStop,
    cutsKept: () => this.cutsKept,
    accountOfItsLife: (session) => this.accountOfItsLife(session),
    providerLimitLives: () => this.providerLimitLives,
    providerLimitFacts: () => this.providerLimitFacts,
    providerLimitReads: () => this.providerLimitReads,
    providerLimitEpoch: () => this.providerLimitEpoch,
    accountLivesReadAtMost: () => LIMITS_READ_BOUNDS.rows,
    signInChangedAt: () => this.signInChangedAt,
    readsAnOlderLogin: (session) => this.readsAnOlderLogin(session),
    letWhatWaitsGo: (provider) => this.heldQueue.letWhatWaitsGo(provider),
    wakeTheLimitsCuts: (provider) => this.restartCuts.wakeTheLimitsCuts(provider),
    noticeAMovedSignIn: (provider) => void this.noticeAMovedSignIn(provider),
    publishOurs: (session, event) => this.publishOurs(session, event),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    flushQueued: (session) => this.flushQueued(session),
    startToSendWhatItHeld: (id) => void this.finalizeAndArchive.startToSendWhatItHeld(id, null),
  })

  private readonly restartCuts: RestartCuts = new RestartCuts(() => this.deps, {
    aProgramsWakeComes: (...args) => this.cutTurnContinuations.aProgramsWakeComes(...args),
    askItsGiversAgain: (...args) => this.startupAfterRestart.askItsGiversAgain(...args),
    continuationLife: () => this.continuationLife,
    continueOnItsLife: (...args) => this.cutTurnContinuations.continueOnItsLife(...args),
    ensureRunning: (...args) => this.deliveryAndWindow.ensureRunning(...args),
    goAtTheReset: (...args) => this.limitHold.goAtTheReset(...args),
    forgetTheAccountsOf: (gone) => this.limitHold.forgetTheAccountsOf(gone),
    keptStopped: (...args) => this.finalizeAndArchive.keptStopped(...args),
    notContinued: (...args) => this.cutTurnContinuations.notContinued(...args),
    personQueueMoved: () => this.theWorldMoved('persons'),
    readTheWalls: (now) => this.limitHold.readTheWalls(now),
    releaseTheFirstBatch: (...args) => this.cutTurnContinuations.releaseTheFirstBatch(...args),
    runsOrStartsHere: (...args) => this.runsOrStartsHere(...args),
    showTheWindowsLookingAt: (...args) => this.ledgerWrites.showTheWindowsLookingAt(...args),
    startable: (...args) => this.resuming.startable(...args),
    theCutHasAged: (...args) => this.cutTurnContinuations.theCutHasAged(...args),
    writeIntoItsLedger: (...args) => this.ledgerWrites.writeIntoItsLedger(...args),
    theLimitsCutsOf: (...args) => this.cutTurnContinuations.theLimitsCutsOf(...args),
    theOpenTurnOf: (...args) => this.cutTurnContinuations.theOpenTurnOf(...args),
    theResetItWaitsFor: (...args) => this.limitHold.theResetItWaitsFor(...args),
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
    setLastPacedStart: (value) => {
      this.lastPacedStart = value
    },
    launches: () => this.launches,
    limitLines: () => this.limitLines,
    limitWakesApartMs: () => this.limitWakesApartMs,
    limitWakesPlanned: () => this.limitWakesPlanned,
    lookAtTheLimitAgainMs: () => this.limitHold.lookAtTheLimitAgainMs,
    now: () => this.now,
    piecesTheCutsWereOn: () => this.piecesTheCutsWereOn,
    restartWakes: () => this.restartWakes,
    setRestartWakes: (value) => {
      this.restartWakes = value
    },
    slots: () => this.slots,
    sparedAtTheLaunch: () => this.sparedAtTheLaunch,
    startComingAfterTheRestart: () => this.startComingAfterTheRestart,
    startsForAJob: (one) => this.wakeUps.get(one)?.forATimeAhead === false,
    startsInFlight: () => this.startsInFlight,
    startupAwaitingActivation: () => this.finishStartup !== undefined,
    upSince: () => this.upSince,
    watchingTheCut: () => this.watchingTheCut,
  })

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
          await this.restartCuts.startForTheCut(conversation, noticeId)
        }
      } else if (!this.launches.closed && this.aQuitLeftItAStart(conversation)) {
        if (this.everythingPaused.paused) this.resumeStarts(conversation)
        else await this.deliveryAndWindow.ensureRunning(conversation, null)
      }
    } catch (error) {
      console.warn(
        `runtime host could not start ${conversation} for its held brief: ${errorMessage(error)}`,
      )
      // Resume tries it again, as it does for a program that stopped in this run, unless a person
      // ended this start.
      if (!this.launches.closed && this.startupAfterRestart.hasABriefToWakeFor(conversation))
        this.resumeStarts(conversation)
    } finally {
      this.restartCuts.aPacedStartEnded(conversation, noticeId)
    }
  }

  /** Whether a quit closed it with words that start it now, or at Resume while everything is paused. */
  private aQuitLeftItAStart(conversation: string): boolean {
    return (
      !workRunningElsewhere(this).has(conversation) &&
      this.deps.store.whatTheQuitClosed().includes(conversation) &&
      this.startupAfterRestart.hasABriefToWakeFor(conversation)
    )
  }

  /**
   * What waits in a conversation read from its record and goes by itself at Resume, by the checks
   * Resume and the starts after a quit make, with the usage limit that holds it beyond that. None
   * while nothing is paused.
   */
  private whatGoesAtResume(conversation: string): readonly QueuedMessageDisclosure[] {
    if (!this.everythingPaused.paused) return []
    const session = this.slots.get(conversation)?.session
    if (session != null)
      return this.providerLimitReads
        .providerLimitDisclosures(session)
        .queued.filter(({ paused }) => paused)
    const starts = this.heldAtAStop.has(conversation) || this.aQuitLeftItAStart(conversation)
    // What waits beside a cut turn is taken along when that turn goes on.
    const cut = this.restartCuts.aCutToContinue(conversation)
      ? this.cutsKept.cuts[conversation]
      : undefined
    const provider = this.deps.store.recordedOne(conversation)?.provider
    if (
      provider === undefined ||
      (!starts && cut === undefined) ||
      !this.finalizeAndArchive.whatItHoldsStartsIt(conversation)
    )
      return []
    const limit = (resetsAt: number | null) => ({
      is: 'provider-limit' as const,
      provider,
      resetsAt,
    })
    // A turn its limit cut goes on at the reset, and nothing beside it goes before, whoever wrote it.
    const itsCut =
      !starts && cut?.kind === 'limit'
        ? limit(this.restartCuts.theResetALimitsCutWaitsFor(provider, cut) || null)
        : null
    const until = this.limitHold.theResetItWaitsFor(
      provider,
      this.limitHold.limitAccountOf(conversation, this.now()),
    )
    const held = this.pieceEndings
      .whatItsLedgerHoldsForItsStart(conversation)
      .filter(isRunnableHeldMessage)
    return queuedDisclosure(held).map((one, at) => ({
      ...one,
      paused: true,
      holdReasonStatus: 'current',
      holdReason: itsCut ?? (until === null || aPersonsOwn(held[at]!) ? null : limit(until)),
    }))
  }

  /** A pause began or ended: the windows that read a record with words waiting hear it. */
  private saysItWhereARecordIsRead(): void {
    try {
      for (const conversation of this.lookingAtItsRecord.keys())
        if (this.deps.store.messagesWaitingIn(conversation).length > 0)
          this.windowLooksAndClaims.saysWhatGoesAtResume(conversation)
    } catch (error) {
      console.warn(`runtime host could not say what goes at Resume: ${errorMessage(error)}`)
    }
  }

  /** Leaves the start of a stopped conversation for what waits in it to the person's Resume. */
  private resumeStarts(conversation: string): void {
    this.heldAtAStop.set(
      conversation,
      this.pieceEndings.whatItsLedgerHoldsForItsStart(conversation),
    )
  }

  private readonly cutTurnContinuations = new CutTurnContinuations(() => this.deps, {
    writeAtOnce: (...args) => this.ledgerWrites.writeAtOnce(...args),
    writeIntoItsLedger: (...args) => this.ledgerWrites.writeIntoItsLedger(...args),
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
    goAtTheReset: (provider, until) => this.limitHold.goAtTheReset(provider, until),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    identityOf: (session) => this.identityOf(session),
    keepTheCuts: (next) => this.restartCuts.keepTheCuts(next),
    keptStopped: (sessionId) => this.finalizeAndArchive.keptStopped(sessionId),
    limitAccountSnapshot: () => this.limitHold.limitAccountSnapshot(),
    markTheCutTurn: (...args) => this.restartCuts.markTheCutTurn(...args),
    moveTheCut: (conversation, state) => this.restartCuts.moveTheCut(conversation, state),
    now: () => this.now(),
    publishOurs: (session, event) => this.publishOurs(session, event),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    somethingIsOnItsWayTo: (session) => this.somethingIsOnItsWayTo(session),
    stillOnThePieceItWasCutOn: (...args) => this.serviceStarts.stillOnThePieceItWasCutOn(...args),
    takeQueued: (session, queued) => this.heldQueue.takeQueued(session, queued),
    tellWhoeverGaveTheWork: (holder) => this.stallNotices.tellWhoeverGaveTheWork(holder),
    thePieceItIsOn: (service) => this.serviceConversations.thePieceItIsOn(service),
    theResetItWaitsFor: (provider, account) => this.limitHold.theResetItWaitsFor(provider, account),
    theServiceOf: (...args) => this.roster.theServiceOf(...args),
  })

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
   * Kept for the next launch if a crash cuts this life. `null` is a provider that answered and named
   * no account; {@link THE_ACCOUNT_READING_FAILED} is a reading that threw, ran out of
   * accountWaitMs, or named an account the app could not record.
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
      if (fact === undefined || (fact !== null && identity === null)) {
        identity = THE_ACCOUNT_READING_FAILED
      }
    } catch (error) {
      console.warn(`runtime host could not tell ${session.id}'s account: ${errorMessage(error)}`)
      identity = THE_ACCOUNT_READING_FAILED
    }
    this.identityKnown.set(session, identity)
    this.limitHold.recordLimitAccount(session)
    if (identity !== THE_ACCOUNT_READING_FAILED) this.keepItsLife(session, identity)
    this.previousAccount.sayIfMoved()
    return identity
  }

  /** Identity encodings already kept on disk remain the host's responsibility. */
  private identityFromFacts(provider: Provider, fact: IdentityFact | undefined): string | null {
    if (fact == null) return null
    if (fact.kind === 'account') {
      const known = this.usageReadings.accountRecordFor(fact.account)
      return known === null ? null : limitIdentity(provider, 'account', known.id)
    }
    return limitIdentity(provider, 'sign-in', fact.tag)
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
    if (identity !== undefined && identity !== THE_ACCOUNT_READING_FAILED) {
      this.keepItsLife(session, identity)
    }
  }

  private keepItsLife(session: HostedSession, identity: string | null): void {
    if (identity === null && !providerAuthPolicies[session.provider].identity.hasNoAccount) return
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
    this.restartCuts.keepTheCuts({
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
    launches: () => this.launches,
    slots: () => this.slots,
    owedAsLastRead: () => this.owedAsLastRead,
    waitAsLastRead: () => this.waitAsLastRead,
    workOutAsLastRead: () => this.workOutAsLastRead,
    startingForADeliveryWithNoWindow: () => this.startingForADeliveryWithNoWindow,
    workRunningElsewhere: () => workRunningElsewhere(this),
    close: (sessionId, by) => this.close(sessionId, by),
    noteUserCommand: (...args) => this.noteUserCommand(...args),
    finalize: (session, ending) => this.teardown.finalize(session, ending),
    monotonicNow: () => this.monotonicNow(),
    now: () => this.now(),
    rejectedConnectionTermination: (error) => this.teardown.rejectedConnectionTermination(error),
    keyChange: () => this.providerCredentials.keyChange(),
    aStartFailed: (sessionId, error) => this.serverConversations.aStartFailed(sessionId, error),
    aProgramDidNotStart: (...args) => this.providerCredentials.aProgramDidNotStart(...args),
    aReopenFailed: (sessionId) => this.serverConversations.aReopenFailed(sessionId),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    terminationOf: (handle, teardown) => this.teardown.terminationOf(handle, teardown),
    reservingAStartFrom: () => this.reservingAStartFrom,
    closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
    launchTimeouts: () => this.launchTimeouts,
    recordStartAttempt: () => this.recordStartAttempt,
    settledWithin: (promise, ms) => settledWithin(promise, ms),
    readItsEvidenceOffMain: (...args) => this.serviceStarts.readItsEvidenceOffMain(...args),
  })

  private readonly changeTracking = new ChangeTracking(() => this.deps, {
    whoIsLeftBehindMayHaveMoved: () => this.previousAccount.sayIfMoved(),
    aCardMayHaveEnded: (...args) => this.resuming.aCardMayHaveEnded(...args),
    aRowWasWritten: (...args) => this.changeTracking.aRowWasWritten(...args),
    aServiceMayTakeItsNext: (...args) => this.serviceConversations.aServiceMayTakeItsNext(...args),
    cardReads: (...args) => this.workCardReads.cardReads(...args),
    countWhatWaitsNow: () => this.countWhatWaitsNow(),
    stateReadAlone: (conversation) => this.movesAndAnswers.stateReadAlone(conversation),
    filesWereKept: (...args) => this.changeTracking.filesWereKept(...args),
    itsNameMayHaveMoved: (...args) => this.changeTracking.itsNameMayHaveMoved(...args),
    ledgerAsKept: (...args) => this.perAnswerReads.ledgerAsKept(...args),
    moveTheListing: (...args) => this.moveTheListing(...args),
    moveThePersons: (...args) => this.moveThePersons(...args),
    oneLedgerReadPerAnswer: (...args) => this.perAnswerReads.oneLedgerReadPerAnswer(...args),
    oneOwedReadPerAnswer: (...args) => this.perAnswerReads.oneOwedReadPerAnswer(...args),
    oneStateLedgerReadPerAnswer: (...args) =>
      this.perAnswerReads.oneStateLedgerReadPerAnswer(...args),
    oneStateWorkOutReadPerAnswer: (...args) =>
      this.perAnswerReads.oneStateWorkOutReadPerAnswer(...args),
    oneWorkOutReadPerAnswer: (...args) => this.perAnswerReads.oneWorkOutReadPerAnswer(...args),
    providerBlockDisclosure: (...args) => this.providerLimitReads.providerBlockDisclosure(...args),
    publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
    readForWindow: (...args) => this.readForWindow(...args),
    reconcileWork: (...args) => this.reconciliation.reconcileWork(...args),
    refreshWorkerReadings: (...args) => this.roster.refreshWorkerReadings(...args),
    stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
    stateOf: (...args) => this.workCardReads.stateOf(...args),
    statesThatMoved: (...args) => this.statesThatMoved(...args),
    theAnswersItOwesMoved: (...args) => this.changeTracking.theAnswersItOwesMoved(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    theWorkItGaveMoved: (...args) => this.changeTracking.theWorkItGaveMoved(...args),
    whatWasKept: (...args) => this.whatWasKept(...args),
    contextAsLastRead: () => this.contextAsLastRead,
    conversationIdle: () => this.conversationIdle,
    filesToSay: () => this.filesToSay,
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

  private theWorldMoved(what: RuntimeChangeMessage['what'], stopped?: string): void {
    this.changeTracking.theWorldMoved(what, stopped)
    if (what === 'conversations') this.scheduledWork.recipientMayHaveChanged()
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
      return this.deps.store.recordedOne(this.deliveryAndWindow.theOneInItsPlace(id)) === null
        ? null
        : id
    },
    currentConversation: (id) => this.deliveryAndWindow.theOneInItsPlace(id),
    name: (id) => this.whatToCallTheConversation(id),
    named: (id) => this.asItsHeaderNames(id),
    held: (id) => {
      if (this.finalizeAndArchive.keptStopped(id)) return 'archived'
      if (this.deps.store.recordedOne(id) === null) return 'unavailable'
      return this.everythingPaused.paused ||
        this.reconciliationNotices.reconciliationStoppedByPerson(id)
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
    ledger: () => this.ledgerWrites,
    tell: (...args) => this.pieceEndings.holdANoticeForItsNextInput(...args),
    tellNow: (...args) => this.tellNow(...args),
    isArchived: (conversation) => this.isArchivedOrBeing(conversation),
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
      return this.reconciliationNotices.wakeReconciliationRecipient(
        target,
        () => this.deps.store.messagesWaitingIn(target).some((row) => messages.has(row.messageId)),
        onStartFailure,
      )
    },
  })

  readonly personDocuments = new PersonDocuments({
    store: () => this.deps.store.personDocuments(),
    server: (connection, shownFile) => this.deps.documentsOnServer?.(connection, shownFile) ?? null,
    worksIn: (conversation) => {
      const live = this.slots.get(conversation)?.session
      const cwd = live?.cwd ?? this.deps.store.find(conversation)?.cwd ?? ''
      const server = this.runsOnAServer(conversation)
        ? (live?.connection.id ?? this.deps.store.connectionOf(conversation) ?? '')
        : null
      return { cwd, server }
    },
    idsOf: (conversation) => this.deliveryAndWindow.theIdsItStandsFor(conversation),
    conversationNow: (id) => {
      const now = this.deliveryAndWindow.theOneInItsPlace(id)
      return this.deps.store.recordedOne(now) === null ? null : now
    },
    eventsOn: (host) =>
      [...this.slots.values()]
        .flatMap(({ session }) => session ?? [])
        .filter(({ connection }) => this.deps.documentsOnServer?.(connection.id)?.host === host)
        .reduce((all, { ordinal }) => all + ordinal, 0),
    now: () => this.now(),
    tell: (conversation, event) => this.ledgerWrites.writeIntoItsLedger(conversation, event),
    changed: () => this.theWorldMoved('documents'),
    reveal: (path) => this.deps.revealPath?.(path),
    open: async (path) => (await this.deps.openPath?.(path)) ?? '',
  })

  listDocuments(): ReturnType<PersonDocuments['list']> {
    return this.personDocuments.list()
  }

  documentNow(id: string): ReturnType<PersonDocuments['now']> {
    return this.personDocuments.now(id)
  }

  openDocument(id: string): ReturnType<PersonDocuments['open']> {
    return this.personDocuments.open(id)
  }

  schedulesOf(by: Caller): AgentSchedules | null {
    const sender = sessionSpeakingAs(by)
    return sender === null ? null : this.scheduledWork.of(sender)
  }

  readScheduledWork(): ReturnType<ScheduledWork['list']> {
    return this.scheduledWork.list()
  }

  private isArchivedOrBeing(conversation: string): boolean {
    return this.archived.has(conversation) || this.settingAside.get(conversation) === 'archive'
  }

  cancelScheduledWork(id: string, reason?: string): boolean {
    return this.scheduledWork.cancel(id, null, reason)
  }

  dismissScheduledReminder(occurrence: ScheduledOccurrence): boolean {
    return this.scheduledWork.dismiss(occurrence)
  }

  claimScheduledReminderToast(occurrence: ScheduledOccurrence): boolean {
    return this.scheduledWork.claimToast(occurrence)
  }

  private statesThatMoved(asked: readonly string[]): readonly AgentStateMoved[] {
    return this.changeTracking.statesThatMoved(asked)
  }

  private whatWasKept(
    keptOn: readonly { readonly piece: string; readonly resources: readonly string[] }[],
  ): readonly KeptFile[] {
    return this.changeTracking.whatWasKept(keptOn)
  }

  /**
   * A profile's kind, by its name: `normal` for one with nothing kept, or with no identity, which
   * nothing kept can belong to; `unknown` where what is kept cannot be read or settled.
   */
  profileKindOf(profile: string): ProfileKind | 'unknown' {
    return this.roster.profileKindOf(profile)
  }

  private readonly serviceConversations = this.makeServiceConversations()

  private makeServiceConversations(): ServiceConversations {
    return new ServiceConversations({
      appendIntoItsLedger: (...args) => this.ledgerWrites.appendIntoItsLedger(...args),
      arrivals: () => this.arrivals,
      deps: () => this.deps,
      flushQueued: (...args) => this.flushQueued(...args),
      freeForItsNextPiece: (...args) => this.serviceStarts.freeForItsNextPiece(...args),
      heldAtAStop: () => this.heldAtAStop,
      itIsAService: (...args) => this.serviceStarts.itIsAService(...args),
      keptStopped: (conversation) => this.finalizeAndArchive.keptStopped(conversation),
      itsProvider: (...args) => this.giveWorkDoors.itsProvider(...args),
      keepTheProfileEntry: (...args) => this.roster.keepTheProfileEntry(...args),
      launches: () => this.launches,
      now: (...args) => this.now(...args),
      originOf: (...args) => this.sendNotices.originOf(...args),
      profileExecution: () => this.roster.read,
      profileExecutionConflicts: () => this.roster.conflicts,
      profileOf: () => this.profileOf,
      publishOurs: (...args) => this.publishOurs(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      queuedAtAService: (...args) => this.queuedAtAService(...args),
      recordTheGive: (...args) => this.queuedDeliveries.recordTheGive(...args),
      servicesHeldBack: () => this.servicesHeldBack,
      servicesStarting: () => this.servicesStarting,
      servicesToAdvance: () => this.servicesToAdvance,
      settleBeforeUse: (...args) => this.startupAfterRestart.settleBeforeUse(...args),
      slots: () => this.slots,
      startTheServiceFor: (...args) => this.serviceStarts.startTheServiceFor(...args),
      startsInFlight: () => this.startsInFlight,
      startupRepairs: () => this.startupRepairs,
      switchedFor: (...args) => this.giveWorkDoors.switchedFor(...args),
      takeQueued: (...args) => this.heldQueue.takeQueued(...args),
      tellWhoeverGaveTheWork: (...args) => this.stallNotices.tellWhoeverGaveTheWork(...args),
      theIdsItStandsFor: (...args) => this.deliveryAndWindow.theIdsItStandsFor(...args),
      theProviderOfConversation: (...args) => this.giveWorkDoors.theProviderOfConversation(...args),
      theServiceOf: (...args) => this.roster.theServiceOf(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
    })
  }

  private readonly serviceStarts: ServiceStarts = new ServiceStarts(() => this.deps, {
    startsATurn: (...args) => this.heldQueue.startsATurn(...args),
    queuedAhead: (...args) => this.serviceStarts.queuedAhead(...args),
    whenItsActivePieceStalled: (...args) => this.serviceStarts.whenItsActivePieceStalled(...args),
    aCutToContinue: (...args) => this.restartCuts.aCutToContinue(...args),
    aServiceMayTakeItsNext: (...args) => this.serviceConversations.aServiceMayTakeItsNext(...args),
    endTheServicesBriefUnsent: (...args) =>
      this.serviceConversations.endTheServicesBriefUnsent(...args),
    ensureRunning: (...args) => this.deliveryAndWindow.ensureRunning(...args),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    itStoppedUnder: (...args) => this.sendBlock.itStoppedUnder(...args),
    keepTheProfileEntry: (...args) => this.roster.keepTheProfileEntry(...args),
    keptStopped: (...args) => this.finalizeAndArchive.keptStopped(...args),
    nameByItsWork: (...args) => this.nameByItsWork(...args),
    noteTheSending: (...args) => this.sendNotices.noteTheSending(...args),
    oneWaitReadPerAnswer: (...args) => this.perAnswerReads.oneWaitReadPerAnswer(...args),
    originOf: (...args) => this.sendNotices.originOf(...args),
    ownsTheExchangeShownWith: (...args) => this.ownsTheExchangeShownWith(...args),
    refuseBeforeAStart: (...args) => this.deliveryAndWindow.refuseBeforeAStart(...args),
    settleBeforeUse: (...args) => this.startupAfterRestart.settleBeforeUse(...args),
    somethingIsOnItsWayTo: (...args) => this.somethingIsOnItsWayTo(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    thePieceItIsOn: (...args) => this.serviceConversations.thePieceItIsOn(...args),
    thePieceItIsOnFor: (...args) => this.serviceConversations.thePieceItIsOnFor(...args),
    theQueueOf: (...args) => this.serviceConversations.theQueueOf(...args),
    theReachOfHeldWords: (...args) => this.theReachOfHeldWords(...args),
    theServiceOf: (...args) => this.roster.theServiceOf(...args),
    arrivals: () => this.arrivals,
    launches: () => this.launches,
    now: () => this.now,
    piecesTheCutsWereOn: () => this.piecesTheCutsWereOn,
    profileExecution: () => this.roster.read,
    setProfileExecution: (value) => this.roster.replace(value),
    profileExecutionConflicts: () => this.roster.conflicts,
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

  private theReachOfHeldWords(sessionId: string, queued: QueuedMessage) {
    return queued.messageAct === undefined
      ? this.serviceStarts.theReachOfACallersWords(sessionId, queued)
      : null
  }

  private ownsTheExchangeShownWith(piece: PieceRow): boolean {
    if (this.roster.theServiceOf(piece.owner) === null) return true
    const active = this.serviceConversations.theQueueOf(piece.owner)?.blocking
    return active?.length === 1 && active[0]?.piece === piece.piece
  }

  /** Whether `piece` waits, queued, at a service: its brief has never been handed over. */
  private queuedAtAService(piece: PieceRow): boolean {
    return piece.state === 'waiting' && this.roster.theServiceOf(piece.owner) !== null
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
        this.serviceStarts.letGoOfItsReservation(id, reservation),
      ),
    )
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

  private readonly wakeUpArming: WakeUpArming = new WakeUpArming(() => this.deps, {
    aWindowSeesIt: (...args) => this.aWindowSeesIt(...args),
    emit: (...args) => this.emit(...args),
    forgetItsWakeUp: (...args) => this.forgetItsWakeUp(...args),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    itsCalendar: (...args) => this.itsCalendar(...args),
    itsEvidence: (...args) => this.serviceStarts.itsEvidence(...args),
    itsTimeCame: (...args) => this.wakeUpRuns.itsTimeCame(...args),
    keepItsAttempts: (...args) => this.serviceStarts.keepItsAttempts(...args),
    keepScheduleReservation: (...args) => this.keepScheduleReservation(...args),
    keptStopped: (...args) => this.finalizeAndArchive.keptStopped(...args),
    letGoOfItsMissedJobs: (...args) => this.wakeUpRuns.letGoOfItsMissedJobs(...args),
    letGoOfItsReservation: (...args) => this.serviceStarts.letGoOfItsReservation(...args),
    planItsWake: (...args) => this.wakeUpArming.planItsWake(...args),
    reserveItsStart: (...args) => this.serviceStarts.reserveItsStart(...args),
    sayWhatIsScheduled: (...args) => this.sayWhatIsScheduled(...args),
    sayWhatItIsNotStartedFor: (...args) => this.sayWhatItIsNotStartedFor(...args),
    startable: (...args) => this.resuming.startable(...args),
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

  placeTheWakeUpsAgain(): void {
    return this.wakeUpArming.placeTheWakeUpsAgain()
  }

  private warnOfWakeRejudgmentFailure(conversation: string, error: unknown): void {
    console.warn(
      `runtime host could not judge ${conversation}'s wake-up again: ${errorMessage(error)}`,
    )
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
      this.wakeUpArming.setItsWakeUpTimer(conversation, wakeUp, 0)
    }
  }

  private forgetItsWakeUp(conversation: string): void {
    const wakeUp = this.wakeUps.get(conversation)
    if (wakeUp === undefined) return
    if (wakeUp.timer !== null) clearTimeout(wakeUp.timer)
    this.wakeUps.delete(conversation)
    if (this.wakeUpsDue.get(conversation) === wakeUp) this.wakeUpsDue.delete(conversation)
  }

  private readonly wakeUpRuns: WakeUpRuns = new WakeUpRuns(() => this.deps, {
    appendIntoItsLedger: (...args) => this.ledgerWrites.appendIntoItsLedger(...args),
    armItsWakeUp: (...args) => this.wakeUpArming.armItsWakeUp(...args),
    ensureRunning: (...args) => this.deliveryAndWindow.ensureRunning(...args),
    forgetItsWakeUp: (...args) => this.forgetItsWakeUp(...args),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    itsSavedKeyCannotBeRead: (...args) => this.itsSavedKeyCannotBeRead(...args),
    keepScheduleReservation: (...args) => this.keepScheduleReservation(...args),
    keptStopped: (...args) => this.finalizeAndArchive.keptStopped(...args),
    letGoOfItsReservation: (...args) => this.serviceStarts.letGoOfItsReservation(...args),
    limitAccountOf: (...args) => this.limitHold.limitAccountOf(...args),
    nameByItsWork: (...args) => this.nameByItsWork(...args),
    planItsWake: (...args) => this.wakeUpArming.planItsWake(...args),
    reserveItsStart: (...args) => this.serviceStarts.reserveItsStart(...args),
    setItsWakeUpTimer: (...args) => this.wakeUpArming.setItsWakeUpTimer(...args),
    stallWhatItsJobWouldHaveDriven: (...args) =>
      this.startupAfterRestart.stallWhatItsJobWouldHaveDriven(...args),
    startable: (...args) => this.resuming.startable(...args),
    stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    theResetItWaitsFor: (...args) => this.limitHold.theResetItWaitsFor(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    waitForItsKey: (...args) => this.waitForItsKey(...args),
    wakeReconciliationRecipient: (...args) =>
      this.reconciliationNotices.wakeReconciliationRecipient(...args),
    writeWhileNothingRunsIt: (...args) => this.ledgerWrites.writeWhileNothingRunsIt(...args),
    aWakeUpHoldsATurn: () => this.aWakeUpHoldsATurn,
    setAWakeUpHoldsATurn: (value) => {
      this.aWakeUpHoldsATurn = value
    },
    afterALimitResetsMs: () => this.limitHold.afterALimitResetsMs,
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
    if (this.serviceConversations.isAServicesAgent(input.profileId ?? DEFAULT_PROFILE_ID)) {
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
      const cwd = this.deps.door.workingFolder(
        spawn.profileId,
        input.cwd,
        selected,
        firstGive.label,
      )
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
      const queued = this.givenWork.briefForTheNextStart(firstGive, {
        ownerId: agentCallerId(spawn.giverSessionId),
      })
      this.queuedDeliveries.recordTheGive(id, firstGive, queued.messageId, null, {
        conversation,
        queued,
      })
      input = { ...input, cwd }
    }
    const slot = this.firstMessageStarts.refusalsTranslated(() =>
      this.launching.reserve(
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
      await this.giveWorkDoors.saveItsProvider(
        input.profileId ?? DEFAULT_PROFILE_ID,
        input.provider,
      )
    }
    try {
      return await this.startSession(slot, input, sink ?? NO_SURFACE, spawn, recordingGive)
    } catch (error) {
      await this.launching.cleanUpAFailedStart(slot, error)
      if (recordingGive) {
        this.theWorldMoved('conversations')
        this.theWorldMoved('agents')
      }
      throw this.firstMessageStarts.refusalTranslated(
        this.aRefusalAPersonReads(error, id, false, input.provider),
      )
    } finally {
      slot.settle()
    }
  }

  private aRefusalAPersonReads(
    failed: unknown,
    id: string,
    reopening = false,
    provider = this.giveWorkDoors.theProviderOfConversation(id),
  ): unknown {
    return aRefusalAPersonReads(
      (conversation) => this.addressOf(conversation),
      provider,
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
    profileExecution: () => this.roster.read,
    profileExecutionConflicts: () => this.roster.conflicts,
    calledUnder: (conversation, piece, agent) => this.calledUnder(conversation, piece, agent),
    cardFor: (slot, reads, seeHeldPiece) => this.workCardReads.cardFor(slot, reads, seeHeldPiece),
    cardReads: () => this.workCardReads.cardReads(),
    commandedNow: (target) => this.deliveryAndWindow.commandedNow(target),
    itGaveItToAService: (row, by) => this.serviceConversations.itGaveItToAService(row, by),
    itsProvider: (profileSlug) => this.giveWorkDoors.itsProvider(profileSlug),
    mayInterrupt: (sessionId) => this.mayInterrupt(sessionId),
    now: () => this.now(),
    openWorkOfEach: (conversations) => this.openWorkOfEach(conversations),
    profileOf: (conversation) => this.profileOf(conversation),
    providerUsage: () => this.providerUsage(),
    readQuestionFailure: (holder, asker) => this.reconciliation.readQuestionFailure(holder, asker),
    startable: (sessionId) => this.resuming.startable(sessionId),
    stoppedCard: (stopped, reads, seeHeldPiece) =>
      this.workCardReads.stoppedCard(stopped, reads, seeHeldPiece),
    stoppedCardFor: (sessionId, _by, _me) => this.workCardReads.stoppedCardFor(sessionId, _by, _me),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    theServiceAgent: (profile) => this.serviceConversations.theServiceAgent(profile),
    theServiceOf: (conversation, rootlessReading) =>
      this.roster.theServiceOf(conversation, rootlessReading),
    usageWindowsSeen: () => this.usageWindowsSeen(),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    workThatNames: (conversation, unread) => this.serviceStarts.workThatNames(conversation, unread),
  })

  agentsVisibleTo(
    _by: Caller,
    _me: string | null,
    input: DirectoryPageInput = {},
  ): Promise<AgentsListed> {
    return this.agentDirectoryReads.agentsVisibleTo(_by, _me, input)
  }

  archivedVisibleTo(
    _by: Caller,
    _me: string | null,
    input: DirectoryPageInput = {},
  ): Promise<ArchivedListed> {
    return this.agentDirectoryReads.archivedVisibleTo(_by, _me, input)
  }

  whenItWasArchived(id: string): number | null {
    return this.agentDirectoryReads.whenItWasArchived(id)
  }

  whatThePersonCanEnd(id: string): WhatThePersonCanEnd {
    return this.agentDirectoryReads.whatThePersonCanEnd(id)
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

  agentStatus(id: string, by: Caller, me: string): Promise<AgentStatusRead | null> {
    return this.agentDirectoryReads.agentStatus(id, by, me)
  }

  agentCards(ids: readonly string[]): Promise<ReadonlyMap<string, AgentCard | null>> {
    return this.agentDirectoryReads.agentCards(ids)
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

  profilesCalled(called: string): readonly string[] {
    return this.agentDirectoryReads.profilesCalled(called)
  }

  /** Read an agent’s conversations and work; keep the existing standing-rules check. */
  agentRecord(profile: string, by: Caller, me: string | null): AgentRecordReading {
    const identity = this.deps.store.agentIdentityOf(profile)
    if (identity === null) return { is: 'no-agent-by-that-name' }
    const agent = this.agentDirectoryReads.profileReport(identity)
    const itself = me === null ? [] : this.deliveryAndWindow.theIdsItStandsFor(me)
    const unread = rowsUnreadOnce()
    const inReach = this.deps.store.conversationsOf(agent.profile)
    const shown = inReach.slice(0, CONVERSATIONS_ON_A_RECORD)
    const agentOf = oncePerAnswer((conversation) => this.whatToCallTheConversation(conversation))
    const conversations = shown.map((one): ConversationOnARecord => {
      const archivedAt = this.archived.archivedAt(one.conversation)
      return {
        conversation: one.conversation,
        named: this.serviceStarts.workThatNames(one.conversation, unread),
        startedBy: this.agentDirectoryReads.whoStartedIt(one, itself, agentOf, unread),
        startedAt: one.startedAt,
        lastChangedAt: one.lastActiveAt,
        inItsPlace: this.agentDirectoryReads.whoStandsInItsPlace(one.conversation, unread),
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

  // ── the pieces a conversation holds and gave, taking one back, and replies (393, S2 + S3) ───────

  pieceBoard(
    sessionId: string,
    given?: (unread: RowsUnread) => readonly PieceRow[],
    waits?: WaitReadForAnswer,
  ): PieceBoard {
    return this.workReads.pieceBoard(sessionId, given, waits)
  }

  /**
   * The board for `list_tasks`: with a window worker its given half is folded there, and only what
   * the listing can show comes back, with `endedNotListed` counting the rest.
   */
  async listedBoard(
    sessionId: string,
    asked: ListingAsked,
    kept: ReadonlySet<string>,
  ): Promise<{ board: PieceBoard; endedNotListed: Readonly<Record<string, number>> }> {
    const onMain = () => ({ board: this.pieceBoard(sessionId), endedNotListed: {} })
    if (this.deps.windowReader === undefined) return onMain()
    const givers = [...this.deliveryAndWindow.theIdsItStandsFor(sessionId)]
    const given = await this.windowReads
      .query({ kind: 'board-given', givers, ...asked, kept: [...kept] }, (result) => {
        if (result.kind !== 'board-given') throw new WindowReadUnavailable()
        return result.given
      })
      .catch(() => undefined)
    if (given === undefined) return onMain()
    const waits = await this.prepareWorkWaits([
      sessionId,
      ...given.value.rows.filter((row) => TASK_IS_OPEN[row.state]).map((row) => row.owner),
    ])
    return {
      board: this.pieceBoard(sessionId, (unread) => readWindowFact(given, unread).rows, waits),
      endedNotListed: given.value.rest,
    }
  }

  pieceRecord(sessionId: string, spelled: string, selection?: TaskRecordSelection): PieceRecord {
    return this.workReads.pieceRecord(sessionId, spelled, selection)
  }

  pieceRecordForRead(
    sessionId: string,
    spelled: string,
    selection?: TaskRecordSelection,
  ): Promise<PieceRecord> {
    return this.workReads.pieceRecordForRead(sessionId, spelled, selection)
  }

  pieceIdForAddress(spelled: string): string | null {
    return this.pieceNamed(spelled)?.piece ?? null
  }

  listConversationTasks(input: ConversationTasksInput) {
    return listConversationTasks(input, this.deps.store, (id) =>
      this.serviceStarts.itIsAService(id),
    )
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

  private readonly pieceEndings: PieceEndings = new PieceEndings(() => this.deps, {
    aPersonMayCloseIt: (...args) => this.aPersonMayCloseIt(...args),
    aServiceMayTakeItsNext: (...args) => this.serviceConversations.aServiceMayTakeItsNext(...args),
    aStoppedConversation: (...args) => this.resuming.aStoppedConversation(...args),
    addressOf: (...args) => this.addressOf(...args),
    commandedNow: (...args) => this.deliveryAndWindow.commandedNow(...args),
    endThePiece: (...args) => this.actionsAndTakeBacks.endThePiece(...args),
    heldBy: (...args) => this.givenWork.heldBy(...args),
    heldTaskLines: (...args) => this.givenWork.heldTaskLines(...args),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    itIsAService: (...args) => this.serviceStarts.itIsAService(...args),
    aGiveLeftUnsent: (...args) => this.giveWorkDoors.aGiveLeftUnsent(...args),
    itsGiversWaitMayHaveMoved: (...args) => this.changeTracking.itsGiversWaitMayHaveMoved(...args),
    itsHolderStoppedWith: (...args) => this.itsHolderStoppedWith(...args),
    nameByItsWork: (...args) => this.nameByItsWork(...args),
    oneWaitReadPerAnswer: (...args) => this.perAnswerReads.oneWaitReadPerAnswer(...args),
    pieceNamed: (...args) => this.pieceNamed(...args),
    publishOurs: (...args) => this.publishOurs(...args),
    publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
    queuedAtAService: (...args) => this.queuedAtAService(...args),
    rebuiltFromItsRow: (...args) => this.movesAndAnswers.rebuiltFromItsRow(...args),
    settlePieceBeforeUse: (...args) => this.givenWork.settlePieceBeforeUse(...args),
    stopTheTurnItWaitsBehind: (...args) => this.stopAsks.stopTheTurnItWaitsBehind(...args),
    takeBackTheHeldMessages: (...args) => this.pieceEndings.takeBackTheHeldMessages(...args),
    takeBackWhatALaterFactMadeFalse: (...args) =>
      this.actionsAndTakeBacks.takeBackWhatALaterFactMadeFalse(...args),
    takeQueued: (...args) => this.heldQueue.takeQueued(...args),
    theIdsItStandsFor: (...args) => this.deliveryAndWindow.theIdsItStandsFor(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    thePieceItIsOn: (...args) => this.serviceConversations.thePieceItIsOn(...args),
    thePieceItIsOnFor: (...args) => this.serviceConversations.thePieceItIsOnFor(...args),
    theServiceOf: (...args) => this.roster.theServiceOf(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    writeIntoItsLedger: (...args) => this.ledgerWrites.writeIntoItsLedger(...args),
    writeRecord: (...args) => this.registration.writeRecord(...args),
    writeThePiecesEnding: (...args) => this.actionsAndTakeBacks.writeThePiecesEnding(...args),
    acceptedWithoutReceipt: () => this.acceptedWithoutReceipt,
    heldAtAStop: () => this.heldAtAStop,
    interruptWaitMs: () => this.interruptWaitMs,
    now: () => this.now,
    slots: () => this.slots,
    startupRepairs: () => this.startupRepairs,
    stopsOnTheirWay: () => this.stopsOnTheirWay,
    workReads: () => this.workReads,
  })

  private readonly pieceUpdateDelivery = new PieceUpdateDelivery(() => this.deps, {
    deliverWhenItRuns: (...args) => this.deliveryAndWindow.deliverWhenItRuns(...args),
    deliveryWaitMs: () => this.deliveryWaitMs,
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    itsGiveStillWaits: (...args) => this.pieceEndings.itsGiveStillWaits(...args),
    queueMessage: (...args) => this.queueMessage(...args),
    slots: () => this.slots,
    somethingIsOnItsWayTo: (...args) => this.somethingIsOnItsWayTo(...args),
    takeBackWhatALaterFactMadeFalse: (...args) =>
      this.actionsAndTakeBacks.takeBackWhatALaterFactMadeFalse(...args),
    takesADeliveryNow: (...args) => this.takesADeliveryNow(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    theWorkOnItsWayTo: (...args) => this.heldQueue.theWorkOnItsWayTo(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
  })

  takeBackPiece(
    input: { readonly piece: string; readonly reason?: string },
    by: Caller,
  ): Promise<TakeBackOutcome> {
    return this.pieceEndings.takeBackPiece(input, by)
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
    return (
      this.workCardReads.theWorkThatStopped([held], this.perAnswerReads.oneWaitReadPerAnswer())
        .length > 0
    )
  }

  /** `undefined` for an ordinary agent; `null` when a service has no readable active piece. */
  servicePieceForStatus(owner: string): string | null | undefined {
    if (this.roster.theServiceOf(owner) === null) return undefined
    return this.pieceEndings.thePieceAServiceIsOn(owner)
  }

  /** Whether this conversation has a profile whose memory it may save to. */
  maySaveMemory(sessionId: string): boolean {
    return this.profileOf(sessionId) !== null
  }

  replyToParent(
    input: Parameters<WorkReply['replyToParent']>[0],
    by: Caller,
  ): Promise<ReplyOutcome> {
    return this.workReply.replyToParent(input, by)
  }

  private readonly workReply: WorkReply = new WorkReply(() => this.deps, {
    slots: () => this.slots,
    startupRepairs: () => this.startupRepairs,
    heldAtAStop: () => this.heldAtAStop,
    now: () => this.now(),
    pieceNamed: (spelled) => this.pieceNamed(spelled),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    settlePieceBeforeUse: (spelled) => this.givenWork.settlePieceBeforeUse(spelled),
    keptFor: (...args) => this.questionDelivery.keptFor(...args),
    publishOurs: (session, event) => this.publishOurs(session, event),
    queueMessage: (sessionId, text, by, attachments, kind, facts, says, onRecipient) =>
      this.queueMessage(sessionId, text, by, attachments, kind, facts, says, onRecipient),
    sendFailedAfterRecording: (error) => this.giveWorkDoors.sendFailedAfterRecording(error),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    requireToCommand: (sessionId, by) => this.callerGates.requireToCommand(sessionId, by),
    takeLedgerOrdinal: (session) => this.registration.takeLedgerOrdinal(session),
    rememberLedgerOrdinal: (...args) => this.registration.rememberLedgerOrdinal(...args),
    recordWorkReply: (reply) => this.workReplies.recordWorkReply(reply),
    writeTheRecord: (sessionId, table, write) =>
      this.pieceEndings.writeTheRecord(sessionId, table, write),
    showWhatIsDown: (entry, show) => this.pieceEndings.showWhatIsDown(entry, show),
    theHeldMessagesCarrying: (piece, slot) =>
      this.pieceEndings.theHeldMessagesCarrying(piece, slot),
    takeBackTheHeldMessages: (piece, held) =>
      this.pieceEndings.takeBackTheHeldMessages(piece, held),
    emitOurs: (session, message) => this.emitOurs(session, message),
    theWorldMoved: (what) => this.theWorldMoved(what),
    takeBackWhatALaterFactMadeFalse: (piece, fact) =>
      this.actionsAndTakeBacks.takeBackWhatALaterFactMadeFalse(piece, fact),
    whyWhatIsHeldWaits: (sessionId) => this.whyWhatIsHeldWaits(sessionId),
    receiptForSend: (facts) => this.receiptForSend(facts),
    reconcileWork: (holders) => this.reconciliation.reconcileWork(holders),
  })

  private readonly questionDelivery: QuestionDelivery = new QuestionDelivery(() => this.deps, {
    afterWhatArrivedFirst: (...args) => this.deliveryAndWindow.afterWhatArrivedFirst(...args),
    ensureRunning: (...args) => this.deliveryAndWindow.ensureRunning(...args),
    howItsQuestionEnded: (...args) => this.movesAndAnswers.howItsQuestionEnded(...args),
    keptStopped: (...args) => this.finalizeAndArchive.keptStopped(...args),
    keptUntilItStarts: (...args) => this.serviceStarts.keptUntilItStarts(...args),
    limitAccountOf: (...args) => this.limitHold.limitAccountOf(...args),
    oneLedgerReadPerAnswer: (...args) => this.perAnswerReads.oneLedgerReadPerAnswer(...args),
    oneOwedReadPerAnswer: (...args) => this.perAnswerReads.oneOwedReadPerAnswer(...args),
    onePieceAsItStandsNow: (...args) => this.turnWords.onePieceAsItStandsNow(...args),
    publishOurs: (...args) => this.publishOurs(...args),
    queueMessage: (...args) => this.queueMessage(...args),
    recordOurs: (...args) => this.askRecording.recordOurs(...args),
    sendFailedAfterRecording: (...args) => this.giveWorkDoors.sendFailedAfterRecording(...args),
    stateOfARecordedMessage: (...args) => this.stateOfARecordedMessage(...args),
    takesADeliveryNow: (...args) => this.takesADeliveryNow(...args),
    theIdsItStandsFor: (...args) => this.deliveryAndWindow.theIdsItStandsFor(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    theResetItWaitsFor: (...args) => this.limitHold.theResetItWaitsFor(...args),
    theServiceOf: (...args) => this.roster.theServiceOf(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    answersOnTheirWay: () => this.answersOnTheirWay,
    keptFiles: () => this.keptFiles,
    ledgerWrites: () => this.ledgerWrites,
    now: () => this.now,
    slots: () => this.slots,
  })

  titleTheOlderFiles(): Promise<{ titled: number; retitled: number }> {
    return this.keptFiles.titleTheOlderFiles()
  }

  private readonly ledgerWrites = new LedgerWrites(() => this.deps, {
    launches: () => this.launches,
    lookingAtItsRecord: () => this.lookingAtItsRecord,
    slots: () => this.slots,
    isAskedOfItsServer: (sessionId) => this.serverConversations.isAskedOfItsServer(sessionId),
    closeOffersForRecordedHandoff: (session, handoff) =>
      this.movesAndAnswers.closeOffersForRecordedHandoff(session, handoff),
    sayWhenItsWorkMoved: (conversation) => this.stallNotices.sayWhatMoved(conversation),
    askOnceTheQueueLeftItUndriven: (session) =>
      this.askRecording.askOnceTheQueueLeftItUndriven(session),
    grantsOf: (conversation) => this.grantsOf(conversation),
    startupRepairs: () => this.startupRepairs,
    flushQueued: (session) => this.flushQueued(session),
    givenBriefNoticeStillGoes: (pieceId, noticeId) =>
      this.wakeUpRuns.givenBriefNoticeStillGoes(pieceId, noticeId),
    now: () => this.now(),
    originOf: (by) => this.sendNotices.originOf(by),
    publishOurs: (session, event) => this.publishOurs(session, event),
    rememberWordsHeldAtAStop: (sessionId, held) => this.rememberWordsHeldAtAStop(sessionId, held),
    settleBeforeUse: (owner) => this.startupAfterRestart.settleBeforeUse(owner),
    thePieceTheseWordsDrive: (recipient, facts) =>
      this.sendBlock.thePieceTheseWordsDrive(recipient, facts),
    theWorldMoved: (what) => this.theWorldMoved(what),
    withCurrentAgentState: (message) => this.withCurrentAgentState(message),
    writeRecord: (sessionId, table, write) =>
      this.registration.writeRecord(sessionId, table, write),
    writeTheRecord: (sessionId, table, write) =>
      this.pieceEndings.writeTheRecord(sessionId, table, write),
    ledgerAppends: () => this.ledgerAppends,
    repairingStartup: () => this.repairingStartup,
    isTheAssistant: (conversation) => this.assistant.isIt(conversation),
    profileOf: (conversation) => this.profileOf(conversation),
  })

  private rememberWordsHeldAtAStop(sessionId: string, held: QueuedMessage): void {
    if (!this.launches.closed) {
      this.heldAtAStop.set(sessionId, [...(this.heldAtAStop.get(sessionId) ?? []), held])
    }
  }

  // ── a question finds a person, and a permission never travels (394, S4) ────────────────────────

  withdrawQuestion(input: { requestId: string }, by: Caller): WithdrawQuestionOutcome {
    return this.questionDelivery.withdrawQuestion(input, by)
  }

  private readonly questionsItRaises: QuestionsItRaises = new QuestionsItRaises(() => this.deps, {
    reconcileWork: (holders) => this.reconciliation.reconcileWork(holders),
    aPersonsWindowTakesIt: (sessionId, window) =>
      this.deliveryAndWindow.aPersonsWindowTakesIt(sessionId, window),
    answersOnTheirWay: () => this.answersOnTheirWay,
    appendInTheTransaction: (conversation, event) =>
      this.actionsAndTakeBacks.appendInTheTransaction(conversation, event),
    deliverQuestion: (asked, parent, verdict) =>
      this.questionDelivery.deliverQuestion(asked, parent, verdict),
    emitOurs: (session, message) => this.emitOurs(session, message),
    ensureRunning: (sessionId, window) => this.deliveryAndWindow.ensureRunning(sessionId, window),
    headOf: (text, limit) => headOf(text, limit),
    heldBy: (conversation) => this.givenWork.heldBy(conversation),
    holdUntilItStarts: (sessionId, text, facts, kind, kept, id, left) =>
      this.ledgerWrites.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left),
    itIsAService: (conversation) => this.serviceStarts.itIsAService(conversation),
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    nameByItsWorkUnder: (conversation, piece) => this.nameByItsWorkUnder(conversation, piece),
    now: () => this.now(),
    pieceNamed: (spelled) => this.pieceNamed(spelled),
    prepareFilesForSend: (sender, paths, piece) => this.prepareFilesForSend(sender, paths, piece),
    prepareTextForSend: (sender, field, text, piece) =>
      this.prepareTextForSend(sender, field, text, piece),
    questionDestination: (address) => this.questionDestination(address),
    queueMessage: (sessionId, text, by, attachments, kind, facts, says, onRecipient) =>
      this.queueMessage(sessionId, text, by, attachments, kind, facts, says, onRecipient),
    receiptForSend: (facts) => this.receiptForSend(facts),
    startsOnceItsServerIsBack: (id) => this.startsOnceItsServerIsBack(id),
    recordAskRows: (session, events) => this.askRecording.recordRows(session, events),
    rememberWordsHeldAtAStop: (sessionId, held) => this.rememberWordsHeldAtAStop(sessionId, held),
    runsNow: (sessionId) => this.runsNow(sessionId),
    sendFailedAfterRecording: (error) => this.giveWorkDoors.sendFailedAfterRecording(error),
    slots: () => this.slots,
    takesADeliveryNow: (sessionId) => this.takesADeliveryNow(sessionId),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    theStopForAHeldAnswer: (asker, messageId, stopAs) =>
      this.stopAsks.theStopForAHeldAnswer(asker, messageId, stopAs),
    theWorldMoved: (what) => this.theWorldMoved(what),
    whereAnAnswerCameFromSaid: (asker, requestId, answerer) =>
      this.questionDelivery.whereAnAnswerCameFromSaid(asker, requestId, answerer),
    withWhatItsStopLeft: (asked) => this.stopAsks.withWhatItsStopLeft(asked),
    wordsThisAppHolds: (sessionId, text, facts, kind, id, left) =>
      this.ledgerWrites.wordsThisAppHolds(sessionId, text, facts, kind, id, left),
    writeRecord: (sessionId, table, write) =>
      this.registration.writeRecord(sessionId, table, write),
  })

  raiseAQuestion(...asked: Parameters<QuestionsItRaises['raiseAQuestion']>): Promise<AskOutcome> {
    return this.questionsItRaises.raiseAQuestion(...asked)
  }

  private readonly actionsAndTakeBacks = new ActionsAndTakeBacks(() => this.deps, {
    slots: () => this.slots,
    heldAtAStop: () => this.heldAtAStop,
    ledgerWrites: () => this.ledgerWrites,
    startupRepairs: () => this.startupRepairs,
    now: () => this.now(),
    aPersonAnswersAQuestionThisAppAsked: (askedBy, requestId, asked, response, by) =>
      this.movesAndAnswers.aPersonAnswersAQuestionThisAppAsked(
        askedBy,
        requestId,
        asked,
        response,
        by,
      ),
    keepFilesForSend: (conversation, spelled) =>
      this.questionDelivery.keepFilesForSend(conversation, spelled),
    pieceForPersonOrParentAsk: (conversation, named, who) =>
      this.questionsItRaises.pieceForPersonOrParentAsk(conversation, named, who),
    prepareTextForSend: (sender, field, text, piece) =>
      this.prepareTextForSend(sender, field, text, piece),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    raiseAQuestion: (input, by) => this.raiseAQuestion(input, by),
    recordMadeFiles: (piece, files, addedBy, at) =>
      this.questionDelivery.recordMadeFiles(piece, files, addedBy, at),
    settleBeforeUse: (owner) => this.startupAfterRestart.settleBeforeUse(owner),
    takeQueuedBack: (session, queued, why) =>
      this.pieceEndings.takeQueuedBack(session, queued, why),
    theWordsOf: (askedBy, requestId) => this.questionsItRaises.theWordsOf(askedBy, requestId),
    theWorldMoved: (what) => this.theWorldMoved(what),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    whatWaitsForItsStart: (sessionId, messageId) =>
      this.pieceEndings.whatWaitsForItsStart(sessionId, messageId),
    whatItsLedgerHoldsForItsStart: (sessionId) =>
      this.pieceEndings.whatItsLedgerHoldsForItsStart(sessionId),
    writeIntoItsLedger: (sessionId, row, landed) =>
      this.ledgerWrites.writeIntoItsLedger(sessionId, row, landed),
    writeRecord: (sessionId, table, write) =>
      this.registration.writeRecord(sessionId, table, write),
    writeTheRecord: (sessionId, table, write) =>
      this.pieceEndings.writeTheRecord(sessionId, table, write),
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

  private readonly stallNotices = new StallNotices(() => this.deps, {
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    arrivals: () => this.arrivals,
    askAgainOnceItArrived: () => this.askAgainOnceItArrived,
    heldAsLastRead: () => this.heldAsLastRead,
    launches: () => this.launches,
    slots: () => this.slots,
    startComingAfterTheRestart: () => this.startComingAfterTheRestart,
    aTurnRunsIn: (session) => this.stopAsks.aTurnRunsIn(session),
    ensureRunning: (sessionId, window) => this.deliveryAndWindow.ensureRunning(sessionId, window),
    tellOnceItsServerIsBack: (id) => this.serverConversations.tellOnceItsServerIsBack(id),
    itIsToldNow: (id) => this.serverConversations.owedWord.delete(id),
    keptStopped: (sessionId) => this.finalizeAndArchive.keptStopped(sessionId),
    itIsArchived: (sessionId) => this.isArchivedOrBeing(sessionId),
    archivedAt: (sessionId) => this.archived.archivedAt(sessionId),
    limitAccountOf: (conversation, at) => this.limitHold.limitAccountOf(conversation, at),
    now: () => this.now(),
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    nameByItsWorkUnder: (conversation, piece) => this.nameByItsWorkUnder(conversation, piece),
    oneWaitReadPerAnswer: (ledger, workOut) =>
      this.perAnswerReads.oneWaitReadPerAnswer(undefined, ledger, workOut),
    oneStateLedgerReadPerAnswer: () => this.perAnswerReads.oneStateLedgerReadPerAnswer(),
    piecesCoveredByProviderFailureNotice: (holder) =>
      this.reconciliation.piecesCoveredByProviderFailureNotice(holder),
    publishOurs: (session, event) => this.publishOurs(session, event),
    queueMessage: (sessionId, text, by, attachments, kind, facts) =>
      this.queueMessage(sessionId, text, by, attachments, kind, facts),
    runsNow: (sessionId) => this.runsNow(sessionId),
    startable: (sessionId) => this.resuming.startable(sessionId),
    theExchangeShownWith: (piece) => this.serviceStarts.theExchangeShownWith(piece),
    theIdsItStandsFor: (sessionId) => this.deliveryAndWindow.theIdsItStandsFor(sessionId),
    openWorkGivenBy: (givers) => this.openWorkGivenBy(givers),
    openWorkOfEach: (conversations, onBusy) => this.openWorkOfEach(conversations, onBusy),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    theResetItWaitsFor: (provider, account) => this.limitHold.theResetItWaitsFor(provider, account),
    theWorldMoved: (what) => this.theWorldMoved(what),
    whatStillRunsIn: (sessionId) => this.whatStillRunsIn(sessionId),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    upSince: () => this.upSince,
    repairingStartup: () => this.repairingStartup,
  })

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
    this.listingsAndWindowReads.waitingCountMayHaveMoved()
  }

  /** What a person is asked came or ended: their number doesn't wait for the next count. */
  private countWhatWaitsNow(): void {
    this.listingsAndWindowReads.waitingCountMayHaveMoved(true)
  }

  waitingOnAPerson(): number {
    return this.listingsAndWindowReads.waitingOnAPerson()
  }

  get waitingRowsUnread(): number {
    return this.listingsAndWindowReads.waitingRowsUnread
  }

  tellTheWaitingCount(): number | null {
    return this.listingsAndWindowReads.tellTheWaitingCount()
  }

  /** This run's publisher, after another connection's commit is heard. */
  currentEpoch(): PublicationEpoch {
    this.deps.store.checkCommitted()
    return this.publicationEpoch
  }

  /** The asks against agents' rules still waiting, read once per version of the person's queue. */
  private instructionAsksNow(): readonly InstructionAskWaiting[] {
    return this.listingsAndWindowReads.instructionAsksCounted().rows
  }

  /** The MCP server requests still waiting, read once per version of the person's queue. */
  private mcpServerRequestsNow(): ReturnType<SessionStore['mcpServerRequestsWaiting']> {
    return this.listingsAndWindowReads.mcpServerRequestsCounted().rows
  }

  readForWindow<T>(
    answer: (floor?: ListingReadFloor & { refresh: boolean }) => T,
    kind?: 'routes' | 'listing',
  ): Promise<T> {
    return this.windowReading.readForWindow(answer, kind)
  }

  /** The person's questions, shared at the current version of the person's queue. */
  questionsForAPerson(): PersonsQuestionsRead<PersonsQuestion> {
    return this.workspaceAnswers.forAPerson('questionsForAPerson', () =>
      this.personsQuestions.questionsForAPerson(),
    )
  }

  /** The person's decisions, shared at the current version of the person's queue. */
  decisionsForAPerson(): LedgerWalk<PersonsDecision> {
    return this.workspaceAnswers.forAPerson('decisionsForAPerson', () =>
      this.personsQuestions.decisionsForAPerson(),
    )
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
      now: () => this.now(),
      forAPerson: (name, compose, complete) =>
        this.workspaceAnswers.forAPerson(name, compose, complete),
      instructionAsksNow: () => this.instructionAsksNow(),
      isCurrentLife: (session) => this.waitsStaleAndLevels.isCurrentLife(session),
      paused: () => this.everythingPaused.paused,
      whatItsSignInWaitsFor: (session) => this.waitsStaleAndLevels.whatItsSignInWaitsFor(session),
      limitAccountOf: (conversation, at) => this.limitHold.limitAccountOf(conversation, at),
      limitAccountSnapshot: () => this.limitHold.limitAccountSnapshot(),
      moveTheListing: () => this.moveTheListing(),
      prepareProviderLimitFacts: (walk, at, epoch, confirmedThrough) =>
        this.providerLimitReads.prepareProviderLimitFacts(walk, at, epoch, confirmedThrough),
      publishStateIfChanged: (session) => this.publishStateIfChanged(session),
      startsATurn: (...args) => this.heldQueue.startsATurn(...args),
      stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
      usageInUse: () => this.usageReadings.usageInUse(),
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
    return this.listingsAndWindowReads.mcpServerRequestsForAPerson().rows
  }

  stalledWorkForAPerson() {
    return this.listingsAndWindowReads.stalledWorkForAPerson()
  }

  stoppedWorkForAPerson() {
    return this.listingsAndWindowReads.stoppedWorkForAPerson()
  }

  private readonly reconciliation: Reconciliation = new Reconciliation(() => this.deps, {
    afterWhatArrivedFirst: (...args) => this.deliveryAndWindow.afterWhatArrivedFirst(...args),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    itsResultWaitsForItsNextStart: (...args) => this.itsResultWaitsForItsNextStart(...args),
    limitAccountOf: (...args) => this.limitHold.limitAccountOf(...args),
    nothingIsOnItsWayTo: (...args) => this.workCardReads.nothingIsOnItsWayTo(...args),
    oneStateLedgerReadPerAnswer: (...args) =>
      this.perAnswerReads.oneStateLedgerReadPerAnswer(...args),
    oneStateWorkOutReadPerAnswer: (...args) =>
      this.perAnswerReads.oneStateWorkOutReadPerAnswer(...args),
    oneWaitReadPerAnswer: (...args) => this.perAnswerReads.oneWaitReadPerAnswer(...args),
    prepareTextForSend: (...args) => this.prepareTextForSend(...args),
    questionConversation: (...args) => this.questionDelivery.questionConversation(...args),
    reconciliationMayWake: (...args) => this.reconciliationNotices.reconciliationMayWake(...args),
    reconciliationStoppedByPerson: (...args) =>
      this.reconciliationNotices.reconciliationStoppedByPerson(...args),
    takeQueuedBack: (...args) => this.pieceEndings.takeQueuedBack(...args),
    tellGiverOfItsUnstartedBrief: (...args) =>
      this.wakeUpRuns.tellGiverOfItsUnstartedBrief(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    theReplyIsOnItsWay: (...args) => this.theReplyIsOnItsWay(...args),
    theResetALimitsCutWaitsFor: (...args) => this.restartCuts.theResetALimitsCutWaitsFor(...args),
    theResetItWaitsFor: (...args) => this.limitHold.theResetItWaitsFor(...args),
    unsentCutOf: (owner) => this.restartCuts.unsentCutOf(owner),
    waitsForAMessage: (one) => this.restartCuts.waitsForAMessage(one),
    wakeReconciliationRecipient: (...args) =>
      this.reconciliationNotices.wakeReconciliationRecipient(...args),
    whyItNoLongerGoes: (...args) => this.heldQueue.whyItNoLongerGoes(...args),
    workRunningElsewhere: () => workRunningElsewhere(this),
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    launches: () => this.launches,
    now: () => this.now,
    reconciliationNotices: () => this.reconciliationNotices,
    reopeningForWhatWaited: () => this.reopeningForWhatWaited,
    slots: () => this.slots,
    upSince: () => this.upSince,
    workReconciler: () => this.workReconciler,
    windowReading: () => this.windowReading,
  })

  private readonly reconciliationNotices: ReconciliationNotices = new ReconciliationNotices(
    () => this.deps,
    {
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
      theIdsItStandsFor: (id) => this.deliveryAndWindow.theIdsItStandsFor(id),
      keptStopped: (id) => this.finalizeAndArchive.keptStopped(id),
      writeIntoItsLedger: (id, event, landed) =>
        this.ledgerWrites.writeIntoItsLedger(id, event, landed),
      itIsAService: (id) => this.serviceStarts.itIsAService(id),
      holdUntilItStarts: (id, text, facts, kind, kept, messageId) =>
        this.ledgerWrites.holdUntilItStarts(id, text, facts, kind, kept, messageId),
      runsNow: (id) => this.runsNow(id),
      ensureRunning: (id, window) => this.deliveryAndWindow.ensureRunning(id, window),
      takeQueuedBack: (session, queued, why) =>
        this.pieceEndings.takeQueuedBack(session, queued, why),
      theOneInItsPlace: (id) => this.deliveryAndWindow.theOneInItsPlace(id),
      reconciliationReading: (piece) => this.reconciliation.reconciliationReading(piece),
      reconciliationMayWake: (target) => this.reconciliationNotices.reconciliationMayWake(target),
      reconciliationWords: (piece, receipt) =>
        this.reconciliationNotices.reconciliationWords(piece, receipt),
      wakeReconciliationRecipient: (target, stillGoes) =>
        this.reconciliationNotices.wakeReconciliationRecipient(target, stillGoes),
      reconciliationNoticeStillGoes: (target, messageId, piece) =>
        this.reconciliation.reconciliationNoticeStillGoes(target, messageId, piece),
      aCircleStands: (row, waitKey) => this.reconciliation.aCircleStands(row.piece, waitKey, row),
      providerFailureReceipt: (receipts, target, episode) =>
        this.reconciliation.providerFailureReceipt(receipts, target, episode),
      providerFailureRecipients: (holder, episode, newest) =>
        this.reconciliation.providerFailureRecipients(holder, episode, newest),
      reconciliationStoppedByPerson: (target) =>
        this.reconciliationNotices.reconciliationStoppedByPerson(target),
      restartWakes: () => this.restartWakes,
      setRestartWakes: (wake) => {
        this.restartWakes = wake
      },
      lastPacedStart: () => this.lastPacedStart,
      setLastPacedStart: (at) => {
        this.lastPacedStart = at
      },
      startGapMs: () => this.startGapMs,
    },
  )

  providerFailureForItsAsker(
    holder: string,
    asker: string,
  ): NonNullable<PieceRow['providerTurnFailure']> | null {
    return this.reconciliation.providerFailureForItsAsker(holder, asker)
  }

  workIncidentsForAPerson(): LedgerWalk<WorkIncident> {
    return this.windowIncidentReads.run(() =>
      this.listingsAndWindowReads.readWorkIncidentsForAPerson(),
    )
  }

  private readonly listingsAndWindowReads: ListingsAndWindowReads = new ListingsAndWindowReads(
    () => this.deps,
    {
      aCircleStands: (...args) => this.reconciliation.aCircleStands(...args),
      askTheFlush: (...args) => this.changeTracking.askTheFlush(...args),
      beginTheDeferredStartup: (...args) => this.beginTheDeferredStartup(...args),
      decisionsForAPerson: () => this.decisionsForAPerson(),
      forAPerson: (...args) => this.workspaceAnswers.forAPerson(...args),
      identityUseNow: (identities) => this.agentKnowledge.identityUseNow(identities),
      incidentsForWindow: this.windowReading.incidentsForWindow,
      initialReconciliation: () => this.initialReconciliation,
      itsHolderIsStopped: (holder, answer) => this.workCardReads.itsHolderIsStopped(holder, answer),
      moveThePersons: () => this.moveThePersons(),
      nameByItsWorkUnder: (conversation, piece) => this.nameByItsWorkUnder(conversation, piece),
      now: () => this.now(),
      oneCallingPerAnswer: () => this.perAnswerReads.oneCallingPerAnswer(),
      oneNamingPerAnswer: (...args) => this.perAnswerReads.oneNamingPerAnswer(...args),
      questionsForAPerson: () => this.questionsForAPerson(),
      readConversationIdentity: (...args) => this.readConversationIdentity(...args),
      readForWindow: (...args) => this.readForWindow(...args),
      reconciliationReading: (...args) => this.reconciliation.reconciliationReading(...args),
      reconciliationReceiptsFor: (...args) =>
        this.reconciliation.reconciliationReceiptsFor(...args),
      resumesTheInterruptedPiece: (...args) => this.restartCuts.resumesTheInterruptedPiece(...args),
      runningStateOf: (...args) => this.listingReads.runningStateOf(...args),
      shown: (...args) => this.workspaceReads.shown(...args),
      theIdsItStandsFor: (...args) => this.deliveryAndWindow.theIdsItStandsFor(...args),
      theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
      theListing: (...args) => this.theListing(...args),
      whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
      windowReads: () => this.windowReads,
      windowRoutingReads: () => this.windowRoutingReads,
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

  personsQueue(): Promise<PersonsQueueAnswer> {
    return this.listingsAndWindowReads.personsQueue()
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

  /**
   * What `givers` gave that is still open. Each giver's fold reads every ledger it gave to, so with
   * a window worker it is folded there, and comes back without briefs (reading one throws, as an
   * incident read's does); without one, here and at once.
   */
  openWorkGivenBy(
    givers: readonly string[],
    onBusy?: 'throw',
  ): readonly PieceRow[] | Promise<readonly PieceRow[]> {
    const here = () =>
      givers.flatMap((giver) => this.deps.store.piecesGivenBy(giver, undefined, 'open'))
    if (this.deps.windowReader === undefined || givers.length === 0) return here()
    return this.givenWorkInReader(givers)
      .then((fact) => withoutBrief(readWindowFact(fact)))
      .catch((error: unknown) => {
        if (onBusy === 'throw' && windowReadWasBusy(error)) throw error
        return here()
      })
  }

  private givenWorkInReader(givers: readonly string[]) {
    return this.windowReads.query({ kind: 'pieces-given', givers: [...givers] }, (result) => {
      if (result.kind !== 'pieces-given') throw new WindowReadUnavailable()
      return result.pieces
    })
  }

  private async prepareWorkWaits(owners: readonly string[]): Promise<WaitReadForAnswer> {
    if (this.deps.windowReader === undefined)
      return (unread) => this.perAnswerReads.oneWaitReadPerAnswer(unread)
    const ids = [...new Set(owners.flatMap((id) => this.deliveryAndWindow.theIdsItStandsFor(id)))]
    const fact = ids.length === 0 ? null : await this.givenWorkInReader(ids).catch(() => null)
    return (unread) => {
      const given = fact === null ? null : withoutBrief(readWindowFact(fact, unread))
      const workOut = oncePerAnswer((id) =>
        openGivenWork(this.deliveryAndWindow.theIdsItStandsFor(id), (one) => {
          return given === null || !ids.includes(one)
            ? this.deps.store.piecesGivenBy(one, unread, 'open')
            : given.filter((piece) => piece.giver === one)
        }),
      )
      return this.perAnswerReads.oneWaitReadPerAnswer(unread, undefined, workOut)
    }
  }

  /**
   * What each of `conversations` gave that is still open, as a wait read takes it: one read of
   * every id each stands for, in the window worker when there is one.
   */
  async openWorkOfEach(conversations: readonly string[], onBusy?: 'throw'): Promise<WorkOutOf> {
    const ids = (id: string) => this.deliveryAndWindow.theIdsItStandsFor(id)
    const given = await this.openWorkGivenBy([...new Set(conversations.flatMap(ids))], onBusy)
    return (id) => openGivenWork(ids(id), (one) => given.filter((piece) => piece.giver === one))
  }

  private readonly workspaceReads = this.makeWorkspaceReads()

  private makeWorkspaceReads(): WorkspaceReads {
    return new WorkspaceReads({
      deps: () => this.deps,
      launches: () => this.launches,
      slots: () => this.slots,
      settingRows: () => this.settingRows,
      providerHomeFor: (...args) => this.providerHomeFor(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
      contextAsLastRead: () => this.contextAsLastRead,
      archived: () => this.archived,
      forAPerson: (...args) => this.workspaceAnswers.forAPerson(...args),
      instructionAsksNow: (...args) => this.instructionAsksNow(...args),
      mcpServerRequestsNow: (...args) => this.mcpServerRequestsNow(...args),
      startsInFlight: () => this.startsInFlight,
      arrivals: () => this.arrivals,
      whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
      runningStateOf: (...args) => this.listingReads.runningStateOf(...args),
      atTheListing: (...args) => this.workspaceAnswers.atTheListing(...args),
      oneStateLedgerReadPerAnswer: (...args) =>
        this.perAnswerReads.oneStateLedgerReadPerAnswer(...args),
      oneStateWorkOutReadPerAnswer: (...args) =>
        this.perAnswerReads.oneStateWorkOutReadPerAnswer(...args),
      oneWaitReadPerAnswer: (...args) => this.perAnswerReads.oneWaitReadPerAnswer(...args),
      cardReads: (...args) => this.workCardReads.cardReads(...args),
      whatItIsOwed: (...args) => this.workCardReads.whatItIsOwed(...args),
      replacedBy: () => this.replacedBy,
      theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
      now: (...args) => this.now(...args),
      forestRead: (...args) => this.forestRead(...args),
    })
  }

  async whoCalledWhom(sessionId: string): Promise<WhoCalledWhom> {
    const { answer, given } = await this.windowReads.query(
      { kind: 'work-given-edges', sessionId },
      (result) => {
        if (result.kind !== 'work-given-edges') throw new WindowReadUnavailable()
        return { answer: this.workReads.whoCalledWhom(sessionId, result.work), given: result.work }
      },
    )
    const underItsOpenWork = await this.workReads.underItsOpenWork(sessionId, given)
    // Stamped last, after every read.
    return { ...answer, underItsOpenWork, readAt: Date.now() }
  }

  whatBecameOfHeldMessages(messages: readonly HeldMessage[]): readonly HeldMessageFate[] {
    return this.deps.store.whatBecameOfHeldMessages(messages)
  }

  recordWhatTheOlderOnesRan(): Promise<{ recorded: number; noRecordLeft: number }> {
    return this.workspaceReads.recordWhatTheOlderOnesRan()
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

  /** One page of the pieces given straight under a piece; see `WorkUnder`. */
  workUnder(asked: WorkUnderAsked): Promise<WorkUnder> {
    return this.forestRead(
      { ...asked, kind: 'work-under' },
      (result) => {
        if (result.kind !== 'work-under') throw new WindowReadUnavailable()
        return result.level
      },
      () => readWorkUnder(this.deps.store, asked, rowsUnreadOnce()),
    )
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

  private processMemoryRead: Promise<ProcessMemory> | null = null

  processMemory(): Promise<ProcessMemory> {
    return (this.processMemoryRead ??= this.processMemoryReads
      .measureProcessMemory()
      .finally(() => {
        this.processMemoryRead = null
      }))
  }

  private readonly processMemoryReads = new ProcessMemoryReads(() => this.deps, {
    slots: () => this.slots,
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    runningStateOf: (sessionId) => this.listingReads.runningStateOf(sessionId),
  })

  whoseAgentsAre(pids: readonly number[]): ReadonlyMap<number, string> {
    return this.processMemoryReads.whoseAgentsAre(pids)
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
    itIsAService: (conversation) => this.serviceStarts.itIsAService(conversation),
    theIdsItStandsFor: (sessionId) => this.deliveryAndWindow.theIdsItStandsFor(sessionId),
    settledForAPersonsWrite: (conversation) => this.settledForAPersonsWrite(conversation),
    intoItsOwnLedger: (conversation, row, failed) =>
      this.intoItsOwnLedger(conversation, row, failed),
    theWorldMoved: (what) => this.theWorldMoved(what),
    askersWhoRoutedTo: (parent) => this.askersWhoRoutedTo(parent),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
  })

  private askersWhoRoutedTo(parent: string): ReadonlySet<string> {
    const snapshot = this.windowRoutingReads.askersOf(parent)
    if (snapshot !== undefined) return snapshot
    if (this.routedTo === null) {
      this.routedTo = routedAskersByParent(this.deps.store.whoRoutedToWhom())
    }
    return this.routedTo.get(parent) ?? new Set()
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
    await this.startupAfterRestart.settleBeforeUse(conversation)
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
    else if (!(await this.ledgerWrites.appendWhileNothingRunsIt(conversation, row)))
      throw new Error(failed)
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
    if (this.serviceStarts.itIsAService(conversation)) {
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
      this.roster.theServiceOf(conversation, () =>
        this.windowRoutingReads.rootless(conversation),
      ) !== null
    )
      return null
    return piece === null
      ? this.serviceStarts.workThatNames(conversation)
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
      this.movesAndAnswers.decideAQuestionThisAppAsked(askedBy, requestId, outcome, by),
    deliverAnswer: (...args) => this.questionsItRaises.deliverAnswer(...args),
    oneQuestionReadPerAnswer: (unread) => this.perAnswerReads.oneQuestionReadPerAnswer(unread),
    prepareFilesForSend: (sender, paths) => this.prepareFilesForSend(sender, paths),
    prepareTextForSend: (sender, field, text) => this.prepareTextForSend(sender, field, text),
    receiptForSend: (facts) => this.receiptForSend(facts),
    settleBeforeUse: (owner) => this.startupAfterRestart.settleBeforeUse(owner),
    stalledQuestionRecipient: (request) => this.questionDelivery.stalledQuestionRecipient(request),
    theIdsItStandsFor: (sessionId) => this.deliveryAndWindow.theIdsItStandsFor(sessionId),
    theWordsOf: (askedBy, requestId) => this.questionsItRaises.theWordsOf(askedBy, requestId),
    theWorldMoved: (what) => this.theWorldMoved(what),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    isAnUnforwardedAppQuestion: (asker, id, answererIds) =>
      this.questionDelivery.isAnUnforwardedAppQuestion(asker, id, answererIds),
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

  answerQuestion(input: AnswerQuestionInput, by: Caller): Promise<AnswerWithItsStop> {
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

  private readonly workCardReads: WorkCardReads = new WorkCardReads(() => this.deps, {
    startsATurn: (...args) => this.heldQueue.startsATurn(...args),
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    arrivals: () => this.arrivals,
    windowRoutingReads: () => this.windowRoutingReads,
    wakeUps: () => this.wakeUps,
    waitsOnTheAnswerOf: () => this.waitsOnTheAnswerOf,
    waitsOnTheWorkOf: () => this.waitsOnTheWorkOf,
    owesTheAnswersOf: () => this.owesTheAnswersOf,
    heldAtAStop: () => this.heldAtAStop,
    contextSizeOf: (conversation) => this.workspaceReads.contextSizeOf(conversation),
    instructionAsksCounted: () => this.listingsAndWindowReads.instructionAsksCounted(),
    isAskedOfItsServer: (sessionId) => this.serverConversations.isAskedOfItsServer(sessionId),
    isOutOfReach: (sessionId) => this.serverConversations.isOutOfReach(sessionId),
    itsQueue: (conversation) => this.serviceConversations.itsQueue(conversation),
    leftOnTheirServers: () => this.serverConversations.leftOnTheirServers(),
    ledgerAsKept: (read) => this.perAnswerReads.ledgerAsKept(read),
    now: () => this.now(),
    oneLedgerReadPerAnswer: (unread) => this.perAnswerReads.oneLedgerReadPerAnswer(unread),
    oneOwedReadPerAnswer: (ledgerOf) => this.perAnswerReads.oneOwedReadPerAnswer(ledgerOf),
    oneStateLedgerReadPerAnswer: (unread) =>
      this.perAnswerReads.oneStateLedgerReadPerAnswer(unread),
    oneStateWorkOutReadPerAnswer: (unread) =>
      this.perAnswerReads.oneStateWorkOutReadPerAnswer(unread),
    oneWaitReadPerAnswer: (unread, ledger, workOut) =>
      this.perAnswerReads.oneWaitReadPerAnswer(unread, ledger, workOut),
    oneWorkOutReadPerAnswer: (unread) => this.perAnswerReads.oneWorkOutReadPerAnswer(unread),
    owedAsKept: (read) => this.changeTracking.owedAsKept(read),
    profileOf: (conversation) => this.profileOf(conversation),
    questionHasStalled: (asker, id, answererIds, ledgerOf) =>
      this.questionDelivery.questionHasStalled(asker, id, answererIds, ledgerOf),
    startable: (sessionId) => this.resuming.startable(sessionId),
    theIdsItStandsFor: (sessionId) => this.deliveryAndWindow.theIdsItStandsFor(sessionId),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    thePairItRunsOn: (conversation) => this.giveWorkDoors.thePairItRunsOn(conversation),
    theServiceOf: (conversation, rootlessReading) =>
      this.roster.theServiceOf(conversation, rootlessReading),
    theStarterOnACard: (starter, conversation, reads) =>
      this.agentDirectoryReads.theStarterOnACard(starter, conversation, reads),
    theWorkThatNamesUnder: (conversation, piece) => this.theWorkThatNamesUnder(conversation, piece),
    whatItIsStoppedOn: (sessionId, ledger, permissionOnly) =>
      this.waitsStaleAndLevels.whatItIsStoppedOn(sessionId, ledger, permissionOnly),
    workThatNames: (conversation, unread) => this.serviceStarts.workThatNames(conversation, unread),
    workerFields: (conversation) => this.roster.workerFields(conversation),
  })

  private theReplyIsOnItsWay(owner: string, on: WaitOn): boolean {
    return this.workReply.theReplyIsOnItsWay(owner, on)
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

  private readonly firstLaunches = new FirstLaunches(() => this.deps, {
    profiles: (...args) => this.profiles(...args),
    refusalsTranslated: (...args) => this.firstMessageStarts.refusalsTranslated(...args),
    removalsOf: (...args) => this.providerCredentials.removalsOf(...args),
    launchAnAgent: (...args) => this.launchAnAgent(...args),
    instructionContext: (...args) => this.launchInstructionFacts.instructionContext(...args),
    theSelectedModel: (...args) => this.agentBookAndModels.theSelectedModel(...args),
    agentToolsForSession: (...args) => this.agentToolsForSession(...args),
    keepsNotice: (...asked) => this.ledgerWrites.keepsNotice(...asked, this.everythingPaused),
    awaitLaunch: (...args) => this.launching.awaitLaunch(...args),
    runtimeWithPlugins: (...args) => this.runtimeWithPlugins(...args),
    addressOf: (...args) => this.addressOf(...args),
    theWorkFoldersALaunchCarries: (...args) => this.theWorkFoldersALaunchCarries(...args),
    handBack: (...args) => this.launching.handBack(...args),
    whyNotOurs: (...args) => this.launching.whyNotOurs(...args),
    whatALaunchGave: (...args) => this.agentInputReads.whatALaunchGave(...args),
    register: (...args) => this.registration.register(...args),
    record: (...args) => this.registration.record(...args),
    keptStart: (...args) => this.keptStart(...args),
    publishOurs: (...args) => this.publishOurs(...args),
    renewalNotice: (...args) => this.providerCredentials.renewalNotice(...args),
    finishItsReturnFromTheArchive: (...args) =>
      this.finalizeAndArchive.finishItsReturnFromTheArchive(...args),
    putBackWhatWaitedForThisStart: (...args) =>
      this.heldQueue.putBackWhatWaitedForThisStart(...args),
    providerBlockDisclosure: (...args) => this.providerLimitReads.providerBlockDisclosure(...args),
  })

  private startSession(
    slot: SessionSlot,
    input: CreateSessionInput,
    sink: RuntimeEventSink,
    spawn: AdmittedSpawn | null,
    recorded: boolean,
  ): Promise<CreatedSession> {
    return this.firstLaunches.startSession(slot, input, sink, spawn, recorded)
  }

  private readonly launchInstructionFacts = new LaunchInstructionFacts(() => this.deps, {
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    profilePeers: (profile, id) => this.turnWords.profilePeers(profile, id),
    theServiceAgent: (profile) => this.serviceConversations.theServiceAgent(profile),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
  })

  private keptStart(
    read: ReturnType<NonNullable<RuntimeHostDeps['readInstructions']>> | undefined,
    model: string | null,
  ): KeptPromptStart | undefined {
    if (read === undefined || (read.systemHint === undefined && read.firstTurnLead === undefined))
      return undefined
    return {
      model,
      ...(read.context === undefined
        ? {}
        : { updates: this.launchInstructionFacts.promptUpdateBaseline(read.context) }),
      ...(read.systemHint === undefined ? {} : { systemHint: read.systemHint }),
      ...(read.firstTurnLead === undefined ? {} : { firstTurnLead: read.firstTurnLead }),
      ...(read.systemHint === undefined ? {} : { injected: read.instructions.injected }),
    }
  }

  /**
   * Launches an agent on its connection.
   * `loginRenewed` records a renewal so the conversation can say so.
   */
  private async launchAnAgent(
    slot: SessionSlot,
    agent: Pick<
      AgentToLaunch,
      'provider' | 'connectionId' | 'profileId' | 'address' | 'folder' | 'context' | 'pack'
    >,
  ): Promise<LaunchedAgent> {
    const sessionId = slot.id
    const renewedForIt = this.renewedForItsReopen.delete(sessionId)
    const { signal } = slot.launch
    const launched = await this.deps.door
      .launchAgent({
        ...agent,
        isCurrent: () => this.launching.whyNotOurs(slot) === null && !signal.aborted,
        signal,
        inUseUntil: slot.launch.settled,
        owned: (what, run) => this.withProviderLaunch(what, run),
      })
      .catch((error: unknown) => {
        throw signal.aborted ? this.launching.stoppedWhileStarting(slot, error) : error
      })
    // A launch that renewed the login itself has no recovery behind it to move the idle ones.
    if (launched.loginRenewed) this.signInReopening.theLoginWasRenewed(agent.provider, this.now())
    return { ...launched, loginRenewed: renewedForIt || launched.loginRenewed }
  }

  private readonly runtimeWithPlugins = runtimePluginAttachments(
    () => this.deps,
    (conversation) => this.nameByItsWork(conversation),
  )

  private startSessionInProfile(
    slot: SessionSlot,
    input: CreateSessionInput,
    sink: RuntimeEventSink,
    profileId: string,
    namedBefore: readonly string[],
    spawn: AdmittedSpawn | null,
    recorded = false,
  ): Promise<CreatedSession> {
    return this.firstLaunches.startSessionInProfile(
      slot,
      input,
      sink,
      profileId,
      namedBefore,
      spawn,
      recorded,
    )
  }

  /** What a conversation's settings write, as awaited commands; the store is read when used. */
  private readonly settingRows: SessionSettingRows

  private readonly sessionSettings = new SessionSettings(() => this.deps, {
    slots: () => this.slots,
    modelCatalogues: () => this.modelCatalogues,
    replacedBy: () => this.replacedBy,
    canFirstStartAsANormalConversation: (row) =>
      this.deliveryAndWindow.canFirstStartAsANormalConversation(row),
    now: () => this.now(),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    theQuitWaitsFor: (save) => this.quitRecord.theQuitWaitsFor(save),
    recordCommand: (session, command, table) =>
      this.registration.recordCommand(session, command, table),
    require: (sessionId, by) => this.callerGates.require(sessionId, by),
    settingRows: () => this.settingRows,
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    aPersonChose: (conversation) => this.giveWorkDoors.aPersonChose(conversation),
    thePairItRunsOn: (conversation) => this.giveWorkDoors.thePairItRunsOn(conversation),
    noteUserCommand: (...args) => this.noteUserCommand(...args),
    stampAPress: (conversation) => this.sendAndQueue.stampAPress(conversation),
    aPickWasRefused: (...args) => this.heldQueue.aPickWasRefused(...args),
    letWhatAPickHeldGo: (session) => {
      this.publishStateIfChanged(session)
      this.compactionRequests.compactBeforeTheNextInput(session)
      this.flushQueued(session)
    },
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
    change: PickAsked | { kind: 'planMode'; on: boolean },
    by: Caller,
  ): Promise<SessionSettingChanged> {
    return this.sessionSettings.setSessionSetting(sessionId, change, by)
  }

  async endPlanMode(sessionId: string, by: Caller, text?: string): Promise<void> {
    const session = this.callerGates.require(sessionId, by)
    const status = session.handle.status()
    if (text === undefined ? status === 'ended' || status === 'errored' : status !== 'idle') {
      const why = status === 'ended' || status === 'errored' ? 'over' : 'still working'
      const what = text === undefined ? 'leave planning' : 'start work on the plan'
      throw new Error(`cannot ${what}: this conversation is ${why}`)
    }
    // What the go-ahead waits for: a pick on its way.
    let itWaitsFor: TurnInProgress | undefined
    if (text !== undefined) {
      try {
        await this.turnGate.assertCanTakeTurn(session, 'send', { text, attached: 0, from: null })
      } catch (error) {
        if (!(error instanceof TurnInProgress) || thePickThatComesFirst(session) === null)
          throw error
        itWaitsFor = error
      }
    }
    await session.handle.setPlanMode(false)
    try {
      await this.registration.recordCommand(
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
      this.reopenForWhatWaits(session)
      return
    }
    const moveHandoff = this.turnHandover.beginMoveHandoff(session, false)
    try {
      if (itWaitsFor === undefined && thePickThatComesFirst(session) !== null)
        itWaitsFor = new TurnInProgress()
      if (itWaitsFor !== undefined) throw itWaitsFor
      session.wordsJustHandedOver = text
      session.wordsItWasHandedFor = [text]
      session.leadJustHandedOver = null
      session.handle.setWorkFolders(this.theWorkFoldersFor(session, []))
      this.pieceEndings.aTurnIsHandedOver(session, { aPersons: true, names: [] }, false)
      await this.turnHandover.sendTheAppsWords(session, text)
    } catch (error) {
      if (error instanceof TurnInProgress || (itWaitsFor !== undefined && error === itWaitsFor)) {
        try {
          await this.queuedDeliveries.queueAs(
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
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    now: () => this.now(),
    aTurnIsHandedOver: (...turn) => this.pieceEndings.aTurnIsHandedOver(...turn),
    closeOffersWhenReplyIsRecorded: (handoff, by) => this.offersClosedWithTheReply.set(handoff, by),
    emit: (session, message) => this.emit(session, message),
    noteHeldNoticesSent: (session, notices) => this.noteHeldNoticesSent(session, notices),
    readThreadLeads: (...asked) => this.conversationInspection.readThreadLeads(...asked),
    requestNativeCompaction: (session, requestedBy, run, typedHandover) =>
      this.compactionRequests.requestNativeCompaction(session, requestedBy, run, typedHandover),
    stampFor: (origin, handed) => this.turnWords.stampFor(origin, handed),
    theWorkFoldersFor: (session, carrying) => this.theWorkFoldersFor(session, carrying),
    howItsTurnWasCut: (session) =>
      this.signInReopening.howItsTurnWasCut(session) ??
      this.cutTurnContinuations.howItsTurnWasCut(session.id),
    asItReads: (...args) => this.turnWords.asItReads(...args),
    whereTheSenderStands: (...asked) => this.turnWords.whereTheSenderStands(...asked),
    withWhatThisLifeOwes: (...owed) => this.turnWords.withWhatThisLifeOwes(...owed),
    workThatNames: (conversation, unread) => this.serviceStarts.workThatNames(conversation, unread),
  })

  refreshConfig(sessionId: string, by: Caller): ProviderConfigInfo {
    return this.sessionSettings.refreshConfig(sessionId, by)
  }

  private readonly turnWords: TurnWords = new TurnWords(() => this.deps, {
    onScreenFor: (conversation) => this.assistant.onScreenFor(conversation),
    isTheAssistant: (conversation) => this.assistant.isIt(conversation),
    whatACutTurnPassedOn: (conversation) => this.assistant.whatACutTurnPassedOn(conversation),
    itsTurnEnded: (...args) => this.assistant.itsTurnEnded(...args),
    archived: () => this.archived,
    replacedBy: () => this.replacedBy,
    slots: () => this.slots,
    workReads: () => this.workReads,
    contextSizeOf: (conversation) => this.workspaceReads.contextSizeOf(conversation),
    nameByItsWork: (conversation) => this.nameByItsWork(conversation),
    now: () => this.now(),
    conversationForRead: (conversation) => this.perAnswerReads.conversationForRead(conversation),
    theIdsItStandsFor: (sessionId) => this.deliveryAndWindow.theIdsItStandsFor(sessionId),
    currentRulesOf: (profile) => this.launchInstructionFacts.currentRulesOf(profile),
    promptStarter: (parent) => this.launchInstructionFacts.promptStarter(parent),
    itIsAService: (conversation) => this.serviceStarts.itIsAService(conversation),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    questionConversation: (conversation) =>
      this.questionDelivery.questionConversation(conversation),
    theWorkThatNamesUnder: (conversation, piece) => this.theWorkThatNamesUnder(conversation, piece),
    upcomingScheduledWork: (id) =>
      this.scheduledWork.upcoming(this.deliveryAndWindow.theIdsItStandsFor(id)),
    dueReminders: (id) => this.scheduledWork.due(this.deliveryAndWindow.theIdsItStandsFor(id)),
  })

  private async prepareTurnBlock(session: HostedSession, currentPiece: string | null) {
    const [block, shown] = await Promise.all([
      this.assistant.isIt(session.id)
        ? this.workReads.turnBlockWithoutWorkGiven(session.id, currentPiece)
        : this.workReads.prepareTurnBlock(session.id, currentPiece, this.windowReads),
      this.personDocuments.lately(session.id),
    ])
    return { ...block, atUse: () => ({ ...block.atUse(), shown }) }
  }

  private readonly sendBlock = this.makeSendBlock()

  private makeSendBlock(): SendBlock {
    const readHost = (): RuntimeHost => this
    return new SendBlock({
      isTheAssistant: (conversation) => this.assistant.isIt(conversation),
      theScreenWasTold: (...told) => this.assistant.wasTold(...told),
      takesADeliveryNow: (...args) => this.takesADeliveryNow(...args),
      aPersonsWindowTakesIt: (...args) => this.deliveryAndWindow.aPersonsWindowTakesIt(...args),
      sendAs: (...args) => this.sendBlock.sendAs(...args),
      keepThenStart: (...args) => this.sendAndQueue.keepThenStart(...args),
      requireToMessage: (...args) => this.callerGates.requireToMessage(...args),
      sessionFor: (...args) => this.callerGates.sessionFor(...args),
      preparedTurnCanGo: (...args) => this.turnGate.preparedTurnCanGo(...args),
      aPressReachedHandoff: (...args) => this.sendAndQueue.aPressReachedHandoff(...args),
      assertCanTakeTurn: (...args) => this.turnGate.assertCanTakeTurn(...args),
      originOf: (...args) => this.sendNotices.originOf(...args),
      itStoppedUnder: (...args) => this.sendBlock.itStoppedUnder(...args),
      aReopenCarriesIt: (...args) => this.signInReopening.aReopenCarriesIt(...args),
      queueAs: (...args) => this.queuedDeliveries.queueAs(...args),
      thePieceTheseWordsDrive: (...args) => this.sendBlock.thePieceTheseWordsDrive(...args),
      get profileOf() {
        return readHost().profileOf
      },
      originalAskPart: (...args) => this.originalAskPart(...args),
      beginImmediateMoveHandoff: (...args) => this.turnHandover.beginImmediateMoveHandoff(...args),
      forgetReplyHandoff: (handoff) => this.offersClosedWithTheReply.delete(handoff),
      closeOffersForRecordedHandoff: (session, handoff) =>
        this.movesAndAnswers.closeOffersForRecordedHandoff(session, handoff),
      aCallersWordsNoLongerGoStraightIn: (...args) =>
        this.heldQueue.aCallersWordsNoLongerGoStraightIn(...args),
      compactBeforeTheNextInput: (...args) =>
        this.compactionRequests.compactBeforeTheNextInput(...args),
      get pendingAskRecording() {
        return readHost().pendingAskRecording
      },
      beginAskHandoff: (...args) => this.askRecording.beginAskHandoff(...args),
      prepareTurnBlock: (session, piece) => this.prepareTurnBlock(session, piece),
      needsTurnBlock: (...args) => this.turnHandover.needsTurnBlock(...args),
      handToProvider: (...args) => this.turnHandover.handToProvider(...args),
      get heldQueue() {
        return readHost().heldQueue
      },
      takeQueuedBack: (...args) => this.pieceEndings.takeQueuedBack(...args),
      settleUnacceptedAsk: (...args) => this.askRecording.settleUnacceptedAsk(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      publishOurs: (...args) => this.publishOurs(...args),
      theInputsOf: (...args) => this.sendBlock.theInputsOf(...args),
      get deps() {
        return readHost().deps
      },
      get slots() {
        return readHost().slots
      },
      get caughtSendsAwaitingAStart() {
        return readHost().caughtSendsAwaitingAStart
      },
      deliverWhenItRuns: (...args) => this.deliveryAndWindow.deliverWhenItRuns(...args),
      stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
      flushQueued: (...args) => this.flushQueued(...args),
      get aTurnWentIn() {
        return readHost().aTurnWentIn
      },
      now: (...args) => this.now(...args),
      theWordsHandedOverFor: (...args) => this.turnWords.theWordsHandedOverFor(...args),
      publishRecordedOurs: (...args) => this.publishRecordedOurs(...args),
      recordOurs: (...args) => this.askRecording.recordOurs(...args),
      recordRows: (...args) => this.askRecording.recordRows(...args),
      recordAcceptedAsk: (...args) => this.askRecording.recordAcceptedAsk(...args),
    })
  }

  send(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
    facts: FactsAQueueCarries = {},
  ): Promise<WordsKeptForItsStart | void> {
    return this.sendAndQueue.withAPersonPress(sessionId, by, 'send', (pressed) =>
      this.sendBlock.send(sessionId, text, by, attachments, facts, pressed),
    )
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
    endings?: readonly UnqueuedMessageEvent[],
  ): void {
    this.sendBlock.publishOurs(
      session,
      event,
      at,
      moveHandoff,
      personalHandover,
      askReceipt,
      endings,
    )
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
    rememberLedgerOrdinal: (session, ordinal) =>
      this.registration.rememberLedgerOrdinal(session, ordinal),
    writeRecord: (sessionId, table, write) =>
      this.registration.writeRecord(sessionId, table, write),
    tellWhoeverGaveTheWork: (holder) => this.stallNotices.tellWhoeverGaveTheWork(holder),
    takeLedgerOrdinal: (session) => this.registration.takeLedgerOrdinal(session),
    record: (session, write, table) => this.registration.record(session, write, table),
    aScheduleRowWasKept: (...args) => this.serviceStarts.aScheduleRowWasKept(...args),
    noteItsLaunchedRow: (session, ordinal) => this.noteItsLaunchedRow(session, ordinal),
  })

  private publishRecordedOurs(
    session: HostedSession,
    written: RuntimeEventMessage,
    moveHandoff?: object,
    personalHandover?: number,
  ): void {
    return this.ledgerWrites.publishRecordedOurs(session, written, moveHandoff, personalHandover)
  }

  private originalAskPart({
    asks,
  }: Pick<TurnFacts, 'asks'>): Pick<UserTurnEvent, 'originalOpening'> {
    return this.askRecording.originalAskPart({
      asks,
    })
  }

  private emitOurs(session: HostedSession, message: RuntimeEventMessage): void {
    return this.ledgerWrites.emitOurs(session, message)
  }

  /**
   * Whether a window is shown this conversation's rows: the one holding it, or one that draws it
   * from its ledger ({@link lookingAtItsRecord}).
   */
  private aWindowSeesIt(session: HostedSession): boolean {
    return this.ledgerWrites.aWindowSeesIt(session)
  }

  /** Carry the current projection without querying a ledger on streaming frames. */
  private withCurrentAgentState(message: RuntimeEventMessage): RuntimeEventMessage {
    return this.changeTracking.withCurrentAgentState(message)
  }

  private emit(session: HostedSession, message: RuntimeEventMessage): void {
    return this.ledgerWrites.emit(session, message)
  }

  private readonly sendAndQueue: SendAndQueue = new SendAndQueue(() => this.deps, {
    now: () => this.now(),
    interruptWaitMs: () => this.interruptWaitMs,
    slots: () => this.slots,
    aPersonsWindowTakesIt: (sessionId, window) =>
      this.deliveryAndWindow.aPersonsWindowTakesIt(sessionId, window),
    aReopenCarriesIt: (error, by, session) =>
      this.signInReopening.aReopenCarriesIt(error, by, session),
    askTheWorkToStop: (session, by, reason) => this.stopAsks.askTheWorkToStop(session, by, reason),
    assertCanTakeTurn: (session, verb, content) =>
      this.turnGate.assertCanTakeTurn(session, verb, content),
    compactBeforeTheNextInput: (session) =>
      this.compactionRequests.compactBeforeTheNextInput(session),
    deliverWhenItRuns: <T>(
      sessionId: string,
      text: string,
      by: Caller,
      attachments: readonly HandedPath[],
      deliver: (to: string) => Promise<T>,
      messageAct?: string,
    ) =>
      this.deliveryAndWindow.deliverWhenItRuns<T>(
        sessionId,
        text,
        by,
        attachments,
        deliver,
        messageAct,
      ),
    ensureRunning: (sessionId, window) => this.deliveryAndWindow.ensureRunning(sessionId, window),
    flushQueued: (session) => this.flushQueued(session),
    inLineWithItsRails: <T>(
      address: string,
      text: string,
      by: Caller,
      attachments: readonly HandedPath[],
      messageAct: string | undefined,
      atItsTurn: (to: string, runs: boolean) => Promise<T>,
    ) =>
      this.deliveryAndWindow.inLineWithItsRails<T>(
        address,
        text,
        by,
        attachments,
        messageAct,
        atItsTurn,
      ),
    itStoppedUnder: (session) => this.sendBlock.itStoppedUnder(session),
    keptUntilItStarts: (to, text, facts, kind, left) =>
      this.serviceStarts.keptUntilItStarts(to, text, facts, kind, left),
    messageDestination: (address) => this.messageDestination(address),
    nonPersonStopRefusal: (session, by) => this.stopAsks.nonPersonStopRefusal(session, by),
    noteUserCommand: (sessionId, command, by, target) =>
      this.noteUserCommand(sessionId, command, by, target),
    originOf: (by) => this.sendNotices.originOf(by),
    queueAs: (...args) => this.queuedDeliveries.queueAs(...args),
    requireToMessage: (sessionId, by, messageAct) =>
      this.callerGates.requireToMessage(sessionId, by, messageAct),
    runsNow: (sessionId) => this.runsNow(sessionId),
    sayWhenTheStopGoesUnanswered: (session, stopping, by) =>
      this.stopAsks.sayWhenTheStopGoesUnanswered(session, stopping, by),
    send: (sessionId, text, by, attachments, facts) =>
      this.send(sessionId, text, by, attachments, facts),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    stateOfARecordedMessage: (owner, id) => this.stateOfARecordedMessage(owner, id),
    takesADeliveryNow: (sessionId) => this.takesADeliveryNow(sessionId),
    tellWhoeverGaveTheWork: (holder) => this.stallNotices.tellWhoeverGaveTheWork(holder),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    waitForIdle: (session) => this.movesAndAnswers.waitForIdle(session),
    whatTheseWordsAre: (session, content) => this.turnGate.whatTheseWordsAre(session, content),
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
    ...args: Parameters<SendAndQueue['queueMessage']>
  ): ReturnType<SendAndQueue['queueMessage']> {
    return this.sendAndQueue.queueMessage(...args)
  }

  readonly messageFromPlugin = pluginConversationDelivery({
    inLine: (...args) => this.deliveryAndWindow.inLineWithItsRails(...args),
    conversationIds: (to) => this.deliveryAndWindow.theIdsItStandsFor(to),
    evidence: (...args) => this.deps.store.whatBecameOfAMessage(...args),
    waiting: (to, id) =>
      this.deps.store
        .messagesWaitingIn(to)
        .some((one) => one.messageId === id || one.messageAct === id),
    holdUntilItStarts: (...args) => this.ledgerWrites.holdUntilItStarts(...args),
    start: (to) => this.deliveryAndWindow.ensureRunning(to, null),
  })

  firstChoiceForMessage(
    conversation: string,
    names: Partial<ConversationStartChoice>,
    sender: string,
  ): Promise<{ choice?: ConversationStartChoice } | { refusal: SpawnRefusal }> {
    return this.startChoices.firstChoiceForMessage(conversation, names, sender)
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
    const destination = this.deliveryAndWindow.theOneInItsPlace(sessionId)
    if (this.takesADeliveryNow(destination) || this.deps.store.recordedOne(destination) === null) {
      return null
    }
    return this.deliveryAndWindow.afterWhatArrivedFirst(destination, async () => {
      const next = this.deliveryAndWindow.theOneInItsPlace(destination)
      if (this.runsNow(next)) return null
      const { to, kept, noteSending } = await this.serviceStarts.keepMessageForTheNextStart(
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
          start: () => this.deliveryAndWindow.ensureRunning(to, null, choice),
          waitForFlush: () => this.slots.get(to)?.session?.flushing,
          state: () => this.stateOfARecordedMessage(to, id),
          failedStart: (error) => this.giveWorkDoors.sendFailedAfterRecording(error),
        },
      )
    })
  }

  private readonly stopAsks: StopAsks = new StopAsks(() => this.deps, {
    slots: () => this.slots,
    startsInFlight: () => this.startsInFlight,
    close: (sessionId, by) => this.close(sessionId, by),
    isAskedOfItsServer: (sessionId) => this.serverConversations.isAskedOfItsServer(sessionId),
    whatItsLedgerHoldsForItsStart: (sessionId) =>
      this.pieceEndings.whatItsLedgerHoldsForItsStart(sessionId),
    takeBackInItsRecord: (...args) => this.pieceEndings.takeBackInItsRecord(...args),
    writeIntoItsLedger: (sessionId, row) => this.ledgerWrites.writeIntoItsLedger(sessionId, row),
    writeAtOnce: (...args) => this.ledgerWrites.writeAtOnce(...args),
    interruptWaitMs: () => this.interruptWaitMs,
    cardReads: () => this.workCardReads.cardReads(),
    isCurrentLife: (session) => this.waitsStaleAndLevels.isCurrentLife(session),
    itIsAService: (conversation) => this.serviceStarts.itIsAService(conversation),
    itsNextPieceWaitsForTheStop: (session, stop) =>
      this.pieceEndings.itsNextPieceWaitsForTheStop(session, stop),
    mayInterrupt: (sessionId) => this.mayInterrupt(sessionId),
    oneLedgerReadPerAnswer: (unread) => this.perAnswerReads.oneLedgerReadPerAnswer(unread),
    originOf: (by) => this.sendNotices.originOf(by),
    publishOurs: (session, event) => this.publishOurs(session, event),
    queueMessage: (sessionId, text, by, attachments, kind, facts, says, onRecipient) =>
      this.queueMessage(sessionId, text, by, attachments, kind, facts, says, onRecipient),
    sessionFor: (sessionId, gate) => this.callerGates.sessionFor(sessionId, gate),
    stateOf: (sessionId, reads, unread, ledger, workOut, owedBy) =>
      this.workCardReads.stateOf(sessionId, reads, unread, ledger, workOut, owedBy),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    theReachOfACallersWords: (sessionId, queued) =>
      this.serviceStarts.theReachOfACallersWords(sessionId, queued),
    whatItIsStoppedOn: (sessionId, ledger, permissionOnly) =>
      this.waitsStaleAndLevels.whatItIsStoppedOn(sessionId, ledger, permissionOnly),
    whatStillRunsIn: (sessionId) => this.whatStillRunsIn(sessionId),
    whyItWaitsForItsSignIn: (sessionId) =>
      this.waitsStaleAndLevels.whyItWaitsForItsSignIn(sessionId),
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
      startsOnceItsServerIsBack: (id) => this.startsOnceItsServerIsBack(id),
      giveWorkRunner: () => this.giveWorkRunner,
      heldBy: (...args) => this.givenWork.heldBy(...args),
      thePieceItIsOn: (...args) => this.serviceConversations.thePieceItIsOn(...args),
      filesForKeeping: (...args) => this.keptFiles.filesForKeeping(...args),
      keepFilesForSend: (...args) => this.questionDelivery.keepFilesForSend(...args),
      writeTheRecord: (...args) => this.pieceEndings.writeTheRecord(...args),
      recordMadeFiles: (...args) => this.questionDelivery.recordMadeFiles(...args),
      now: (...args) => this.now(...args),
      deps: () => this.deps,
      keptFiles: () => this.keptFiles,
      theServiceOf: (...args) => this.roster.theServiceOf(...args),
      heldBehindATurn: (...args) => this.stopAsks.heldBehindATurn(...args),
      slots: () => this.slots,
      modelCatalogues: () => this.modelCatalogues,
      creationBook: () => this.creationBook,
      theIdsItStandsFor: (...args) => this.deliveryAndWindow.theIdsItStandsFor(...args),
      oneWaitReadPerAnswer: (...args) => this.perAnswerReads.oneWaitReadPerAnswer(...args),
      record: (...args) => this.registration.record(...args),
      theModelWentBack: (session) => {
        delete session.refusedUnsent
        this.publishStateIfChanged(session)
        // Once the withdrawal under way has taken out all it takes.
        queueMicrotask(() => this.flushQueued(session))
      },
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

  stateOfARecordedMessage(owner: string, id: string): SendRecipientState {
    return this.giveWorkDoors.stateOfARecordedMessage(owner, id)
  }

  private readonly givenWork = this.makeGivenWork()

  private makeGivenWork(): GivenWork {
    return new GivenWork({
      openWorkGivenBy: (givers) => this.openWorkGivenBy(givers),
      whatACardSaysItRunsOn: (...args) => this.workCardReads.whatACardSaysItRunsOn(...args),
      theProviderOfConversation: (...args) => this.giveWorkDoors.theProviderOfConversation(...args),
      slots: () => this.slots,
      deps: () => this.deps,
      startupRepairs: () => this.startupRepairs,
      pieceNamed: (...args) => this.pieceNamed(...args),
      itIsAService: (...args) => this.serviceStarts.itIsAService(...args),
      queuedAtAService: (...args) => this.queuedAtAService(...args),
      theParentInItsPlace: (...args) => this.deliveryAndWindow.theParentInItsPlace(...args),
      keptFor: (...args) => this.questionDelivery.keptFor<never>(...args),
      now: (...args) => this.now(...args),
      workRecords: () => this.workRecords,
      emitOurs: (...args) => this.emitOurs(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
      queueMessage: (...args) => this.queueMessage(...args),
      theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
      whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
      aServiceMayTakeItsNext: (...args) =>
        this.serviceConversations.aServiceMayTakeItsNext(...args),
      itStoppedUnder: (...args) => this.sendBlock.itStoppedUnder(...args),
      recordTheGive: (...args) => this.queuedDeliveries.recordTheGive(...args),
      ensureRunning: (...args) => this.deliveryAndWindow.ensureRunning(...args),
      afterWhatArrivedFirst: (...args) => this.deliveryAndWindow.afterWhatArrivedFirst(...args),
      settleBeforeUse: (...args) => this.startupAfterRestart.settleBeforeUse(...args),
      runsNow: (...args) => this.runsNow(...args),
      takesADeliveryNow: (...args) => this.takesADeliveryNow(...args),
      profileOf: (...args) => this.profileOf(...args),
      replacedBy: () => this.replacedBy,
      itsGiveStillWaits: (...args) => this.pieceEndings.itsGiveStillWaits(...args),
      itWaitsQueuedThere: (...args) => this.serviceConversations.itWaitsQueuedThere(...args),
      theIdsItStandsFor: (...args) => this.deliveryAndWindow.theIdsItStandsFor(...args),
      wakeUps: () => this.wakeUps,
      howThePieceEnded: (...args) => this.pieceEndings.howThePieceEnded(...args),
      whereTheQueuedPieceStands: (...args) => this.pieceEndings.whereTheQueuedPieceStands(...args),
      whereItsHolderStands: (...args) => this.pieceEndings.whereItsHolderStands(...args),
      theTurnOnThePieceItIsOn: (...args) => this.pieceEndings.theTurnOnThePieceItIsOn(...args),
      headOf,
      writeIntoItsLedger: (...args) => this.ledgerWrites.writeIntoItsLedger(...args),
      keptForAPiece: (...args) => this.keptFiles.keepForAPiece(...args),
      endThePiece: (...args) => this.actionsAndTakeBacks.endThePiece(...args),
      takeBackTheHeldMessages: (...args) => this.pieceEndings.takeBackTheHeldMessages(...args),
      takeBackWhatALaterFactMadeFalse: (...args) =>
        this.actionsAndTakeBacks.takeBackWhatALaterFactMadeFalse(...args),
      reconcileWork: (...args) => this.reconciliation.reconcileWork(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      noteWhatItGave: (...args) => this.queuedDeliveries.noteWhatItGave(...args),
      tellItsOwnerItsNewBrief: (...args) =>
        this.pieceUpdateDelivery.tellItsOwnerItsNewBrief(...args),
      tellItsOwnerItWasClosed: (...args) => this.pieceEndings.tellItsOwnerItWasClosed(...args),
      tellItsGiverThePieceEnded: (...args) => this.pieceEndings.tellItsGiverThePieceEnded(...args),
      tellItsOwnerOfItsInputs: (...args) =>
        this.pieceUpdateDelivery.tellItsOwnerOfItsInputs(...args),
      overflowsKept,
      itsNoticeAsksItsTurnToStop: (...args) =>
        this.pieceEndings.itsNoticeAsksItsTurnToStop(...args),
    })
  }

  takeOnWork(input: unknown, by: Caller): Promise<TakeOnWorkOutcome> {
    return this.givenWork.takeOnWork(input, by)
  }

  replyTaskChoice(caller: string): string | undefined {
    return this.givenWork.replyTaskChoice(caller)
  }

  pieceNamed(spelled: string): WorkRow | null {
    return this.givenWork.pieceNamed(spelled)
  }

  whatAPieceIsTo(sender: string, agent: string, spelled: string): WhatAPieceIsToIt {
    return this.givenWork.whatAPieceIsTo(sender, agent, spelled)
  }

  updateWork(input: UpdateWorkInput, by: Caller): Promise<UpdateWorkOutcome> {
    return this.givenWork.updateWork(input, by)
  }

  retitleForAPerson(spelled: string, title: string, by?: Caller): WorkRetitled {
    return this.givenWork.retitleForAPerson(spelled, title, by)
  }

  private readonly deliveryAndWindow = this.makeDeliveryAndWindow()

  private sayWhyItsMessagesWait(sessionId: string, error: unknown): void {
    // One starting again, or already running, says itself what becomes of them.
    if (this.launches.closed || this.slots.has(sessionId)) return
    try {
      if (!this.hasRunnableMessagesWaitingIn(sessionId)) return
      const row = this.deps.store.recordedOne(sessionId)
      const connectionId = this.deps.store.connectionOf(sessionId)
      const server =
        row === null || connectionId === null
          ? undefined
          : this.deps.door.serverFor?.(row.provider, connectionId)
      const line = whyItsMessagesWait(error, {
        onAServer: server !== undefined,
        startsByItself: this.startsOnceItsServerIsBack(sessionId),
      })
      if (line !== null) this.ledgerWrites.writeWhileNothingRunsIt(sessionId, line)
    } catch (unread) {
      console.warn(`Could not say why ${sessionId}'s messages wait: ${errorMessage(unread)}`)
    }
  }

  private makeDeliveryAndWindow(): DeliveryAndWindow {
    return new DeliveryAndWindow({
      sayWhyItsMessagesWait: (...args) => this.sayWhyItsMessagesWait(...args),
      startOnceItsServerIsBack: (sessionId) =>
        this.serverConversations.startOnceItsServerIsBack(sessionId),
      restoreArchiveForADelivery: (conversation) =>
        this.finalizeAndArchive.restoreArchiveForADelivery(conversation),
      aPersonsWindowMayTakeIt: (...args) => this.queuedDeliveries.aPersonsWindowMayTakeIt(...args),
      aRefusalAPersonReads: (...args) => this.aRefusalAPersonReads(...args),
      acceptedWithoutReceipt: () => this.acceptedWithoutReceipt,
      appendIntoItsLedger: (...args) => this.ledgerWrites.appendIntoItsLedger(...args),
      arrivals: () => this.arrivals,
      askAgainOnceItArrived: () => this.askAgainOnceItArrived,
      assertMayMessage: (...args) => this.callerGates.assertMayMessage(...args),
      attachHeldSession: (...args) => this.reopenAndAttach.attachHeldSession(...args),
      cleanUpAFailedStart: (...args) => this.launching.cleanUpAFailedStart(...args),
      closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
      deps: () => this.deps,
      flushQueued: (...args) => this.flushQueued(...args),
      heldAtAStop: () => this.heldAtAStop,
      itsCallerMessagesAService: (...args) =>
        this.serviceConversations.itsCallerMessagesAService(...args),
      launches: () => this.launches,
      messageDestination: (...args) => this.messageDestination(...args),
      now: (...args) => this.now(...args),
      outboundQuestionWords: (...args) => this.questionDelivery.outboundQuestionWords(...args),
      profiles: (...args) => this.profiles(...args),
      publishOurs: (...args) => this.publishOurs(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      rebuiltFromItsRow: (...args) => this.movesAndAnswers.rebuiltFromItsRow(...args),
      refusalTranslated: (...args) => this.firstMessageStarts.refusalTranslated(...args),
      refusalsTranslated: (...args) => this.firstMessageStarts.refusalsTranslated(...args),
      replacedBy: () => this.replacedBy,
      reserve: (...args) => this.launching.reserve(...args),
      resumeSession: (...args) => this.resumeSession(...args),
      runsNow: (...args) => this.runsNow(...args),
      settleBeforeUse: (...args) => this.startupAfterRestart.settleBeforeUse(...args),
      settleTeardown: (...args) => this.teardown.settleTeardown(...args),
      settledWithin,
      slots: () => this.slots,
      startSessionInProfile: (...args) => this.startSessionInProfile(...args),
      startable: (...args) => this.resuming.startable(...args),
      startingForADelivery: () => this.startingForADelivery,
      startingForADeliveryWithNoWindow: () => this.startingForADeliveryWithNoWindow,
      startsInFlight: () => this.startsInFlight,
      startupRepairs: () => this.startupRepairs,
      stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
      tellGiverOfItsUnstartedBrief: (...args) =>
        this.wakeUpRuns.tellGiverOfItsUnstartedBrief(...args),
      tellWhoeverGaveTheWork: (...args) => this.stallNotices.tellWhoeverGaveTheWork(...args),
      theServiceOf: (...args) => this.roster.theServiceOf(...args),
      theWorldMoved: (...args) => this.theWorldMoved(...args),
      wakingForItsJobs: () => this.wakingForItsJobs,
      withinMessagingReach: (...args) => this.withinMessagingReach(...args),
    })
  }

  tookItsPlace(sessionId: string): string | null {
    return this.deliveryAndWindow.tookItsPlace(sessionId)
  }

  /** A recorded conversation with no thread to resume, started as a first message starts it. */
  private async startItAfresh(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey: string | null,
    page: 'handed-on' | 'not-read',
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession> {
    const started = await this.deliveryAndWindow.startTheRecordedConversation(
      sessionId,
      sink,
      { launchKey },
      choice,
    )
    const attached =
      page === 'handed-on' && sink !== null
        ? this.reopenAndAttach.attachHeldSession(sessionId, sink, 'attach')
        : null
    return (
      attached ?? {
        ...started,
        handover: 'attached',
        history:
          page === 'not-read'
            ? noPageBefore(this.deps.store.nextOrdinal(sessionId))
            : this.agentBookAndModels.historyWindow(sessionId, {}),
      }
    )
  }

  private readonly queuedDeliveries = new QueuedDeliveries(() => this.deps, {
    prepareTurnBlock: (session, piece) => this.prepareTurnBlock(session, piece),
    anEarlierPressIsUnsettled: (...args) => this.sendAndQueue.anEarlierPressIsUnsettled(...args),
    slots: () => this.slots,
    deliveryWaitMs: () => this.deliveryWaitMs,
    isTheAssistant: (conversation) => this.assistant.isIt(conversation),
    profileOf: () => this.profileOf,
    requireToMessage: (sessionId, by, messageAct) =>
      this.callerGates.requireToMessage(sessionId, by, messageAct),
    sessionFor: (sessionId, gate) => this.callerGates.sessionFor(sessionId, gate),
    assertCanTakeTurn: (session, verb, content) =>
      this.turnGate.assertCanTakeTurn(session, verb, content),
    originOf: (by) => this.sendNotices.originOf(by),
    itJoinsWhatWaits: (session, text, from) => this.heldQueue.itJoinsWhatWaits(session, text, from),
    itStoppedUnder: (session) => this.sendBlock.itStoppedUnder(session),
    aReopenCarriesIt: (error, by, session) =>
      this.signInReopening.aReopenCarriesIt(error, by, session),
    somethingIsOnItsWayTo: (session) => this.somethingIsOnItsWayTo(session),
    theWorkOnItsWayTo: (session, giveUpAt) => this.heldQueue.theWorkOnItsWayTo(session, giveUpAt),
    howItsQuestionEnded: (asker, requestId) =>
      this.movesAndAnswers.howItsQuestionEnded(asker, requestId),
    itTakesAMessageStraightIn: (session, mode) =>
      this.heldQueue.itTakesAMessageStraightIn(session, mode),
    itWaitsForItsLimit: (session, aPersonsOwn) =>
      this.limitHold.itWaitsForItsLimit(session, aPersonsOwn),
    theReceiverOf: (to, facts) => this.serviceStarts.theReceiverOf(to, facts),
    workSetsOffTo: (session) => this.heldQueue.workSetsOffTo(session),
    sendAs: (sessionId, text, by, attachments, how) =>
      this.sendBlock.sendAs(sessionId, text, by, attachments, how),
    noteTheSending: (...args) => this.sendNotices.noteTheSending(...args),
    assertAcceptsMessages: (session, verb) => this.turnGate.assertAcceptsMessages(session, verb),
    preparedTurnCanGo: (...args) => this.turnGate.preparedTurnCanGo(...args),
    thePieceTheseWordsDrive: (recipient, facts) =>
      this.sendBlock.thePieceTheseWordsDrive(recipient, facts),
    forgetTheMoveHandoff: (session, by) => this.movesAndAnswers.forgetTheMoveHandoff(session, by),
    closeMoveOffersForReply: (session, by) =>
      this.movesAndAnswers.closeMoveOffersForReply(session, by),
    publishOurs: (...args) => this.publishOurs(...args),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    reopenForWhatWaits: (session) => this.reopenForWhatWaits(session),
    paused: () => this.everythingPaused.paused,
    hasPendingAskRecording: (session) => this.pendingAskRecording.has(session),
    compactBeforeTheNextInput: (session) =>
      this.compactionRequests.compactBeforeTheNextInput(session),
    reopenWhenItsToolsMoved: (session) => this.reopenWhenItsToolsMoved(session),
    closeIfMetAgain: (session) => this.serverConversations.closeIfMetAgain(session),
    dropObsoleteReconciliationNotices: (session) =>
      this.reconciliation.dropObsoleteReconciliationNotices(session),
    letGoOfAContinuationNotForThisLife: (session) =>
      this.cutTurnContinuations.letGoOfAContinuationNotForThisLife(session),
    cutHoldsTheFirstBatch: (sessionId) => this.cutHoldsTheFirstBatch.has(sessionId),
    aCallersWordsWaitForItsQueue: (session) =>
      this.serviceStarts.aCallersWordsWaitForItsQueue(session),
    stateMayHaveMoved: (sessionId) => this.stateMayHaveMoved(sessionId),
    theReachOfHeldWords: (sessionId, queued) => this.theReachOfHeldWords(sessionId, queued),
    originalAskPart: (facts) => this.originalAskPart(facts),
    theWordsAboutItsJobsWereSent: (conversation) =>
      this.wakeUpArming.theWordsAboutItsJobsWereSent(conversation),
    theContinuationWasSent: (session, noticeId) =>
      this.cutTurnContinuations.theContinuationWasSent(session, noticeId),
    acceptedWithoutReceipt: () => this.acceptedWithoutReceipt,
    askRecording: () => this.askRecording,
    heldQueue: () => this.heldQueue,
    sendBlock: () => this.sendBlock,
    turnHandover: () => this.turnHandover,
    appendTheseRows: (...args) => this.ledgerAppends.appendTheseRows(...args),
    recordCommand: (...args) => this.registration.recordCommand(...args),
    tellGiverOfItsUnstartedBrief: (...args) =>
      this.wakeUpRuns.tellGiverOfItsUnstartedBrief(...args),
    takeLedgerOrdinal: (session) => this.registration.takeLedgerOrdinal(session),
    writeRecord: (sessionId, table, write) =>
      this.registration.writeRecord(sessionId, table, write),
    keepAgain: (files) => this.keptFiles.keepAgain(files),
    showTheWindowsLookingAt: (sessionId, message) =>
      this.ledgerWrites.showTheWindowsLookingAt(sessionId, message),
    emitOurs: (session, message) => this.emitOurs(session, message),
    rememberLedgerOrdinal: (session, ordinal) =>
      this.registration.rememberLedgerOrdinal(session, ordinal),
    restoreArchiveForNewWork: (owner) => this.finalizeAndArchive.restoreArchiveForNewWork(owner),
    theWorldMoved: (what) => this.theWorldMoved(what),
    writeIntoItsLedger: (sessionId, row) => this.ledgerWrites.writeIntoItsLedger(sessionId, row),
    now: () => this.now(),
  })

  private readonly sendNotices = this.makeSendNotices()

  private makeSendNotices(): SendNotices {
    const readHost = (): RuntimeHost => this
    return new SendNotices({
      get slots() {
        return readHost().slots
      },
      writeIntoItsLedger: (...args) => this.ledgerWrites.writeIntoItsLedger(...args),
      headOf,
      get deps() {
        return readHost().deps
      },
      sessionFor: (...args) => this.callerGates.sessionFor(...args),
      get heldAtAStop() {
        return readHost().heldAtAStop
      },
      whatWaitsForItsStart: (...args) => this.pieceEndings.whatWaitsForItsStart(...args),
      isAskedOfItsServer: (id) => this.serverConversations.isAskedOfItsServer(id),
      takeBackInItsRecord: (...args) => this.pieceEndings.takeBackInItsRecord(...args),
      takeQueuedBack: (...args) => this.pieceEndings.takeQueuedBack(...args),
      publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
      whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
      nameByItsWork: (...args) => this.nameByItsWork(...args),
      holdANoticeForItsNextInput: (...args) =>
        this.pieceEndings.holdANoticeForItsNextInput(...args),
    })
  }

  private readonly profileOf = (conversation: string): string | null =>
    this.sendNotices.profileOf(conversation)

  cancelQueuedMessage(sessionId: string, messageId: string, by: Caller): Promise<void> {
    return this.sendNotices.cancelQueuedMessage(sessionId, messageId, by)
  }

  async takeBackAndStop(sessionId: string, messageId: string, by: Caller): Promise<void> {
    await this.cancelQueuedMessage(sessionId, messageId, by)
    // Nothing runs it here, as after a restart while its server is away: the stop is kept for then.
    if (!this.slots.get(sessionId)?.session && this.runsOnAServer(sessionId))
      return this.stopAsks.stopOnceItsServerIsBack(sessionId, by)
    // The same breadcrumb a Stop writes, before the ask, so it lands on the turn it stops.
    this.noteUserCommand(sessionId, 'interrupted', by)
    const session = this.callerGates.sessionFor(sessionId, () => {})
    await this.stopAsks.interruptLiveSession(session, by, 'Message cancelled. ')
  }

  private readonly turnGate = new TurnGate({
    identityOf: (session) => this.identityOf(session),
    noPickIsOnItsWay: (sessionId) => this.sessionSettings.noPickIsOnItsWay(sessionId),
    aReopenWouldEndSomething: (session) => this.signInReopening.aReopenWouldEndSomething(session),
    itStoppedUnder: (session) => this.sendBlock.itStoppedUnder(session),
    anEarlierSendIsUnsettled: (conversation, pressed) =>
      this.sendAndQueue.anEarlierPressIsUnsettled(conversation, pressed, 'send'),
    commandListWaitMs: () => this.commandListWaitMs,
    now: () => this.now(),
    slots: () => this.slots,
    theProgramLoginReaches: (session) => this.theProgramLoginReaches(session),
    keyChangedSince: (connectionId, mark) =>
      this.providerCredentials.keyChangedSince(connectionId, mark),
    forgetTheUsage: (provider, connections) =>
      this.usageReadings.forgetTheUsage(provider, connections),
    providersMoved: (message) => this.providersMoved(message),
    noteASignInChange: (provider, lifeSince, oldTag, reporter) =>
      this.noteASignInChange(provider, lifeSince, oldTag, reporter),
    whatWaitedForTheSignInBeforeGoes: (provider) =>
      this.limitHold.whatWaitedForTheSignInBeforeGoes(provider),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
  })

  private readonly heldQueue: HeldQueue = new HeldQueue(() => this.deps, {
    paused: () => this.everythingPaused.paused,
    keepsATurnForResume: (id) => this.everythingPaused.keepsATurnOf(id),
    isToBeClosedThere: (id) => this.serverConversations.isToBeClosedThere(id),
    wasClosedSinceItsWords: (...args) => this.serverConversations.wasClosedSinceItsWords(...args),
    anEarlierPressIsUnsettled: (...args) => this.sendAndQueue.anEarlierPressIsUnsettled(...args),
    aContinuationLetGo: (...args) => this.restartCuts.aContinuationLetGo(...args),
    aServiceBrief: (...args) => this.serviceStarts.aServiceBrief(...args),
    compactBeforeTheNextInput: (...args) =>
      this.compactionRequests.compactBeforeTheNextInput(...args),
    flushQueued: (...args) => this.flushQueued(...args),
    givenBriefNoticeStillGoes: (...args) => this.wakeUpRuns.givenBriefNoticeStillGoes(...args),
    howItsQuestionEnded: (...args) => this.movesAndAnswers.howItsQuestionEnded(...args),
    limitAccountOf: (...args) => this.limitHold.limitAccountOf(...args),
    originOf: (...args) => this.sendNotices.originOf(...args),
    providerFailureNoticeStillGoes: (...args) =>
      this.reconciliation.providerFailureNoticeStillGoes(...args),
    publishOurs: (...args) => this.publishOurs(...args),
    publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
    rebuiltFromItsRow: (...args) => this.movesAndAnswers.rebuiltFromItsRow(...args),
    retryAskRecording: (...args) => this.askRecording.retryAskRecording(...args),
    somethingIsOnItsWayTo: (...args) => this.somethingIsOnItsWayTo(...args),
    stateMayHaveMoved: (...args) => this.stateMayHaveMoved(...args),
    takeQueuedBack: (...args) => this.pieceEndings.takeQueuedBack(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    theReachOfACallersWords: (...args) => this.serviceStarts.theReachOfACallersWords(...args),
    theReachOfHeldWords: (...args) => this.theReachOfHeldWords(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatItsLimitHolds: (...args) => this.limitHold.whatItsLimitHolds(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    whyItNoLongerGoes: (...args) => this.heldQueue.whyItNoLongerGoes(...args),
    wordsThisAppHolds: (...args) => this.ledgerWrites.wordsThisAppHolds(...args),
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
    holdsUsageRefusedMail: (session) => this.limitHold.holdsUsageRefusedMail(session),
    noUsageRefusedMailLeftIn: (id) => this.limitHold.noUsageRefusedMailLeftIn(id),
  })

  private somethingIsOnItsWayTo(session: HostedSession): boolean {
    return (this.deliveriesInFlight.get(session)?.size ?? 0) > 0 || session.flushing !== null
  }

  private flushQueued(session: HostedSession): void {
    this.queuedDeliveries.flush(session)
  }

  /** The account a running life is on, from its sign-in; null when it cannot be told. */
  private accountOfItsLife(session: HostedSession): string | null {
    try {
      const known = this.identityKnown.get(session)
      if (known != null && known !== THE_ACCOUNT_READING_FAILED) return known
      return this.identityFromFacts(
        session.provider,
        providerAuthPolicies[session.provider].identity.limit(session.handle),
      )
    } catch {
      return null
    }
  }

  private aSignInChanged(
    provider: Provider,
    lifeSince: number,
    oldTag: string | null,
    reporter: string,
  ): void {
    if (this.noteASignInChange(provider, lifeSince, oldTag, reporter)) {
      this.limitHold.whatWaitedForTheSignInBeforeGoes(provider)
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
    this.limitHold.releaseForSignInChange(provider, lifeSince, changed)
    this.providerLimitReads.publishProviderLimitFactsSoon()
    if (onTheSignIn) return false
    const noted = this.signInChangedAt.get(provider)
    if (noted !== undefined && lifeSince < noted) return false
    this.signInChangedAt.set(provider, this.now())
    this.usageReadings.doubtTheUsage(provider)
    this.limitHold.forgetTheWalls()
    try {
      this.deps.signInChanges?.write(this.signInChangedAt)
    } catch (error) {
      console.warn(`runtime host could not keep the sign-in change: ${errorMessage(error)}`)
    }
    return true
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
      await this.turnGate.assertSignInCurrent(oldest, 'send')
    } catch (error) {
      if (error instanceof ItsSignInMovedOn) this.reopenForWhatWaits(oldest)
      else console.warn(`runtime host could not ask ${oldest.id}'s sign-in: ${errorMessage(error)}`)
    }
  }

  private readonly movesAndAnswers: MovesAndAnswers = new MovesAndAnswers(() => this.deps, {
    aPersonsWindowTakesIt: (...args) => this.deliveryAndWindow.aPersonsWindowTakesIt(...args),
    appendInTheTransaction: (...args) => this.actionsAndTakeBacks.appendInTheTransaction(...args),
    assertCanTakeTurn: (...args) => this.turnGate.assertCanTakeTurn(...args),
    noPickIsOnItsWay: (sessionId) => this.sessionSettings.noPickIsOnItsWay(sessionId),
    deliverAnswer: (...args) => this.questionsItRaises.deliverAnswer(...args),
    deliverWhenItRuns: (...args) => this.deliveryAndWindow.deliverWhenItRuns(...args),
    emitOurs: (...args) => this.emitOurs(...args),
    flushQueued: (...args) => this.flushQueued(...args),
    itStoppedUnder: (...args) => this.sendBlock.itStoppedUnder(...args),
    nameByItsWork: (...args) => this.nameByItsWork(...args),
    originOf: (...args) => this.sendNotices.originOf(...args),
    publishArchiveRestoration: (...args) =>
      this.finalizeAndArchive.publishArchiveRestoration(...args),
    publishStateIfChanged: (...args) => this.publishStateIfChanged(...args),
    requireToMessage: (...args) => this.callerGates.requireToMessage(...args),
    runsNow: (...args) => this.runsNow(...args),
    settleBeforeUse: (...args) => this.startupAfterRestart.settleBeforeUse(...args),
    showTheWindowsLookingAt: (...args) => this.ledgerWrites.showTheWindowsLookingAt(...args),
    showWhatIsDown: (...args) => this.pieceEndings.showWhatIsDown(...args),
    prepareLink: (...args) => this.prepareLink(...args),
    oneLinkOwedRead: (prepared) => {
      const owed = this.perAnswerReads.oneOwedReadPerAnswer(
        this.perAnswerReads.ledgerAsKept((id) => prepared.ledger(id)),
        (id) => this.deliveryAndWindow.theIdsItStandsFor(id),
        (parent) => prepared.askersOf(parent, this.routedTo?.get(parent)),
      )
      return prepared.current ? this.changeTracking.owedAsKept(owed) : owed
    },
    stateOf: (...args) => this.workCardReads.stateOf(...args),
    stateAsRead: (...args) => this.workCardReads.stateAsRead(...args),
    theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
    theWordsOf: (...args) => this.questionsItRaises.theWordsOf(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    workThatNames: (...args) => this.serviceStarts.workThatNames(...args),
    writeRecord: (...args) => this.registration.writeRecord(...args),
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

  private readonly providerAnswers = new ProviderAnswers(() => this.deps, {
    startupRepairs: () => this.startupRepairs,
    interruptWaitMs: () => this.interruptWaitMs,
    aPersonAnswersAQuestionThisAppAsked: (askedBy, requestId, asked, response, by) =>
      this.movesAndAnswers.aPersonAnswersAQuestionThisAppAsked(
        askedBy,
        requestId,
        asked,
        response,
        by,
      ),
    aPersonsAnswerComesTooLate: (sessionId, requestId, by) =>
      this.callerGates.aPersonsAnswerComesTooLate(sessionId, requestId, by),
    isCurrentLife: (session) => this.waitsStaleAndLevels.isCurrentLife(session),
    now: () => this.now(),
    publishOurs: (session, event) => this.publishOurs(session, event),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    record: (session, write, table) => this.registration.record(session, write, table),
    requireToAnswer: (sessionId, by, requestId) =>
      this.callerGates.requireToAnswer(sessionId, by, requestId),
    settleBeforeUse: (owner) => this.startupAfterRestart.settleBeforeUse(owner),
    theWordsOf: (askedBy, requestId) => this.questionsItRaises.theWordsOf(askedBy, requestId),
    theWorldMoved: (what) => this.theWorldMoved(what),
  })

  respondPermission(
    ...args: Parameters<ProviderAnswers['respondPermission']>
  ): Promise<ProviderAnswerAck> {
    return this.providerAnswers.respondPermission(...args)
  }

  private readonly linkAnswers = new LinkAnswers(
    () => this.windowReads.sample({ kind: 'routes' }),
    () => this.deps.limitsWriterStamp?.() ?? null,
    () => this.now(),
  )

  private prepareLink<T>(
    sessionId: string,
    finish: (prepared?: LinkStateReads) => T,
    unavailable: () => T,
  ): T | Promise<T> {
    // Direct speculative reads must see this connection's uncommitted changes.
    if (this.deps.windowReader === undefined || this.deps.store.inTransaction()) return finish()
    const representative = this.deliveryAndWindow.theOneInItsPlace(sessionId)
    const represented =
      representative === sessionId ? [...this.deliveryAndWindow.theIdsItStandsFor(sessionId)] : []
    return this.windowReads
      .readAtStamp({
        kind: 'link-state',
        sessionId,
        represented,
        nameNeeded: !this.serviceStarts.itIsAService(sessionId),
      })
      .then((answer) => {
        if (
          answer?.result.kind !== 'link-state' ||
          this.launches.closed ||
          this.settingAside.has(sessionId) ||
          this.deliveryAndWindow.theOneInItsPlace(sessionId) !== representative ||
          (represented.length !== 0 &&
            JSON.stringify(this.deliveryAndWindow.theIdsItStandsFor(sessionId)) !==
              JSON.stringify(represented))
        )
          return unavailable()
        return finish(new LinkStateReads(answer.result, answer.unmoved()))
      })
      .catch(() => unavailable())
  }

  resolveLink(target: string): LinkResolution | Promise<LinkResolution> {
    const parsed = parseLinkTarget(target)
    if (parsed === null) return unavailableLink(linkKindOf(target))
    return this.linkAnswers.read(target, () => this.movesAndAnswers.readLink(parsed))
  }

  decideMoveRequest(input: DecideMoveRequestInput, by: Caller): Promise<MoveRequestAck> {
    return this.movesAndAnswers.decideMoveRequest(input, by)
  }

  respondUserInput(
    ...args: Parameters<ProviderAnswers['respondUserInput']>
  ): Promise<ProviderAnswerAck> {
    return this.providerAnswers.respondUserInput(...args)
  }

  interrupt(sessionId: string, by: Caller): Promise<void> {
    // Until its cut turn goes on, or words start another, there is nothing else to stop.
    if (
      aPersonIsAsking(by) &&
      this.aPersonStopsItsCarryOn(sessionId, by) &&
      !aStartAPersonMayStop(this.slots.get(sessionId), this.startsInFlight.has(sessionId))
    )
      return Promise.resolve()
    return this.stopAsks.interrupt(sessionId, by)
  }

  /** The person's pause over every conversation ({@link EverythingPaused}). */
  pause(act: PauseAct, by: Caller): Promise<boolean> {
    return this.everythingPaused.act(act, by)
  }

  private readonly everythingPaused = new EverythingPaused(() => this.deps.pause ?? NOT_KEPT, {
    slots: () => this.slots,
    aPersonStoppedEveryTurn: (by) => {
      this.cutTurnContinuations.aPersonStoppedEveryTurn()
      const mayGoOn = new Set([
        ...this.aReopenIsBeingDecidedFor.keys(),
        ...this.goingOnAfterResume,
        ...this.everythingPaused.keepATurn(),
      ])
      for (const id of mayGoOn) this.aPersonStopsItsCarryOn(id, by)
    },
    now: () => this.now(),
    saysItWhereARecordIsRead: () => this.saysItWhereARecordIsRead(),
    leftOnTheirServers: (): readonly string[] => this.serverConversations.leftOnTheirServers(),
    stopOnceItsServerIsBack: (...args) => this.stopAsks.stopOnceItsServerIsBack(...args),
    closesOnceItsServerIsBack: (id): Promise<boolean> | false =>
      this.serverConversations.closesOnceItsServerIsBack(id),
    heldAtAStop: () => this.heldAtAStop.keys(),
    interrupt: (id, by) => {
      this.noteUserCommand(id, 'interrupted', by)
      return this.interrupt(id, by)
    },
    close: (id, by) => this.close(id, by),
    noteClosed: (id, by) => {
      if (this.serverConversations.isToBeClosedThere(id))
        this.ledgerWrites.writeIntoItsLedger(id, {
          type: 'user_command',
          command: 'closed',
          ...everyAgentIn(by),
        })
      else this.noteUserCommand(id, 'closed', by)
    },
    release: (id) => this.limitHold.deliverReleasedUsageMail(id),
    saysWhatItsWordsWaitFor: (id) => this.providerLimitReads.publishProviderLimitFactsSoon(id),
    compactBeforeTheNextInput: (...it) => this.compactionRequests.compactBeforeTheNextInput(...it),
    endProviderReads: () => this.launches.endWhatNoConversationHolds(),
  })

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
    startsATurn: (...args) => this.heldQueue.startsATurn(...args),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    paused: (): boolean => this.everythingPaused.paused,
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    slots: () => this.slots,
    stopsOnTheirWay: () => this.stopsOnTheirWay,
    aTurnIsHandedOver: (...turn) => this.pieceEndings.aTurnIsHandedOver(...turn),
    readyWithNoWords: (session) => this.turnGate.readyWithNoWords(session),
    ensureRunning: (sessionId, window) => this.deliveryAndWindow.ensureRunning(sessionId, window),
    flushQueued: (session) => this.flushQueued(session),
    itIsAService: (conversation) => this.serviceStarts.itIsAService(conversation),
    keptStopped: (sessionId) => this.finalizeAndArchive.keptStopped(sessionId),
    publishOurs: (session, event) => this.publishOurs(session, event),
    runsNow: (sessionId) => this.runsNow(sessionId),
    theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
    whatToCallTheConversation: (conversation) => this.whatToCallTheConversation(conversation),
    wordsThisAppHolds: (sessionId, text, facts, kind, id, left) =>
      this.ledgerWrites.wordsThisAppHolds(sessionId, text, facts, kind, id, left),
    writeWhileNothingRunsIt: (sessionId, row) =>
      this.ledgerWrites.writeWhileNothingRunsIt(sessionId, row),
    compactConversation: (input) => this.compactConversation(input),
  })

  compactForAPerson(sessionId: string): Promise<void> {
    return this.compactionRequests.compactForAPerson(sessionId)
  }

  compactConversation(input: CompactConversationInput): Promise<CompactConversationOutcome> {
    return this.compactionRequests.compactConversation(input)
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
    rejectedMachineLogins: () => this.rejectedMachineLogins,
    now: () => this.now(),
    providersMoved: (message) => this.providersMoved(message),
    askProviderForModels: (provider, connectionId) =>
      this.modelProbe.askProviderForModels(provider, DEFAULT_PROFILE_ID, connectionId),
    forgetTheUsageOfALogin: (provider, changedKey) =>
      this.usageReadings.forgetTheUsageOfALogin(provider, changedKey),
    publishProviderLimitFactsSoon: () => this.providerLimitReads.publishProviderLimitFactsSoon(),
    letTheWakeUpsWaitingForItsKeyGo: (id) => this.letTheWakeUpsWaitingForItsKeyGo(id),
    itsServerIsReady: (id) => this.serverConversations.itsServerIsReady(id),
    connectionFor: (provider, connectionId) => this.deps.door.chosen(provider, connectionId),
    logAuthDiagnostic: (...args) => this.teardown.logAuthDiagnostic(...args),
    readsAnOlderLogin: (session) => this.readsAnOlderLogin(session),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    stopNowIfIdle: (conversation, why) => this.conversationIdle.stopNow(conversation, why),
    tellOfARemovedServer: (id) => this.stallNotices.tellOfARemovedServer(id),
  })
  /**
   * Sign-ins a provider refused, by provider and the login refused: one per provider where its
   * policy names no login a home holds, else one per login ({@link refusedLoginOfSession}).
   */
  private readonly rejectedMachineLogins = new Map<string, object>()

  apiKeyStatus(provider: Provider, connectionId?: string): Promise<ApiKeyStatus> {
    return this.providerCredentials.apiKeyStatus(provider, connectionId)
  }

  private readonly modelLink: ModelLink

  /** Run once at startup; a send or reopen of a conversation with no model waits for it. */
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

  addProviderConnection(input: AddProviderConnectionInput): Promise<AddedProviderConnection> {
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
  ): Promise<Readonly<Record<Provider, ProviderProgramNow>>> {
    return this.providerCredentials.providerVersions(connection)
  }

  versionsAfterTrying(
    ...tried: Parameters<ProviderCredentials['versionsAfterTrying']>
  ): Promise<Readonly<Record<Provider, ProviderProgramNow>>> {
    return this.providerCredentials.versionsAfterTrying(...tried)
  }

  keptRules(connectionId?: string): Promise<KeptRules> {
    return this.providerCredentials.keptRules(connectionId)
  }

  removeKeptRule(input: KeptRuleNamed): Promise<KeptRuleRemoved> {
    return this.providerCredentials.removeKeptRule(input)
  }

  providerSetup(): Readonly<Record<Provider, ProviderSetup | null>> {
    return this.providerCredentials.providerSetup()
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

  providerResources(): Promise<Readonly<Record<Provider, ProviderResources>>> {
    return this.usageReadings.providerResources()
  }

  private readonly previousAccount = new PreviousAccount(() => this.deps, {
    slots: () => this.slots,
    now: () => this.now(),
    theProgramLoginReaches: (session) => this.theProgramLoginReaches(session),
    whatAReopenWaitsFor: (session) => this.signInReopening.whatAReopenWaitsFor(session),
    aReopenWouldStartIt: (session) =>
      !this.launches.closed &&
      !this.sendBlock.itStoppedUnder(session) &&
      !this.itsReopenDidNotHelp(session),
    assertSignInCurrent: (session, verb) => this.turnGate.assertSignInCurrent(session, verb),
    holdUntilItStarts: (sessionId, text, facts, kept) =>
      this.ledgerWrites.holdUntilItStarts(sessionId, text, facts, 'notice', (_, id) => kept(id)),
    nothingOnItsWayTo: (session) =>
      this.heldQueue.theWorkOnItsWayTo(session, Date.now() + this.interruptWaitMs),
    takeBackHeldWords: (session, id) => {
      const held = session.mailbox.find((one) => one.id === id)
      if (held !== undefined)
        this.heldQueue.abandonHeldMessage(session, held, 'It was not moved to the account in use.')
    },
    reopenForWhatWaits: (session, waived) => this.reopenForWhatWaits(session, waived),
    providersMoved: (message) => this.providersMoved(message),
    checkItsLogin: ({ provider, profileId, connection }) =>
      this.checkProviderAuth(provider, profileId, false, connection.id),
    whoseLogin: ({ provider, connection }) => {
      const { programLogin } = this.deps.door
      if (programLogin?.whoseLogin === undefined || this.launches.closed) return undefined
      const launch = this.launches.open('whose sign-in it is')
      const asked = programLogin.whoseLogin(provider, launch.signal, connection)
      this.launches.finish(launch, Promise.resolve(asked))
      return asked
    },
  })

  keptOnThePreviousAccount(): KeptOnThePreviousAccount[] {
    return this.previousAccount.kept()
  }

  moveToTheCurrentAccount(connectionId: string): Promise<number> {
    return this.previousAccount.move(connectionId)
  }

  usageWindowsSeen(): Readonly<Record<Provider, readonly UsageWindowSeen[]>> {
    return this.usageReadings.usageWindowsSeen()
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

  private providersMoved(message: ProvidersChangedMessage): void {
    if (message.what === 'connections') this.theWorldMoved('conversations')
    if (message.what === 'login') this.previousAccount.aLoginChanged(message.provider)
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
    const check = this.providerCredentials.checkProviderAuth(
      provider,
      profileId,
      probe,
      connectionId,
    )
    void check
      .then((auth) => this.previousAccount.noteWhatACheckSaid(provider, connectionId, auth))
      .catch(() => {})
    return check
  }

  private readonly providerSignIns: ProviderSignIns = new ProviderSignIns(() => this.deps, {
    providerLoginChanged: (provider, profileId) =>
      this.providerCredentials.providerLoginChanged(provider, profileId),
    forgetModels: (provider, connectionId) =>
      this.modelCatalogues.forgetModels(provider, connectionId),
    runSignIn: (admitted, provider, profileId, key, connection) =>
      this.teardown.runSignIn(admitted, provider, profileId, key, connection),
  })

  reprovisionProviderAuth(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ReprovisionOutcome> {
    return this.providerSignIns.reprovisionProviderAuth(provider, profileId, connectionId)
  }

  signInProvider(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ProviderSignInResult> {
    return this.providerSignIns.signInProvider(provider, profileId, connectionId)
  }

  private readonly teardown: Teardown = new Teardown(() => this.deps, {
    launches: () => this.launches,
    signIns: () => this.signIns,
    slots: () => this.slots,
    closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
    quitRecorded: () => this.quitRecorded,
    aPersonEndedItsWait: (id) => this.cutTurnContinuations.aPersonEndedItsWait(id),
    forgetARefusedLogin: (key, provider) =>
      this.providerCredentials.forgetARefusedLogin(key, provider),
    forgetModels: (provider, connectionId) =>
      this.modelCatalogues.forgetModels(provider, connectionId),
    nonPersonStopRefusal: (session, by) => this.stopAsks.nonPersonStopRefusal(session, by),
    refusedLoginOfProfile: (provider, profileId) =>
      this.providerCredentials.refusedLoginOfProfile(provider, profileId),
    runFinalize: (session, ending) => this.runFinalize(session, ending),
    deliver: (session, event) => this.deliver(session, event),
    stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
    theWorldMoved: (what, stopped) => this.theWorldMoved(what, stopped),
    settledWithin: (promise, ms) => settledWithin(promise, ms),
  })

  cancelProviderSignIn(provider: Provider, profileId: string): Promise<void> {
    return this.teardown.cancelProviderSignIn(provider, profileId)
  }

  close(sessionId: string, by: Caller): Promise<void> {
    if (aPersonIsAsking(by)) this.aPersonStopsItsCarryOn(sessionId, by)
    return this.teardown.close(sessionId, by, this.settingAside.get(sessionId) === 'archive')
  }

  /** How a conversation's life ends on its row, as awaited commands; the store is read when used. */
  private readonly sessionLives: SessionLives

  private readonly finalizeAndArchive: FinalizeAndArchive = new FinalizeAndArchive(
    () => this.deps,
    {
      quitRecorded: () => this.quitRecorded,
      paused: () => this.everythingPaused.paused,
      aServiceMayTakeItsNext: (conversation) =>
        this.serviceConversations.aServiceMayTakeItsNext(conversation),
      tellAskersTheirAnswererWasArchived: (answerers) =>
        this.questionDelivery.tellAskersTheirAnswererWasArchived(answerers),
      tellWhoeverGaveTheWork: (holder) => this.stallNotices.tellWhoeverGaveTheWork(holder),
      archived: () => this.archived,
      areArchived: (conversations) => this.assistant.areArchived(conversations),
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
      announceTheWorkItHolds: (sessionId) => this.wakeUpRuns.announceTheWorkItHolds(sessionId),
      armItsWakeUp: (
        conversation,
        lastLifeEnded,
        earlierWordsEndBecause,
        lastKnown,
        itsLedgerSays,
      ) =>
        this.wakeUpArming.armItsWakeUp(
          conversation,
          lastLifeEnded,
          earlierWordsEndBecause,
          lastKnown,
          itsLedgerSays,
        ),
      armItsWakeUpAtItsStop: (session) => this.wakeUpArming.armItsWakeUpAtItsStop(session),
      startOnceItsServerIsBack: (sessionId) =>
        this.serverConversations.startOnceItsServerIsBack(sessionId),
      close: (sessionId, by) => this.close(sessionId, by),
      closesOnceItsServerIsBack: (sessionId): Promise<boolean> | false =>
        this.serverConversations.closesOnceItsServerIsBack(sessionId),
      ensureRunning: (sessionId, window) => this.deliveryAndWindow.ensureRunning(sessionId, window),
      forgetItsWakeUp: (conversation) => this.forgetItsWakeUp(conversation),
      handOnWhatItHeld: (session) => this.heldQueue.handOnWhatItHeld(session),
      hasRunnableMessagesWaitingIn: (sessionId) => this.hasRunnableMessagesWaitingIn(sessionId),
      startsATurn: (...args) => this.heldQueue.startsATurn(...args),
      moveTheListing: () => this.moveTheListing(),
      moveThePersons: () => this.moveThePersons(),
      now: () => this.now(),
      release: (slot) => this.windowLooksAndClaims.release(slot),
      recordItsMissingSessionWake: (conversation) =>
        this.wakeUpRuns.recordItsMissingSessionWake(conversation),
      recordCommand: (session, command, table) =>
        this.registration.recordCommand(session, command, table),
      sessionLives: () => this.sessionLives,
      settleTheNoticesFor: (session) => this.stallNotices.settleTheNoticesFor(session),
      stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
      stopProvider: (session) => this.teardown.stopProvider(session),
      theWorldMoved: (what, stopped) => this.theWorldMoved(what, stopped),
      announceStarredRecordsChanged: (ids) => this.libraryImport.announceStarredRecordsChanged(ids),
      stopTheTree: (tree) => this.finalizeAndArchive.stopTheTree(tree),
      aLaunchThatWroteNothing: (session, ending) =>
        this.deleteAndArchive.aLaunchThatWroteNothing(session, ending),
      emitOurs: (session, message) => this.emitOurs(session, message),
      showTheWindowsLookingAt: (...args) => this.ledgerWrites.showTheWindowsLookingAt(...args),
      keepLookingWhenItStops: (sessionId, sink) =>
        this.windowLooksAndClaims.keepLookingWhenItStops(sessionId, sink),
    },
  )

  private readonly deleteAndArchive = new DeleteAndArchive(() => this.deps, {
    providerHomeFor: (row) => this.providerHomeFor(row),
    aTakeBackReady: (...args) => this.pieceEndings.aTakeBackReady(...args),
    afterTheTakeBackIsDown: (...args) => this.pieceEndings.afterTheTakeBackIsDown(...args),
    forgetTheConversations: (...args) => this.forgetTheConversations(...args),
    markNormalPoolsRemoving: (...args) => this.serviceStarts.markNormalPoolsRemoving(...args),
    whatADeleteLeaves: (tree) => this.serverConversations.whatADeleteLeaves(tree),
    endWhatADeleteLeft: (...args) => this.serverConversations.endWhatADeleteLeft(...args),
    moveTheListing: (...args) => this.moveTheListing(...args),
    moveThePersons: (...args) => this.moveThePersons(...args),
    normalPoolsInTree: (...args) => this.serviceStarts.normalPoolsInTree(...args),
    pieceNamed: (...args) => this.pieceNamed(...args),
    settleBeforeUse: (...args) => this.startupAfterRestart.settleBeforeUse(...args),
    settlePieceBeforeUse: (...args) => this.givenWork.settlePieceBeforeUse(...args),
    settledForAPersonsWrite: (...args) => this.settledForAPersonsWrite(...args),
    stopTheTree: (...args) => this.finalizeAndArchive.stopTheTree(...args),
    takeBackWhatALaterFactMadeFalse: (...args) =>
      this.actionsAndTakeBacks.takeBackWhatALaterFactMadeFalse(...args),
    takeTheProfileExecution: (...args) => this.roster.take(...args),
    tellItsGiverThePieceEnded: (...args) => this.pieceEndings.tellItsGiverThePieceEnded(...args),
    tellOfTheTakeBack: (...args) => this.pieceEndings.tellOfTheTakeBack(...args),
    theServiceConversationIs: (...args) => this.serviceStarts.theServiceConversationIs(...args),
    theServiceOf: (...args) => this.roster.theServiceOf(...args),
    theWorldMoved: (...args) => this.theWorldMoved(...args),
    whatToCallTheConversation: (...args) => this.whatToCallTheConversation(...args),
    writeTheTakeBack: (...args) => this.pieceEndings.writeTheTakeBack(...args),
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

  private runFinalize(session: HostedSession, ending: SessionEnding): Promise<void> {
    return this.finalizeAndArchive
      .runFinalize(session, ending)
      .finally(() => this.serverConversations.refreshRetry())
  }

  archiveConversation(sessionId: string): Promise<ArchiveOutcome> {
    return this.finalizeAndArchive.archiveConversation(sessionId)
  }

  restoreConversation(sessionId: string): ArchiveOutcome {
    return this.finalizeAndArchive.restoreConversation(sessionId)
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
    const attemptsForgotten = this.serviceStarts.forgetTheirAttempts(ids)
    this.restartCuts.forgetTheirCuts(gone)
    this.providerLimitReads.invalidateProviderLimitFacts()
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
    this.roster.refreshWorkerReadings()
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
    this.providerLimitReads.prepareInitialProviderLimitFacts()
    const kept = this.listingKept
    if (kept !== undefined && kept.at === this.listingVersion) return kept
    const answer = this.windowRoutingReads.answer()
    const shared = this.listingBuiltOver
    if (
      answer !== undefined &&
      shared?.answer === answer &&
      shared.listing.at === this.listingVersion
    )
      return shared.listing
    const at = this.listingVersion
    const { unread, asksUnread, stateOf, itsWork } = this.listingReads.oneReadPerListing()
    const catalogue = this.deps.store.catalogue()
    const halves = {
      resumable: this.resumableHalf(catalogue.resumable, stateOf, itsWork),
      unresumable: this.listingReads.unresumableHalf(catalogue.unresumable, stateOf, itsWork),
    }
    const complete = unread.count === 0 && unread.ledgersSkipped === 0 && asksUnread === 0
    const composed = { at, ...halves, complete }
    this.listingKept = this.listingVersion === at && complete ? composed : undefined
    this.listingBuiltOver =
      answer !== undefined && this.listingVersion === at && complete
        ? { answer, listing: composed }
        : undefined
    return composed
  }

  private resumableHalf(
    rows: ResumableSession[],
    stateOf: ReturnType<ListingReads['oneReadPerListing']>['stateOf'],
    itsWork: ReturnType<ListingReads['oneReadPerListing']>['itsWork'],
  ): ResumableSessionInfo[] {
    const shown = rows.filter(({ sessionId }) => !this.archived.has(sessionId))
    return shown.map(({ reportedModel, reportedEffort, ...session }) => ({
      ...session,
      ...(reportedModel === null
        ? {}
        : {
            reported: {
              model: reportedModel,
              ...(reportedEffort === null ? {} : { effort: reportedEffort }),
            },
          }),
      child: libraryChild(session.child ?? undefined),
      ...this.roster.workerFields(session.sessionId),
      state: stateOf(session.sessionId),
      ...this.providerLimitReads.providerBlockDisclosure(session.sessionId, session.provider),
      ...itsWork(session.sessionId),
    }))
  }

  private whatTheListSaysOfItsWork(
    conversation: string,
    waiting: (id: string) => WhatAConversationIsWaitingOn,
  ): Pick<ResumableSessionInfo, 'named' | 'waitingOnPurpose' | 'namingTaskStatus' | 'called'> {
    // Read in the window's worker with its naming; this thread reads it only without one.
    const naming = this.windowRoutingReads.naming(conversation)
    const listed = naming?.called
    const called =
      listed === undefined
        ? this.perAnswerReads.readConversationIdentity(conversation)
        : listed && { conversation, ...listed, author: listed.author ?? null }
    if (
      this.roster.theServiceOf(conversation, () =>
        this.windowRoutingReads.rootless(conversation),
      ) !== null
    )
      return { named: null, called }
    const { named, namingTaskStatus, waitingOnPurpose } =
      naming ?? this.deps.store.workThatNamesAndItsWait(conversation, undefined, undefined, true)
    const work = {
      named,
      called,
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
        ...this.deliveryAndWindow.theIdsItStandsFor(holder),
        ...this.deliveryAndWindow.theIdsItStandsFor(setBy),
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
      cardReads: (...args) => this.workCardReads.cardReads(...args),
      oneStateLedgerReadPerAnswer: (...args) =>
        this.perAnswerReads.oneStateLedgerReadPerAnswer(...args),
      oneOwedReadPerAnswer: (...args) => this.perAnswerReads.oneOwedReadPerAnswer(...args),
      oneStateWorkOutReadPerAnswer: (...args) =>
        this.perAnswerReads.oneStateWorkOutReadPerAnswer(...args),
      oneWaitReadPerAnswer: (...args) => this.perAnswerReads.oneWaitReadPerAnswer(...args),
      windowRoutingReads: () => this.windowRoutingReads,
      deps: () => this.deps,
      replacedCount: () => this.replacedBy.size,
      stateSaid: () => this.stateSaid,
      stateOf: (...args) => this.workCardReads.stateOf(...args),
      whatTheListSaysOfItsWork: (...args) => this.whatTheListSaysOfItsWork(...args),
      slots: () => this.slots,
      theListing: (...args) => this.theListing(...args),
      archived: () => this.archived,
      workerFields: (...args) => this.roster.workerFields(...args),
      providerBlockDisclosure: (...args) =>
        this.providerLimitReads.providerBlockDisclosure(...args),
      conversationInspection: () => this.conversationInspection,
    })
  }

  unresumableSessions(): UnresumableSessionInfo[] {
    return this.listingReads.unresumableSessions()
  }

  adoptSessions(): Promise<AdoptionReport> {
    return this.libraryImport.adoptSessions()
  }

  importRecordedSession(sessionId: string): Promise<ImportedRecording> {
    return this.libraryImport.importRecordedSession(sessionId)
  }

  stopSweeping(): void {
    return this.libraryImport.stopSweeping()
  }

  drainArchiveWork(): Promise<void> {
    return this.libraryImport.drainArchiveWork()
  }

  listLibrary(query: LibraryQuery = {}): Promise<LibraryPage> {
    return this.libraryImport.listLibrary(query)
  }

  importUserHomeSession(provider: Provider, providerSessionId: string): Promise<ImportedFromHome> {
    return this.libraryImport.importUserHomeSession(provider, providerSessionId)
  }

  rebuildLedger(sessionId: string): Promise<RebuiltLedger> {
    return this.libraryImport.rebuildLedger(sessionId)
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
    return this.locationAccess.revealPath(sessionId, target)
  }

  resolveMessagePaths(ask: MessagePathAsk): Promise<MessagePath[]> {
    return this.locationAccess.resolveMessagePaths(ask)
  }

  openMessagePath(target: MessagePathPress): Promise<OpenMessagePathResult> {
    return this.locationAccess.openMessagePath(target)
  }

  revealMessagePath(target: MessagePathTarget): Promise<RevealResult> {
    return this.locationAccess.revealMessagePath(target)
  }

  readConfigFile(sessionId: string, name: string): ConfigFileResult {
    return this.locationAccess.readConfigFile(sessionId, name)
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
    const provider = this.giveWorkDoors.theProviderOfConversation(sessionId)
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
    theProviderOfConversation: (conversation) =>
      this.giveWorkDoors.theProviderOfConversation(conversation),
    record: (...args) => this.registration.record(...args),
    runningAs: (sessionId) => this.agentDirectoryReads.runningAs(sessionId),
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

  capabilities(): ProviderCapabilityMap {
    return this.agentBookAndModels.capabilities()
  }

  updateProviderConnection(input: UpdateProviderConnectionInput) {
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

  private readonly startChoices = new StartChoices(() => this.deps, {
    modelCatalogues: () => this.modelCatalogues,
    connectionsForAgents: (reader) => this.agentBookAndModels.connectionsForAgents(reader),
    runsNow: (conversation) => this.runsNow(conversation),
    theProviderOfConversation: (conversation) =>
      this.giveWorkDoors.theProviderOfConversation(conversation),
    profileOf: (conversation) =>
      this.profileOf(conversation) ?? this.slots.get(conversation)?.profileId ?? null,
    theConnectionNamed: (...asked) => this.agentBookAndModels.theConnectionNamed(...asked),
  })

  /** What creating an agent writes, as awaited commands; the store is read when used. */
  private readonly creationBook: AgentCreationBook

  private readonly agentCreation: AgentCreation = new AgentCreation({
    creation: () => this.creationBook,
    profileOf: (conversation) =>
      this.agentDirectoryReads.runningAs(conversation)?.profileId ??
      this.deps.store.recordedOne(conversation)?.profileId ??
      null,
    keepServiceKind: (created) =>
      this.roster.keepTheProfileEntry(
        created.id,
        { kind: 'service', identityCreatedAt: created.createdAt },
        true,
      ),
    serviceConnection: (...asked) => this.startChoices.connectionNamed(...asked),
    connectionChoices: (reader) => this.startChoices.connectionChoices(reader),
    modelChoices: (connectionId) => this.startChoices.modelChoices(connectionId),
    recordServiceConversation: (created, start) =>
      this.serviceConversations.recordTheStandingConversation(created, start),
    removeAgent: (profile) => this.removeAgent(profile),
    theProviderOfConversation: (conversation) =>
      this.giveWorkDoors.theProviderOfConversation(conversation),
    rulesAuthor: (me, by) => this.agentBookAndModels.rulesAuthor(me, by),
    theWorldMoved: (what) => this.theWorldMoved(what),
    now: () => this.now(),
  })

  assistantStands(): AssistantStands {
    return this.assistant.stands()
  }

  /**
   * The window asks this as it opens, before the program starts: its rules are the newest then.
   * While it is off too, for when it is switched on again.
   */
  async assistantAsTheWindowOpens(): Promise<AssistantStands> {
    const conversation = this.assistant.evenWhileOff()
    if (conversation !== null)
      await this.assistantMaking.bringItsRulesUpToDate(conversation).catch((error: unknown) => {
        console.warn(`The assistant keeps the rules it has: ${errorMessage(error)}`)
      })
    return this.assistant.stands()
  }

  isTheAssistant(by: Caller): boolean {
    const speaking = sessionSpeakingAs(by)
    return speaking !== null && this.assistant.isIt(speaking)
  }

  switchAssistant(on: boolean): AssistantStands {
    const stands = this.assistant.switch(on)
    this.theWorldMoved('agents')
    return stands
  }

  /** Two presses in a row make one assistant. */
  startAssistant(): Promise<AssistantStarted> {
    return (this.assistantBeingMade ??= this.readyTheAssistant().finally(() => {
      this.assistantBeingMade = null
    }))
  }
  private assistantBeingMade: Promise<AssistantStarted> | null = null

  private async readyTheAssistant(): Promise<AssistantStarted> {
    const stands = this.assistant.stands()
    if (!stands.on || stands.conversation !== null) return stands
    const made = await this.assistantMaking.make()
    if (made === null) return { noProvider: true }
    // Switched off meanwhile: it is there for the next time.
    const now = this.assistant.isNow(this.assistant.stands().on, made)
    this.theWorldMoved('conversations')
    this.theWorldMoved('agents')
    return now
  }

  private readonly assistantMaking = new AssistantMaking({
    deps: () => this.deps,
    createAgent: (slug) => this.createAgent({ slug, provider: null }, THE_APP_ITSELF),
    writeRules: (said, at) => this.creationBook.writeItsFirstRules(said, at),
    markSeen: (...seen) => this.rulesBook.markInstructionsSeen(...seen),
    nameIt: (slug, name) => this.agentBookAndModels.setAgentDisplayName(slug, name),
    removeAgent: (slug) => this.removeAgent(slug),
    launchChoices: (provider) => this.agentBookAndModels.providerLaunchChoices(provider),
    usualProvider: () => this.agentBookAndModels.usualProvider(),
    now: () => this.now(),
  })

  assistantSees(sessionId: string, onScreen: string): void {
    this.assistant.sees(sessionId, onScreen)
  }

  /** "W2.1 · Weekly report". */
  private asItsHeaderNames(id: string): string {
    const { address, title } = this.perAnswerReads.conversationForRead(id)
    return `${address} · ${title}`
  }

  /** A notice that starts a turn there, or goes as its next. */
  private async tellNow(
    conversation: string,
    words: string,
    facts: FactsAQueueCarries,
  ): Promise<void> {
    try {
      await this.queueMessage(conversation, words, THE_APP_ITSELF, [], 'notice', facts)
    } catch (error) {
      // Kept already: it goes when its start is tried again. What may have arrived is not said
      // twice.
      if (error instanceof AStartAfterItsWordsWereKept || mayHaveArrived(error)) return
      if (aServerNotReached(error) === null) throw error
      // Held, it goes by itself once the server is met again.
      await this.serviceStarts.keptUntilItStarts(conversation, words, facts, 'notice')
    }
  }

  private readonly assistant = new TheAssistant({
    kept: () => this.deps.assistant,
    now: (conversation) => {
      const now = this.deliveryAndWindow.theOneInItsPlace(conversation)
      return this.deps.store.recordedOne(now) === null || this.archived.has(now) ? null : now
    },
    stopOnceIdle: (conversation, why) => {
      if (this.slots.has(conversation)) this.conversationIdle.stopOnceIdle(conversation, why)
    },
    named: (id) => `${this.whatToCallTheConversation(id)} (${this.asItsHeaderNames(id)})`,
    lastExchange: (id) => this.deps.store.lastExchange(id),
    tellNow: (conversation, { text, agents }) =>
      this.tellNow(conversation, text, {
        appNotice: 'what-was-passed-on-was-answered',
        agentsWords: agents,
      }),
  })

  private agentToolsForSession(sessionId: string): AgentToolset {
    return agentToolsFor(
      this,
      sessionId,
      this.agentBookAndModels.theListsAsLastRead(sessionId),
      () => this.agentBookAndModels.connectionsForAgents(sessionId),
      (one) => this.modelCatalogues.theListsAsLastRead(one.provider, one.id)[one.provider],
      this.deps.askWindow && this.assistant.isIt(sessionId)
        ? this.assistant.asking(sessionId, this.deps.askWindow)
        : undefined,
    )
  }

  runAgentKnowledgeTool(run: () => Promise<AgentToolAnswer>): Promise<AgentToolAnswer> {
    return this.agentBookAndModels.runAgentKnowledgeTool(run)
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

  saveOwnNotes(profile: string, said: OwnNoteSave, by: Caller): Promise<OwnNotesReading | null> {
    return this.agentBookAndModels.trackAgentKnowledge(
      this.instructionDecisions.saveOwnNotes(profile, said, by),
    )
  }

  undoOwnNotes(
    profile: string,
    expectedVersion: number,
    by: Caller,
  ): Promise<OwnNotesReading | null> {
    return this.agentBookAndModels.trackAgentKnowledge(
      this.instructionDecisions.undoOwnNotes(profile, expectedVersion, by),
    )
  }

  markOwnNotesSeen(profile: string, throughVersion: number, by: Caller): Promise<boolean> {
    return this.agentBookAndModels.markOwnNotesSeen(profile, throughVersion, by)
  }

  proposeAgentRules(me: string, said: RulesProposal, by: Caller): ProposeRulesOutcome {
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
    theAssistantApart: () => {
      const conversation = this.assistant.evenWhileOff()
      return conversation === null ? null : this.assistantMaking.apart(conversation)
    },
    slots: () => this.slots,
    closing: () => this.closing,
    profileExecution: () => this.roster.read,
    profileExecutionConflicts: () => this.roster.conflicts,
    profilesRead: () => this.deps.readProfiles?.() ?? Promise.resolve(this.profiles()),
    theWorldMoved: (what) => this.theWorldMoved(what),
    retireTheEntryOf: (identity) => this.serviceStarts.retireTheEntryOf(identity),
    settleTheRetiredEntryOf: (identity, was) =>
      this.serviceStarts.settleTheRetiredEntryOf(identity, was),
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

  agentIdentities(): Promise<AgentIdentities> {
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

  private readonly resuming: Resuming = new Resuming(() => this.deps, {
    aPersonsWindowTakesIt: (...args) => this.deliveryAndWindow.aPersonsWindowTakesIt(...args),
    aRefusalAPersonReads: (...args) => this.aRefusalAPersonReads(...args),
    assertSurfaceIsStillThere: (...args) =>
      this.firstMessageStarts.assertSurfaceIsStillThere(...args),
    attachHeldSession: (...args) => this.reopenAndAttach.attachHeldSession(...args),
    beginOwnedWait: (...args) => this.firstMessageStarts.beginOwnedWait(...args),
    bringBackFromTheArchive: (...args) => this.finalizeAndArchive.bringBackFromTheArchive(...args),
    canFirstStartAsANormalConversation: (...args) =>
      this.deliveryAndWindow.canFirstStartAsANormalConversation(...args),
    cleanUpAFailedStart: (...args) => this.launching.cleanUpAFailedStart(...args),
    judgeItsWakeUpAgain: (...args) => this.wakeUpArming.judgeItsWakeUpAgain(...args),
    keptStopped: (...args) => this.finalizeAndArchive.keptStopped(...args),
    putBackWhatAFailedStartBroughtBack: (...args) =>
      this.finalizeAndArchive.putBackWhatAFailedStartBroughtBack(...args),
    refusalTranslated: (...args) => this.firstMessageStarts.refusalTranslated(...args),
    refusalsTranslated: (...args) => this.firstMessageStarts.refusalsTranslated(...args),
    reopenSession: (...args) => this.reopenAndAttach.reopenSession(...args),
    reopenWhenItsToolsMoved: (...args) => this.reopenWhenItsToolsMoved(...args),
    reserve: (...args) => this.launching.reserve(...args),
    restoreConversation: (...args) => this.restoreConversation(...args),
    runsNow: (...args) => this.runsNow(...args),
    afterTheModelLink: (...args) => this.afterTheModelLink(...args),
    settleBeforeUse: (...args) => this.startupAfterRestart.settleBeforeUse(...args),
    settleTeardown: (...args) => this.teardown.settleTeardown(...args),
    settleTheLastLaunch: async (sessionId, untilGone) => {
      // Without its server's word nothing may start onto the transcript, and waiting cannot bring
      // that word: it is refused now, with the server as the reason, and asked again on the next try.
      if (await this.serverConversations.putAwayWhatItLeftThere(sessionId))
        throw new ServerNotReached(
          "Its server can't be reached just now. Try again once it's back.",
        )
      return this.teardown.settleTheLastLaunch(sessionId, untilGone)
    },
    startItAfresh: (...args) => this.startItAfresh(...args),
    tellTheAsker: (...args) => this.mcpServerRequests.tellTheAsker(...args),
    archived: () => this.archived,
    contextAsLastRead: () => this.contextAsLastRead,
    filesToSay: () => this.filesToSay,
    heldAsLastRead: () => this.heldAsLastRead,
    launches: () => this.launches,
    listingKept: () => this.listingKept,
    ownedWaits: () => this.ownedWaits,
    profileOf: () => this.profileOf,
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

  /** What closing a conversation, for it to open again, waits for: its turn, a person, its own work. */
  private whatAClosingReopenWaitsFor(session: HostedSession): WhatAReopenWaitsFor | null {
    const cutTurnWaits =
      this.cutHoldsTheFirstBatch.has(session.id) ||
      this.continuationLife.get(session.id) === session
    return cutTurnWaits
      ? 'its-turn'
      : (this.signInReopening.whatAReopenWaitsFor(session) ??
          (this.resuming.aCardIsOpenIn(session) ? 'a-person' : null))
  }

  private reopenWhenItsToolsMoved(session: HostedSession): boolean {
    if (session.reopeningForItsTools === true) return true
    const told = session.itsToolsMoved
    if (told === undefined) return false
    if (
      this.launches.closed ||
      this.sendBlock.itStoppedUnder(session) ||
      session.reopeningOnTheCurrentSignIn === true
    ) {
      // Already stopping: the words go with what it holds, and its next start reads the servers.
      delete session.itsToolsMoved
      for (const one of told) {
        this.ledgerWrites.holdUntilItStarts(session.id, one.reopened, TOLD_ABOUT_A_SERVER_REQUEST)
      }
      return false
    }
    const waits = this.whatAClosingReopenWaitsFor(session)
    if (waits === 'its-turn' || waits === 'a-person') return false
    if (waits !== null) {
      delete session.itsToolsMoved
      for (const one of told)
        this.mcpServerRequests.tellTheAsker(session.id, one.notReopened(waits))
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
      this.ledgerWrites.holdUntilItStarts(session.id, one.reopened, TOLD_ABOUT_A_SERVER_REQUEST)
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

  /** Never rejects, and a launch does not wait on it. */
  afterALaunch(by: Pick<RuntimeEventSink, 'aPersonIsBehindIt'>, launch: ALaunch): Promise<void> {
    return this.agentBookAndModels.afterALaunch(by.aPersonIsBehindIt, launch)
  }

  deleteHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.agentBookAndModels.deleteHandAddedModel(provider, model)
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
    refusalTranslated: (error, refused) =>
      this.firstMessageStarts.refusalTranslated(error, refused),
    now: () => this.now(),
    agentToolsForSession: (sessionId) => this.agentToolsForSession(sessionId),
    turnAsSent: (sessionId, ordinal) => this.turnAsSent(sessionId, ordinal),
    theLeadsItsThreadHolds: (sessionId, placement, ordinal) =>
      this.turnHandover.theLeadsItsThreadHolds(sessionId, placement, ordinal),
    theBuildRunning: () => this.launchInstructionFacts.theBuildRunning(),
    providerVersions: () => this.providerVersions(),
    providerHomeFor: (session) => this.providerHomeFor(session),
    memoryInputs: (profileId) => this.agentKnowledge.memoryInputs(profileId),
    instructionContext: (...asked) => this.launchInstructionFacts.instructionContext(...asked),
    contextOfConversation: (sessionId, live) =>
      this.giveWorkDoors.contextOfConversation(sessionId, live),
    runsOnAServer: (sessionId) => this.runsOnAServer(sessionId),
  })

  whatThisAgentWasGiven(sessionId: string): Promise<WhatThisAgentWasGiven> {
    return this.agentInputReads.whatThisAgentWasGiven(sessionId)
  }

  whatTheModelGot(sessionId: string, ordinal: number): Promise<WhatTheModelGot> {
    return this.agentInputReads.whatTheModelGot(sessionId, ordinal)
  }

  attachedPath(...place: Parameters<AgentInputReads['attachedPath']>): string | null {
    return this.agentInputReads.attachedPath(...place)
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
  private readonly rulesBook: AgentRulesBook

  private readonly instructionDecisions: InstructionDecisions = new InstructionDecisions({
    store: () => this.deps.store,
    rules: () => this.rulesBook,
    readCurrentAgentRules: (profile) =>
      this.deps.readCurrentAgentRules?.(profile) ?? this.deps.store.readCurrentAgentRules(profile),
    writeDirectAgentRules: (...args) =>
      this.deps.writeDirectAgentRules?.(...args) ?? this.deps.store.writeDirectAgentRules(...args),
    notes: () => this.agentNotes,
    rulesAuthor: (me, by) => this.agentBookAndModels.rulesAuthor(me, by),
    instructionPublisher: (conversation) => {
      const session = this.slots.get(conversation)?.session ?? null
      if (session === null) return null
      return (event) => {
        const recorded = this.askRecording.recordOurs(session, event)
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
    return this.changeAgentMethods((methods) =>
      methods.remove(foldProfileName(profile), selection, actor),
    )
  }

  async undoAgentMethod(
    profile: string,
    changeId: string,
    by: Caller,
  ): Promise<MethodChangeResult> {
    const actor = whoDidIt(by)
    return this.changeAgentMethods((methods) =>
      methods.undo(foldProfileName(profile), changeId, actor),
    )
  }

  private changeAgentMethods(
    change: (methods: NonNullable<RuntimeHostDeps['savedMethods']>) => Promise<MethodChangeResult>,
  ): MethodChangeResult | Promise<MethodChangeResult> {
    const methods = this.deps.savedMethods
    if (!methods) return { ok: false, reason: 'source-unavailable' }
    return this.agentBookAndModels.trackAgentKnowledge(change(methods))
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

  private readonly modelProbe = new ModelProbe(() => this.deps, {
    launches: () => this.launches,
    howAFailureReads: (error) => this.howAFailureReads(error),
    aListWasRead: (...args) => this.providerCredentials.aListWasRead(...args),
    aListFailed: (...args) => this.providerCredentials.aListFailed(...args),
  })

  /** A bundle taken in, as one awaited command; the store is read when used. */
  private readonly bundleImports: BundleImports

  private readonly sessionBundles = new SessionBundles(() => this.deps, {
    bundleImports: () => this.bundleImports,
    theWorldMoved: (what) => this.theWorldMoved(what),
    providerHomeFor: (session) => this.providerHomeFor(session),
    announceStarredRecordsChanged: (ids) => this.libraryImport.announceStarredRecordsChanged(ids),
  })

  exportSession(said: ExportAsked): Promise<ExportedSession> {
    return this.libraryImport.untilTheQuit((cancelled) =>
      this.sessionBundles.exportSession(said, cancelled),
    )
  }

  importBundleFile(path: string): Promise<ImportedBundle> {
    return this.sessionBundles.importBundleFile(path)
  }

  importBundle(bundle: SessionBundle, profileId?: string): Promise<{ sessionId: string }> {
    return this.sessionBundles.importBundle(bundle, profileId)
  }

  private readonly firstMessageStarts: FirstMessageStarts = new FirstMessageStarts(
    () => this.deps,
    {
      restoreArchiveForADelivery: (conversation) =>
        this.finalizeAndArchive.restoreArchiveForADelivery(conversation),
      slots: () => this.slots,
      startsInFlight: () => this.startsInFlight,
      ownedWaits: () => this.ownedWaits,
      providerFailedWith: () => this.providerFailedWith,
      wakingForItsJobs: () => this.wakingForItsJobs,
      archived: () => this.archived,
      theOneInItsPlace: (sessionId) => this.deliveryAndWindow.theOneInItsPlace(sessionId),
      afterWhatArrivedFirst: (sessionId, deliver) =>
        this.deliveryAndWindow.afterWhatArrivedFirst(sessionId, deliver),
      sendAs: (...args) => this.sendBlock.sendAs(...args),
      queueAs: (...args) => this.queuedDeliveries.queueAs(...args),
      recordedHandover: (...args) => this.windowLooksAndClaims.recordedHandover(...args),
      attachHeldSession: (sessionId, sink, how) =>
        this.reopenAndAttach.attachHeldSession(sessionId, sink, how),
      aPersonsWindowTakesIt: (sessionId, window) =>
        this.deliveryAndWindow.aPersonsWindowTakesIt(sessionId, window),
      stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
      close: (sessionId, by) => this.close(sessionId, by),
      resumeSession: (...args) => this.resumeSession(...args),
    },
  )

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
      return Promise.reject(new ServerNotReached('Check status before reopening.'))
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

  private readonly reopenAndAttach = this.makeReopenAndAttach()

  private makeReopenAndAttach(): ReopenAndAttach {
    const readHost = (): RuntimeHost => this
    return new ReopenAndAttach({
      get deps() {
        return readHost().deps
      },
      launchAnAgent: (...args) => this.launchAnAgent(...args),
      now: (...args) => this.now(...args),
      theSelectedModel: (...args) => this.agentBookAndModels.theSelectedModel(...args),
      sessionLives: () => this.sessionLives,
      agentToolsForSession: (...args) => this.agentToolsForSession(...args),
      keepsNotice: (...asked) => this.ledgerWrites.keepsNotice(...asked, this.everythingPaused),
      whyNotOurs: (...args) => this.launching.whyNotOurs(...args),
      awaitLaunch: (...args) => this.launching.awaitLaunch(...args),
      readThreadLeads: (...args) => this.conversationInspection.readThreadLeads(...args),
      runtimeWithPlugins: (...args) => this.runtimeWithPlugins(...args),
      addressOf: (...args) => this.addressOf(...args),
      theWorkFoldersALaunchCarries: (...args) => this.theWorkFoldersALaunchCarries(...args),
      aFolderThatIsGoneAsARefusal: (...args) => this.aFolderThatIsGoneAsARefusal(...args),
      handBack: (...args) => this.launching.handBack(...args),
      whatALaunchGave: (...args) => this.agentInputReads.whatALaunchGave(...args),
      instructionContext: (...args) => this.launchInstructionFacts.instructionContext(...args),
      historyWindow: (...args) => this.agentBookAndModels.historyWindow(...args),
      register: (...args) => this.registration.register(...args),
      keptStart: (...args) => this.keptStart(...args),
      theLeadAReopenOwes: (...args) => this.turnHandover.theLeadAReopenOwes(...args),
      takeQueuedCompaction: (...args) => this.compactionRequests.takeQueuedCompaction(...args),
      record: (...args) => this.registration.record(...args),
      get reopeningForWhatWaited() {
        return readHost().reopeningForWhatWaited
      },
      finishItsReturnFromTheArchive: (...args) =>
        this.finalizeAndArchive.finishItsReturnFromTheArchive(...args),
      publishOurs: (...args) => this.publishOurs(...args),
      renewalNotice: (...args) => this.providerCredentials.renewalNotice(...args),
      putBackWhatWaitedForThisStart: (...args) =>
        this.heldQueue.putBackWhatWaitedForThisStart(...args),
      providerLimitDisclosures: (...args) =>
        this.providerLimitReads.providerLimitDisclosures(...args),
      providerBlockDisclosure: (...args) =>
        this.providerLimitReads.providerBlockDisclosure(...args),
      get slots() {
        return readHost().slots
      },
      theWorldMoved: (...args) => this.theWorldMoved(...args),
      attachHeldSession: (...args) => this.reopenAndAttach.attachHeldSession(...args),
    })
  }

  attachOpenSessions(sink: RuntimeEventSink): ResumedSession[] {
    return this.reopenAndAttach.attachOpenSessions(sink)
  }

  private readonly windowLooksAndClaims: WindowLooksAndClaims = new WindowLooksAndClaims(
    () => this.deps,
    {
      slots: () => this.slots,
      now: () => this.now(),
      lookingAtItsRecord: () => this.lookingAtItsRecord,
      startupRepairs: () => this.startupRepairs,
      ownedWaits: () => this.ownedWaits,
      replacedBy: () => this.replacedBy,
      closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
      settledWithin: (promise, ms) => settledWithin(promise, ms),
      beginOwnedWait: (ownerId) => this.firstMessageStarts.beginOwnedWait(ownerId),
      settleBeforeUse: (owner) => this.startupAfterRestart.settleBeforeUse(owner),
      refusalsTranslated: (run, reopening) =>
        this.firstMessageStarts.refusalsTranslated(run, reopening),
      assertSurfaceIsStillThere: (waiting, sessionId) =>
        this.firstMessageStarts.assertSurfaceIsStillThere(waiting, sessionId),
      settleTeardown: (sessionId, untilGone) => this.teardown.settleTeardown(sessionId, untilGone),
      attachHeldSession: (sessionId, sink, how) =>
        this.reopenAndAttach.attachHeldSession(sessionId, sink, how),
      refusalTranslated: (error, refused) =>
        this.firstMessageStarts.refusalTranslated(error, refused),
      providerHomeFor: (session) => this.providerHomeFor(session),
      canFirstStartAsANormalConversation: (row) =>
        this.deliveryAndWindow.canFirstStartAsANormalConversation(row),
      prepareInitialProviderLimitFacts: () =>
        this.providerLimitReads.prepareInitialProviderLimitFacts(),
      providerBlockDisclosure: (conversation, provider) =>
        this.providerLimitReads.providerBlockDisclosure(conversation, provider),
      historyWindow: (sessionId, options) =>
        this.agentBookAndModels.historyWindow(sessionId, options),
      runningStateOf: (sessionId) => this.listingReads.runningStateOf(sessionId),
      theWorldMoved: (what) => this.theWorldMoved(what),
      recordedHandover: (sessionId, sink) =>
        this.windowLooksAndClaims.recordedHandover(sessionId, sink),
      whatItsServerSaid: (sessionId) => this.serverConversations.whatItsServerSaid(sessionId),
      isToBeClosedThere: (sessionId) => this.serverConversations.isToBeClosedThere(sessionId),
      whatGoesAtResume: (sessionId) => this.whatGoesAtResume(sessionId),
    },
  )

  look(
    sessionId: string,
    sink: RuntimeEventSink,
    claim: boolean,
    arrived?: Promise<void>,
  ): Promise<ResumedSession> {
    return this.windowLooksAndClaims.look(sessionId, sink, claim, arrived)
  }

  /** Whether this app starts a stopped conversation by itself once its server can be reached. */
  private startsOnceItsServerIsBack(sessionId: string): boolean {
    if (this.everythingPaused.paused || !this.serverConversations.waitsForItsServer(sessionId))
      return false
    try {
      return this.reconciliationNotices.reconciliationMayWake(sessionId)
    } catch {
      return false
    }
  }

  private hasRunnableMessagesWaitingIn(sessionId: string): boolean {
    const accepted = this.acceptedWithoutReceipt.get(sessionId)
    const waiting = this.deps.store.messagesWaitingIn(sessionId)
    const free = waiting.filter((row) => !accepted?.has(row.messageId))
    return this.heldQueue.startsATurn(sessionId, free)
  }

  private readonly serverConversations = new ServerConversationRecovery(() => this.deps, {
    launches: () => this.launches,
    closeDrainTimeoutMs: () => this.closeDrainTimeoutMs,
    recordChanged: (id) => {
      this.windowLooksAndClaims.recordChanged(id, this.slots.get(id)?.session ?? null)
      this.stateMayHaveMoved(id)
    },
    paused: () => this.everythingPaused.paused,
    hasRunnableMessagesWaitingIn: (id) => this.hasRunnableMessagesWaitingIn(id),
    putBackWhatWaitedForThisStart: (...args) =>
      this.heldQueue.putBackWhatWaitedForThisStart(...args),
    keptStopped: (sessionId) => this.finalizeAndArchive.keptStopped(sessionId),
    wakeForItsWords: (id, stillGoes) =>
      this.reconciliationNotices.wakeReconciliationRecipient(id, stillGoes),
    tellAboutWorkItGaveOut: (session) => this.stallNotices.tellAboutWorkItGaveOut(session),
    endWhatItsServerEnded: (...args): Promise<void> =>
      this.startupAfterRestart.endWhatItsServerEnded(...args),
    slot: (id) => this.slots.get(id),
    slots: () => this.slots.values(),
    quitting: () => this.quitRecorded,
    assertMayControl: (slot, sink) => this.callerGates.assertMayControl(slot, sink),
    reserve: (id, held) => this.launching.reserve(id, held, null),
    finishReservation: (slot) => this.launching.cleanUpAFailedStart(slot),
    register: (slot, options) => this.registration.register(slot, options),
    tools: (id) => this.agentToolsForSession(id),
    pump: (session) => this.pumpEvents(session),
    deliver: (session, event) => this.deliver(session, event),
    interruptRequest: (session, requestId) =>
      this.publishOurs(session, { type: 'request_interrupted', requestId }),
    keepWhatItsServerCut: (...args) => this.restartCuts.keepWhatItsServerCut(...args),
    reconcileWork: (holders) => this.reconciliation.reconcileWork(holders),
    tellWhoeverGaveTheWork: (holder) => this.stallNotices.tellWhoeverGaveTheWork(holder),
    sendTheStopStillOwed: (...args) => this.stopAsks.sendTheStopStillOwed(...args),
    finalize: (session, ending) => this.teardown.finalize(session, ending),
    flushQueued: (session) => this.flushQueued(session),
    terminate: (id) => this.sessionLives.terminate(id, 'ended', 'unknown', this.now(), null),
    close: (id) => this.close(id, THE_APP_ITSELF),
    whatAClosingReopenWaitsFor: (session) => this.whatAClosingReopenWaitsFor(session),
    look: (id, sink, claim, arrived) => this.look(id, sink, claim, arrived),
    recordedHandover: (id, sink) => this.windowLooksAndClaims.recordedHandover(id, sink),
  })

  checkServerStatus(sessionId: string, sink: RuntimeEventSink): Promise<ResumedSession> {
    return this.serverConversations.checkStatus(sessionId, sink)
  }

  recheckDisconnectedServers(): Promise<void> {
    return this.serverConversations.retryDisconnected()
  }

  takeInAnswersFrom(connectionId: string) {
    return this.serverConversations.takeInAnswersFrom(connectionId)
  }

  stopLooking(sessionId: string, ownerId: string): void {
    this.windowLooksAndClaims.stopLooking(sessionId, ownerId)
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

  private readonly registration: RegistrationAndLedger = new RegistrationAndLedger(
    () => this.deps,
    {
      livenessChanged: () => this.serverConversations.refreshRetry(),
      thePickOnItsWay: (sessionId) => this.sessionSettings.thePickOnItsWay(sessionId),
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
      askedAtTheClose: (id) => this.restartCuts.askedAtTheClose(id),
      explicitNoticeFromItsLastTurn: (id) => this.explicitNoticeFromItsLastTurn(id),
      finalize: (session, ending) => this.teardown.finalize(session, ending),
      forgetItsWakeUp: (conversation) => this.forgetItsWakeUp(conversation),
      identityOf: (session) => this.identityOf(session),
      aLifeStarted: (session) => this.previousAccount.aLifeStarted(session),
      itsStartWasMade: (conversation, wakeUp) =>
        this.wakeUpArming.itsStartWasMade(conversation, wakeUp),
      letGoOfJobsItNeverRestored: (session, until) =>
        this.wakeUpRuns.letGoOfJobsItNeverRestored(session, until),
      limitAccountOf: (conversation, at) => this.limitHold.limitAccountOf(conversation, at),
      moveTheListing: () => this.moveTheListing(),
      providerLimitDisclosures: (session) =>
        this.providerLimitReads.providerLimitDisclosures(session),
      pumpEvents: (session) => this.pumpEvents(session),
      recordLimitAccount: (session) => this.limitHold.recordLimitAccount(session),
      release: (slot) => this.windowLooksAndClaims.release(slot),
      stateMayHaveMoved: (conversation) => this.stateMayHaveMoved(conversation),
      stopLooking: (sessionId, ownerId) => this.stopLooking(sessionId, ownerId),
      takeWhatItHolds: (holder) => this.stallNotices.takeWhatItHolds(holder),
      tellAboutWorkItGaveOut: (session) => this.stallNotices.tellAboutWorkItGaveOut(session),
      theQuestionsTheStopOfItsLastTurnEnded: (sessionId) =>
        this.turnWords.theQuestionsTheStopOfItsLastTurnEnded(sessionId),
      theWorldMoved: (what) => this.theWorldMoved(what),
      whatWasReported: (sessionId) => this.sessionSettings.whatWasReported(sessionId),
      whenAPersonLastWroteIn: (sessionId) => this.turnWords.whenAPersonLastWroteIn(sessionId),
      record: (session, write, table) => this.registration.record(session, write, table),
      rememberLedgerOrdinal: (session, ordinal) =>
        this.registration.rememberLedgerOrdinal(session, ordinal),
      showWriteFailure: (session, error) => this.registration.showWriteFailure(session, error),
      writeRecord: (sessionId, table, write) =>
        this.registration.writeRecord(sessionId, table, write),
    },
  )

  private readonly livesWithUnrecordedWrites = new WeakSet<HostedSession>()

  private deliveryFailures: { session: HostedSession; errors: RecordWriteFailed[] } | null = null

  private readonly observedLedgerWrites = new WeakMap<HostedSession, object>()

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
    return this.quitRecord.recordOpenForQuit()
  }

  private get quitRecorded(): boolean {
    return this.quitRecord.quitting
  }

  /** The quit's record of what it closed; it never rejects, and `closeAll` waits for it. */
  private get quitClosedRecorded(): Promise<void> {
    return this.quitRecord.whenRecorded()
  }

  private get pickSaves(): readonly Promise<PromiseSettledResult<void>[]>[] | undefined {
    return this.quitRecord.pickSaves
  }

  private readonly quitRecord = new QuitRecord({
    slots: () => this.slots,
    now: () => this.now(),
    keepThePendingPicks: () => this.sessionSettings.keepThePendingPicks(),
    keepTheTurnsTheQuitCuts: (sessions) => this.restartCuts.keepTheTurnsTheQuitCuts(sessions),
    closedByTheQuit: (conversations, at) => this.sessionLives.closedByTheQuit(conversations, at),
    whereAMessageIsStillDue: () => this.startupAfterRestart.whereAMessageIsStillDue(),
    keepTheUsage: () => this.usageReadings.keepTheUsage(),
    closeAdmission: () => this.launches.closeAdmission(),
    rejectWindowWaiters: () => this.windowReads.rejectWaiters(),
    closeTheReconciler: () => this.workReconciler?.close(),
  })

  private closingAll: Promise<void> | undefined

  closeAll(): Promise<void> {
    return (this.closingAll ??= this.closeAllOwned())
  }

  private async closeAllOwned(): Promise<void> {
    this.serverConversations.stop()
    this.scheduleStartsClosed = true
    this.listingsAndWindowReads.closeWaitingCount()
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
      this.windowReading.stopCheckpointing()
      this.launches.closeAdmission()
      if (this.providerLimitExpiry !== null) clearTimeout(this.providerLimitExpiry)
      this.providerLimitExpiry = null
      this.providerLimitFacts.invalidate()
      this.signInReopens.close()
      const signIns = [...this.signIns.values()]
      this.signIns.clear()
      const signInsClosed = await Promise.allSettled(
        signIns.map(({ signIn }) => this.teardown.boundedCancel(signIn)),
      )
      for (const result of signInsClosed)
        if (result.status === 'rejected') failures.push(result.reason)
      for (const conversation of [...this.wakeUps.keys()]) this.forgetItsWakeUp(conversation)
      this.limitHold.close()
      // A server conversation stopped while out of reach still waits for its server's word that its
      // program there ended. As for a live one, that program's end is not this quit's to wait for;
      // admission is closed, so nothing starts onto its transcript meanwhile.
      for (const subject of new Set(this.launches.subjects()))
        if (recordedServerLaunch(this.deps.store, subject) !== undefined)
          this.launches.letGo(subject)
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
      for (const result of await Promise.allSettled([this.changeTracking.pendingFlush]))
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

  private readonly callerGates = new CallerGates(() => this.deps, {
    slots: () => this.slots,
    commandedNow: (target) => this.deliveryAndWindow.commandedNow(target),
    refusalTranslated: (error, refused) =>
      this.firstMessageStarts.refusalTranslated(error, refused),
    thePieceItIsOnFor: (service, by) => this.serviceConversations.thePieceItIsOnFor(service, by),
    withinMessagingReach: (sessionId, by, me) => this.withinMessagingReach(sessionId, by, me),
  })

  readTranscript(
    target: string,
    read: TranscriptAsked,
  ): ReturnType<StallNotices['readTranscript']> {
    return this.stallNotices.readTranscript(target, read)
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
  ): Promise<void> {
    let moved: boolean
    try {
      moved = !this.launches.closed && (await session.handle.checkSignIn?.()) === true
    } catch {
      moved = false
    }
    const slot = this.slots.get(session.id)
    if (
      !moved ||
      this.launches.closed ||
      session.diedOnAStaleSignIn === true ||
      !this.waitsStaleAndLevels.isCurrentLife(session) ||
      slot === undefined ||
      onItsWayOut(slot)
    ) {
      this.aReopenIsDecided(session.id)
      return
    }
    session.itsSignInMovedOn = true
    this.publishStateIfChanged(session)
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
   * Ends what would go on by itself in it after a sign-in change. Answers whether that was all there
   * is to stop: once a turn runs or its words are on their way, the stop goes to its provider.
   */
  private aPersonStopsItsCarryOn(sessionId: string, by: Caller): boolean {
    const pending =
      this.aReopenIsBeingDecidedFor.has(sessionId) || this.goingOnAfterResume.has(sessionId)
    if (!pending && !this.everythingPaused.keepsATurnOf(sessionId)) return false
    const waits = this.cutTurnContinuations.itsRefusedTurnIsTheLast(sessionId)
    if (pending) this.stoppedBeforeGoingOn.add(sessionId)
    if (waits) this.cutTurnContinuations.aPersonEndedItsCarryOn(sessionId, by)
    this.everythingPaused.letsGoOfItsTurn(sessionId)
    return waits
  }

  private aReopenIsDecided(sessionId: string): void {
    if (!this.aReopenIsBeingDecidedFor.has(sessionId)) return
    const deciding = (this.aReopenIsBeingDecidedFor.get(sessionId) ?? 1) - 1
    if (deciding > 0) this.aReopenIsBeingDecidedFor.set(sessionId, deciding)
    else {
      this.aReopenIsBeingDecidedFor.delete(sessionId)
      this.stoppedBeforeGoingOn.delete(sessionId)
      const session = this.slots.get(sessionId)?.session
      if (session?.compactionWhenIdle !== undefined) {
        this.compactionRequests.compactBeforeTheNextInput(session)
        this.flushQueued(session)
      }
    }
    this.stallNotices.tellWhoeverGaveTheWork(sessionId)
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
    return this.signInReopening.doReopenOnARenewedSignIn(session)
  }

  /** Says that a turn kept for Resume has had its go, whether it went on or not. */
  private itNoLongerWaitsForResume(sessionId: string): void {
    try {
      const recovery = this.deps.store.reconciliationRecovery(sessionId)
      if (recovery?.phase === 'sent') this.ledgerWrites.writeIntoItsLedger(sessionId, recovery)
    } catch (error) {
      console.warn(
        `runtime host could not record how ${sessionId} went on after Resume: ${errorMessage(error)}`,
      )
    }
  }

  private async carryOnAfterARepair(
    sessionId: string,
    decided: RefusedInputReference,
    continuation?: RefusedTurnContinuation,
  ): Promise<'after-resume' | undefined> {
    const again = async (): Promise<void> => {
      this.goingOnAfterResume.add(sessionId)
      try {
        const ended = await this.carryOnAfterARepair(sessionId, decided, continuation)
        if (ended !== 'after-resume') this.itNoLongerWaitsForResume(sessionId)
      } finally {
        this.goingOnAfterResume.delete(sessionId)
        this.stoppedBeforeGoingOn.delete(sessionId)
      }
    }
    const itMay = (): HostedSession | null => {
      const slot = this.slots.get(sessionId)
      const session = slot?.session ?? null
      if (slot === undefined || session === null || onItsWayOut(slot)) return null
      if (this.launches.closed || this.finalizeAndArchive.keptStopped(sessionId)) return null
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
      if (this.limitHold.itWaitsForItsLimit(session, false)) return null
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
    const ends = (): void => this.itNoLongerWaitsForResume(sessionId)
    // A person's stop after the turn was refused ends it, whenever Resume comes.
    const stopped = (): boolean => this.stoppedBeforeGoingOn.has(sessionId)
    const account = continuation?.namedAccount
    const reopened = itMay()
    if (
      account !== undefined &&
      reopened !== null &&
      (await this.previousAccount.anotherIsNamedFor(reopened, account))
    )
      return
    if (stopped()) return
    if (this.everythingPaused.keepsForResume(sessionId, ends, again)) return 'after-resume'
    const before = itMay()
    if (before === null) return
    try {
      this.turnGate.assertAcceptsMessages(before, 'send')
      await this.turnGate.readyWithNoWords(before, continuation?.account)
    } catch (error) {
      console.warn(`runtime host did not carry ${sessionId} on: ${errorMessage(error)}`)
      return
    }
    if (stopped()) return
    if (this.everythingPaused.keepsForResume(sessionId, ends, again)) return 'after-resume'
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
      this.pieceEndings.aTurnIsHandedOver(
        session,
        { aPersons: aPersonsOwnWords(turn), names: thePiecesTheTurnNames([turn]) },
        false,
      )
      if (continuation === undefined) await this.turnHandover.carryOn(session)
      else await this.turnHandover.sendTheAppsWords(session, continuation.text)
    } catch (error) {
      console.warn(`runtime host did not carry ${sessionId} on: ${errorMessage(error)}`)
      return
    }
    this.publishStateIfChanged(session)
    this.publishOurs(session, turn)
  }

  private readonly signInReopening = new SignInReopens(() => this.deps, {
    identityOf: (session) => this.identityOf(session),
    accountNamedFor: (session): SessionAccount | undefined =>
      this.previousAccount.accountNamedFor(session),
    slots: () => this.slots,
    launches: () => this.launches,
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    renewedForItsReopen: () => this.renewedForItsReopen,
    rejectedMachineLogins: () => this.rejectedMachineLogins,
    heldAtAStop: () => this.heldAtAStop,
    now: () => this.now(),
    keptStopped: (sessionId) => this.finalizeAndArchive.keptStopped(sessionId),
    signInReopens: () => this.signInReopens,
    writeIntoItsLedger: (...args) => this.ledgerWrites.writeIntoItsLedger(...args),
    timedReopen: (phase, work) => this.timedReopen(phase, work),
    runsNow: (sessionId) => this.runsNow(sessionId),
    aSignInChanged: (...args) => this.aSignInChanged(...args),
    withProviderLaunch: (what, run) => this.withProviderLaunch(what, run),
    whatACarryOnWouldAnswer: (life, onlyAGive) =>
      whatACarryOnWouldAnswer(this.deps.store, this.livesWithUnrecordedWrites, life, onlyAGive),
    theServicesPieceToGoOnWith: (...asked) =>
      this.cutTurnContinuations.theServicesPieceToGoOnWith(...asked),
    startForWhatItHeld: (session) => this.finalizeAndArchive.startForWhatItHeld(session),
    somethingIsOnItsWayTo: (session) => this.somethingIsOnItsWayTo(session),
    resumeSession: (...args) => this.resumeSession(...args),
    refusedLoginOfSession: (session) => this.providerCredentials.refusedLoginOfSession(session),
    reconcileWork: (holders) => this.reconciliation.reconcileWork(holders),
    letGoOfItsMissedJobs: (...jobs) => this.wakeUpRuns.letGoOfItsMissedJobs(...jobs),
    itsReopenDidNotHelp: (session) => this.itsReopenDidNotHelp(session),
    holdUntilItStarts: (...held) => this.ledgerWrites.holdUntilItStarts(...held),
    forgetARefusedLogin: (...one) => this.providerCredentials.forgetARefusedLogin(...one),
    carryOnAfterARepair: (...args) => this.carryOnAfterARepair(...args),
    aReopenIsDecided: (sessionId) => this.aReopenIsDecided(sessionId),
    close: (sessionId, by) => this.close(sessionId, by),
  })

  private reopenForWhatWaits(
    session: HostedSession,
    waived: WhatAReopenWaitsFor | null = null,
  ): void {
    const nothingElseWaits = (): boolean => {
      const waits = this.signInReopening.whatAReopenWaitsFor(session)
      return waits === null || waits === waived
    }
    const connectionPicked = session.nextConnectionPick() !== undefined
    // With no reopen of this kind owed, what just cleared may be all a met-again close waited for.
    if ((!connectionPicked && session.itsSignInMovedOn !== true) || !this.aReopenIsOwedFor(session))
      return this.serverConversations.closeIfMetAgain(session)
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
    if (this.sendBlock.itStoppedUnder(session) || !nothingElseWaits()) return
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
          !this.waitsStaleAndLevels.isCurrentLife(session) ||
          !this.aReopenIsOwedFor(session) ||
          this.sendBlock.itStoppedUnder(session) ||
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
          this.finalizeAndArchive
            .startForWhatItHeld(session)
            .finally(() => this.stopNoticesForTheReopen.delete(session.id))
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
        this.previousAccount.aReopenEnded(session)
        if (
          this.waitsStaleAndLevels.isCurrentLife(session) ||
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
    if (this.signInReopening.whatAReopenWaitsFor(session) !== 'its-background-work') return false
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
      itStoppedUnder: (...args) => this.sendBlock.itStoppedUnder(...args),
      itsReopenDidNotHelp: (...args) => this.itsReopenDidNotHelp(...args),
      launches: () => this.launches,
      limitAccountOf: (...args) => this.limitHold.limitAccountOf(...args),
      now: (...args) => this.now(...args),
      oneLedgerReadPerAnswer: (...args) => this.perAnswerReads.oneLedgerReadPerAnswer(...args),
      slots: () => this.slots,
      theOneInItsPlace: (...args) => this.deliveryAndWindow.theOneInItsPlace(...args),
      whatAReopenWaitsFor: (...args) => this.signInReopening.whatAReopenWaitsFor(...args),
      whatItsLimitHolds: (...args) => this.limitHold.whatItsLimitHolds(...args),
      whyItWaitsForItsLimit: (...args) => this.heldQueue.whyItWaitsForItsLimit(...args),
    })
  }

  whyWhatIsHeldWaits(sessionId: string, itsStopIsSaid = false): string | null {
    return this.waitsStaleAndLevels.whyWhatIsHeldWaits(sessionId, itsStopIsSaid)
  }

  answersHeldFor(sessionId: string): ReadonlySet<string> {
    return this.waitsStaleAndLevels.answersHeldFor(sessionId)
  }

  /** Re-publish liveness when the provider-reported agent config changes (081). */
  private publishAgentInfoIfChanged(session: HostedSession): void {
    return this.ledgerWrites.publishAgentInfoIfChanged(session)
  }

  private publishStateIfChanged(session: HostedSession): void {
    return this.ledgerWrites.publishStateIfChanged(session)
  }

  private sayWhatIsScheduled(
    session: HostedSession,
    at: number,
    stated: ScheduleLevel | null,
  ): RuntimeEventMessage | null {
    if (stated !== null) session.levelWritten = stated
    const plan = this.schedulePlanning.planItsSchedule(session.id, at)
    const evidence = plan === null ? null : this.serviceStarts.itsEvidence(session.id)
    const partOnly = evidence !== null && evidence.historyIsCut && !evidence.readALevel
    if (plan === null || partOnly) {
      if (stated !== null) {
        session.scheduled = stated
        this.conversationIdle.countTheIdleMinutes(session.id)
      }
      return null
    }
    this.schedulePlanning.settleWhatItSaw(session.id, plan, at)
    const { notStarted } = this.wakeUpArming.whatItsJobsAreOwed(session.id, plan, at)
    const level = this.wakeUpArming.theLevelItPlans(session.id, plan, at, undefined, notStarted)
    session.scheduled = level
    this.conversationIdle.countTheIdleMinutes(session.id)
    if (session.levelWritten !== null && theSameLevel(level, session.levelWritten)) {
      this.noteWhatItsNewestLevelSays(session.id, session.levelWritten, at)
      return null
    }
    const written = this.askRecording.recordOurs(session, {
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
    if (!this.serviceStarts.hasASchedule(session)) return []
    let marked: RuntimeEventMessage | null = null
    try {
      this.scheduleEvidence.get(session.id)?.itsProviderWasReset()
      marked = this.askRecording.recordOurs(session, {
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
      void this.serviceStarts.keepItsAttempts(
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
      void this.serviceStarts.keepItsAttempts(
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
        void this.serviceStarts.keepItsAttempts(
          conversation,
          this.scheduleAttemptBook.noteNotStarted(conversation, said, now),
        )
        return
      }
      const written = this.ledgerWrites.writeWhileNothingRunsIt(conversation, {
        type: 'scheduled_work',
        jobs: [...level.jobs],
        ...(level.dropped > 0 ? { dropped: level.dropped } : {}),
        source: RECEIPTS_LEVEL_SOURCE,
      })
      if (written)
        void this.serviceStarts.keepItsAttempts(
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
    aProgramStarted: (...args) => this.providerCredentials.aProgramStarted(...args),
    aProgramDidNotStart: (...args) => this.providerCredentials.aProgramDidNotStart(...args),
    scheduleSave: (id) => this.scheduleAttemptBook.pendingSaveFor(id),
    isClosing: () => this.launches.closed,
    stateMayHaveMoved: (id) => this.stateMayHaveMoved(id),
    streamBroke: (session) => {
      this.itsStreamBroke.add(session)
    },
    finishStream: (session, ending) => {
      // A reopen asks the closed handle whether its sign-in moved; after it, nothing asks it.
      const { handle } = session
      return this.teardown
        .finalize(session, ending)
        .then(() => this.reopenOnARenewedSignIn(session))
        .finally(() => handle.letGo?.())
    },
    confirmedTurn: (session) => this.serverConversations.refreshStop(session),
    aReopenIsBeingDecidedFor: () => this.aReopenIsBeingDecidedFor,
    aTurnWentIn: () => this.aTurnWentIn,
    deliveryFailures: () => this.deliveryFailures,
    itsStreamBroke: () => this.itsStreamBroke,
    providerFailedWith: () => this.providerFailedWith,
    providerLimitFacts: () => this.providerLimitFacts,
    providerLimitLives: () => this.providerLimitLives,
    rejectedMachineLogins: () => this.rejectedMachineLogins,
    waitsForAReset: (provider) => this.limitHold.waitsForAReset(provider),
    setDeliveryFailures: (value) => {
      this.deliveryFailures = value
    },
    forgetTheWalls: () => this.limitHold.forgetTheWalls(),
    aScheduleRowWasKept: (...args) => this.serviceStarts.aScheduleRowWasKept(...args),
    aWindowSeesIt: (session) => this.aWindowSeesIt(session),
    compactBeforeTheNextInput: (session) =>
      this.compactionRequests.compactBeforeTheNextInput(session),
    emit: (session, message) => this.emit(session, message),
    endItsOwnWordsAfterAStop: (session) => this.heldQueue.endItsOwnWordsAfterAStop(session),
    endOnAMovedSignIn: (session, wasFor) => this.endOnAMovedSignIn(session, wasFor),
    flushQueued: (session) => this.flushQueued(session),
    forgetARefusedLogin: (key, provider) =>
      this.providerCredentials.forgetARefusedLogin(key, provider),
    isCurrentLife: (session) => this.waitsStaleAndLevels.isCurrentLife(session),
    itsCalendar: () => this.itsCalendar(),
    keepAWindowFirstSeen: () => this.usageReadings.keepAWindowFirstSeen(),
    keepWhatALimitCut: (session, turn, limit) =>
      this.cutTurnContinuations.keepWhatALimitCut(session, turn, limit),
    settleUsageRefusableInput: (session, event, at) =>
      this.limitHold.settleUsageRefusableInput(session, event, at),
    keepWhatItsProgramCut: (session) => this.restartCuts.keepWhatItsProgramCut(session),
    lookAtTheLimitAgain: (provider) => this.limitHold.lookAtTheLimitAgain(provider),
    markItsProvidersReset: (session, at) => this.markItsProvidersReset(session, at),
    noteStaleEvent: (session) => this.waitsStaleAndLevels.noteStaleEvent(session),
    noteTheWindowsSeen: (provider, event) => this.usageReadings.noteTheWindowsSeen(provider, event),
    noteWhatATurnSaysOfTheKey: (session, event) =>
      this.providerCredentials.noteWhatATurnSaysOfTheKey(session, event),
    now: () => this.now(),
    providersMoved: (message) => this.providersMoved(message),
    publishAgentInfoIfChanged: (session) => this.publishAgentInfoIfChanged(session),
    publishStateIfChanged: (session) => this.publishStateIfChanged(session),
    publishProviderLimitFactsSoon: (conversation) =>
      this.providerLimitReads.publishProviderLimitFactsSoon(conversation),
    readsAnOlderLogin: (session) => this.readsAnOlderLogin(session),
    reconcileWork: (holders) => this.reconciliation.reconcileWork(holders),
    record: (session, write, table) => this.registration.record(session, write, table),
    recordLimitAccount: (session) => this.limitHold.recordLimitAccount(session),
    recordMemoryNotes: (session, at) => this.recordMemoryNotes(session, at),
    recordPlanPhase: (session) => this.providerAnswers.recordPlanPhase(session),
    recordWhatItReportsRunning: (session) =>
      this.agentBookAndModels.recordWhatItReportsRunning(session),
    theProgramLoginReaches: (session) => this.theProgramLoginReaches(session),
    refusedLoginOfSession: (session) => this.providerCredentials.refusedLoginOfSession(session),
    rememberLedgerOrdinal: (session, ordinal) =>
      this.registration.rememberLedgerOrdinal(session, ordinal),
    reopenForWhatWaits: (session) => this.reopenForWhatWaits(session),
    stopNowIfIdle: (...args) => this.conversationIdle.stopNow(...args),
    retryAskRecording: (...args) => this.askRecording.retryAskRecording(...args),
    routeRequest: (session, event, wire) =>
      this.questionDelivery.routeRequest(session, event, wire),
    sayWhatIsScheduled: (session, at, stated) => this.sayWhatIsScheduled(session, at, stated),
    sayWhetherALevelMovedItsWork: (session, event) =>
      this.stallNotices.sayWhetherALevelMovedItsWork(session, event),
    showWriteFailure: (session, error) => this.registration.showWriteFailure(session, error),
    takeLedgerOrdinal: (session) => this.registration.takeLedgerOrdinal(session),
    takeTheLevels: (session, event) => this.waitsStaleAndLevels.takeTheLevels(session, event),
    takeTheUsage: (session, event) => this.usageReadings.takeTheUsage(session, event),
    takeWhatItsStopEnded: (session, event) => this.turnWords.takeWhatItsStopEnded(session, event),
    tellItWhatCompactedIt: (session, request) =>
      this.compactionRequests.tellItWhatCompactedIt(session, request),
    tellWhoeverGaveTheWork: (...args) => this.stallNotices.tellWhoeverGaveTheWork(...args),
    theOpenTurnOf: (session) => this.cutTurnContinuations.theOpenTurnOf(session),
    theStateWasAskedFor: (conversation) => this.changeTracking.theStateWasAskedFor(conversation),
    wakeForOwedQuestions: (session, terminal) =>
      this.questionDelivery.wakeForOwedQuestions(session, terminal),
    whatItsTurnWasFor: (session) => this.whatItsTurnWasFor(session),
    whatWasPassedOnEnded: (...args) => this.assistant.whatWasPassedOnEnded(...args),
  })

  private deliver(session: HostedSession, given: RuntimeEvent): void {
    this.eventDelivery.deliver(session, given)
  }

  private recordMemoryNotes(session: HostedSession, at: number): RuntimeEventMessage | null {
    const { event, names } = notesThatAppeared(
      session.memoryNoteDir,
      session.memoryNotes,
      session.memoryNotesListedAtOpening,
    )
    session.memoryNotes = names
    if (!session.turnOpened) return null
    session.turnOpened = false
    return event === null ? null : this.askRecording.recordOurs(session, event, at)
  }
}

function headOf(text: string, limit: number): number {
  if (text.length <= limit) return limit
  const before = text.charCodeAt(limit - 1)
  return before >= 0xd800 && before <= 0xdbff ? limit - 1 : limit
}

function overflowsKept(kept: readonly (readonly [SendOverflow | null, ResourceRow | null])[]): {
  readonly overflow?: readonly SendOverflow[]
} {
  const overflow = kept.flatMap(([one, row]) =>
    one === null || row === null ? [] : [{ ...one, file: { ...one.file, resource: row.resource } }],
  )
  return overflow.length === 0 ? {} : { overflow }
}
