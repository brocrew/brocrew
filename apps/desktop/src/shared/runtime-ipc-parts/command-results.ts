import type { ConnectionKindView, ConnectionView } from '../connection-views'
import type { ScheduledWorkRow } from '../scheduled-work-contract'
import type {
  AddedProviderConnection,
  UpdatedProviderConnection,
} from '../provider-connection-edit'
import type { AgentIdentity } from '../agent-identity-contracts'
import type { AgentMemoryAmended, AgentMemoryReading, MemoryChecked } from '../agent-memory'
import type { AgentRemoved } from '../agent-roster'
import type { AssistantStands, AssistantStarted } from '../assistant'
import type { ArchiveOutcome, DeleteOutcome, DeleteVerdict } from '../conversation-archive'
import type {
  AllConversationTasksResult,
  ConversationTaskPageResult,
} from '../conversation-task-page'
import type {
  ConversationIdentity,
  ConversationRenameResult,
  ConversationTitleHistory,
  CurrentRulesResult,
} from '../conversation-title'
import type {
  ResumableSessionInfo,
  UnresumableSessionInfo,
} from '../conversation-listing-contracts'
import type { PublicationEpoch } from '../data-version'
import type { DigestReading } from '../digest'
import type { ExternalMcpServerRow } from '../external-mcp'
import type { LimitsDisplayAnswer } from '../limits-display'
import type { LinkResolution } from '../link-resolution'
import type { ListingAnswer, RecentConversation } from '../listing-published'
import type { ModelList, SessionSettingChanged } from '../model-choice-contracts'
import type { MoveRequestAck } from '../move-contracts'
import type { AgentInstructionsReading, InstructionUnread } from '../own-instructions'
import type { OwnNotesReading, OwnNotesUnread } from '../own-notes'
import type { PersonsQueueAnswer } from '../persons-published'
import type { WorkClosedByAPerson, WorkTakenBackByAPerson } from '../piece-called'
import type { ProviderLaunchChoices, ResolvedProviderLaunch } from '../provider-launch'
import type { LedgerWalk, PersonsDecision } from '../question-contracts'
import type { RecentActivityReading } from '../recent-activity'
import type {
  MethodBody,
  MethodChangeResult,
  MethodHistoryResult,
  MethodLibrary,
} from '../saved-method-library'
import type { SkillsReply } from '../skills-window'
import type { WhatEachConversationIsWaitingOn, WorkGivenOut } from '../task-contracts'
import type { ForestNodesPage, ForestReading } from '../the-whole-forest'
import type { WorkUnder } from '../work-under'
import type { WhatIsBeingDone } from '../what-is-being-done'
import type { WhatTheModelGot, WhatThisAgentWasGiven } from '../what-this-agent-was-given'
import type { HeldMessageFate } from '../held-messages'
import type { WhoCalledWhom } from '../who-called-whom'
import type { WorkspaceReading } from '../workspace-reading'
import type { RuntimeCommandKind } from './commands'
import type { AgentIdentities } from './identity'
import type {
  AdoptionReport,
  ExportedSession,
  ImportedBundle,
  ImportedFromHome,
  ImportedRecording,
  LibraryEntry,
  LibraryPage,
  RebuiltLedger,
} from './library'
import type {
  ApiKeyChanged,
  ApiKeyStatus,
  KeptRuleRemoved,
  KeptRules,
  ProviderCapabilityMap,
  ProviderConfigInfo,
  ProviderHomesReprovision,
  ProviderProgramNow,
  ProviderResources,
  ProviderSignInResult,
  ProviderUsageReading,
} from './providers'
import type {
  ChildSendResult,
  ChildStateResult,
  ChildWorkResult,
  ConfigFileResult,
  FilesKeptForWindow,
  InstructionSourceResult,
  MessagePath,
  OpenMessagePathResult,
  ResourceDrawing,
  ResourceReading,
  ResourceReveal,
  RevealResult,
  WorkflowOutputResult,
} from './resources'
import type {
  AgentProviderSet,
  AnswerAck,
  ApprovalModeDisclosure,
  CreatedSession,
  FirstMessageAnswer,
  HistoryWindow,
  ProcessMemory,
  ProviderAnswerAck,
  QueueOutcome,
  WordsKeptForItsStart,
  RefusedLaunch,
  ReleasedSession,
  ResumedSession,
} from './sessions'
import type {
  AuthState,
  CommandTail,
  ProviderSetup,
  ReprovisionOutcome,
  ToolAnswer,
} from '@brobot2/runtime'
import type { ApiKeyCheck } from '@brobot2/runtime/provider-module'
import type { Provider, ProviderConnection, ProviderDescriptor } from '@brobot2/shared'

export interface RuntimeCommandResults {
  skills: SkillsReply
  /**
   * {@link RefusedLaunch} only when the command set `answerARefusal`; other refusals still reject.
   */
  createSession: CreatedSession | RefusedLaunch
  send: WordsKeptForItsStart | void
  /** Ask the running turn to stop, then send once it has ended. */
  sendInterrupting: WordsKeptForItsStart | void
  /**
   * Hold the message until the running turn ends; {@link QueueOutcome} says whether it was held or,
   * with nothing running, sent.
   */
  queueMessage: QueueOutcome
  cancelQueuedMessage: void
  /** Take a held message back and stop the turn; refused, in the cancel's words, before any stop. */
  takeBackAndStop: void
  /**
   * Whether the decision was taken, whether a refused card is still answerable, or that the
   * provider has not taken it within the host's bound.
   */
  respondPermission: ProviderAnswerAck
  /** As {@link respondPermission}, for an answer. */
  respondUserInput: ProviderAnswerAck
  resolveLink: LinkResolution
  answerAction: AnswerAck
  decideMoveRequest: MoveRequestAck
  interrupt: void
  /** Whether the pause is on after the act. */
  pause: boolean
  assistant: AssistantStands
  /** What stands after it. */
  switchAssistant: AssistantStands
  startAssistant: AssistantStarted
  /**
   * True when the stop request went out, not when the work ended: that arrives as
   * `background_work.ended`. `false`, not a rejection, when the adapter has no stop or cannot send
   * one.
   */
  stopBackgroundWork: boolean
  close: void
  compact: void
  /** A fresh read of the home — the snapshot taken at creation goes stale the moment a file changes. */
  refreshConfig: ProviderConfigInfo
  /** The disclosure after the change, which may show it as pending until the next turn. */
  setApprovalMode: ApprovalModeDisclosure
  /** The settings after the change, and what the pick became beyond it. */
  setSessionSetting: SessionSettingChanged
  /** The released plan is reported on the liveness channel, so every window watching learns it. */
  endPlanMode: void
  /** Every recorded session with a ref to resume from. */
  listResumable: ResumableSessionInfo[]
  listUnresumable: UnresumableSessionInfo[]
  adoptSessions: AdoptionReport
  exportSession: ExportedSession
  importBundleFile: ImportedBundle
  /** The reopened session, with the transcript it had before. */
  resume: ResumedSession
  /** A conversation drawn in this window: attached, taken, or from its ledger. */
  look: ResumedSession
  /** This window is no longer shown the rows of a conversation it looked at. */
  stopLooking: void
  /**
   * A person's message and the start it causes; host refusals are answered, schema refusals still
   * reject.
   */
  startAndSend: FirstMessageAnswer
  /** `false` when this window had no such launch still starting, often a race with its end. */
  cancelLaunch: boolean
  /**
   * In a reopen's shape rather than ids, so no session can go away between being named and handed
   * over.
   */
  attachOpen: ResumedSession[]
  /**
   * `handover: 'attached'`: the conversation kept running, so a reopen's corrections do not apply
   * to this life; `liveFrom` marks where it began.
   */
  claim: ResumedSession
  /**
   * The room's state for the conversation, read after the release, so the pane shows what was
   * recorded rather than inferring it from no throw.
   */
  release: ReleasedSession
  /** Every open request that never travelled, oldest routing first. */
  decisionsForAPerson: LedgerWalk<PersonsDecision>
  readLimitsDisplay: LimitsDisplayAnswer
  currentEpoch: PublicationEpoch
  personsQueue: PersonsQueueAnswer
  listConversations: ListingAnswer
  listRecentConversations: readonly RecentConversation[]
  /** One window's reading, echoed with the standing limit for any window. */
  digest: DigestReading
  recentActivity: RecentActivityReading
  workGivenBy: LedgerWalk<WorkGivenOut>
  whoCalledWhom: WhoCalledWhom
  whatBecameOfHeldMessages: readonly HeldMessageFate[]
  readWorkspace: WorkspaceReading
  readScheduledWork: readonly ScheduledWorkRow[]
  cancelScheduledWork: boolean
  dismissScheduledReminder: boolean
  claimScheduledReminderToast: boolean
  /** What each running conversation was last told it is doing. */
  whatIsBeingDone: WhatIsBeingDone
  whatEachConversationIsWaitingOn: WhatEachConversationIsWaitingOn
  forestReading: ForestReading
  forestNodes: ForestNodesPage
  workUnder: WorkUnder
  processMemory: ProcessMemory
  /** One page of the library: our sessions and the user's own, merged. */
  listLibrary: LibraryPage
  listStarredConversations: readonly LibraryEntry[]
  setStarredConversation: void
  /** What filling in one recorded conversation's prior messages did, every ending named. */
  importRecordedSession: ImportedRecording
  /** What importing one conversation out of a provider home did — every ending named. */
  importUserHomeSession: ImportedFromHome
  /** What rebuilding one conversation from its provider's file did, every ending named. */
  rebuildLedger: RebuiltLedger
  /**
   * Refusals are values with four distinct reasons; `gone` is ordinary, since a temporary output
   * can disappear.
   */
  readWorkflowOutput: WorkflowOutputResult
  /**
   * Read from disk now, which may differ from what the provider loaded at launch; the panel must
   * say so.
   */
  readInstructionSource: InstructionSourceResult
  /** A kept resource's current text, or why it could not be read. */
  readResource: ResourceReading
  /** A kept picture or PDF's bytes and the type to draw them as, or why not. */
  drawResource: ResourceDrawing
  /** A kept file shown in the file manager by its id, or why not. */
  revealResource: ResourceReveal
  /** The documents in the person's Files that are there now. */
  documents: readonly import('../person-documents').PersonDocument[]
  /** A page opened in the browser, or why not. */
  openDocument: import('../person-documents').DocumentOpened
  /** How an open document stands now, or why that can't be said. */
  documentNow: import('../person-documents').DocumentNow
  /** The files kept in one scope, or the word for a scope that names nothing. */
  filesKept: FilesKeptForWindow
  filesLibrary: import('../files-library').FilesLibraryResult
  teamProfileGraph: import('../team-profile-graph').TeamProfileGraphResult
  searchWork: import('../work-search').WorkSearchResult
  /** Where one of this session's paths is, shown in the file manager. */
  revealPath: RevealResult
  resolveMessagePaths: MessagePath[]
  openMessagePath: OpenMessagePathResult
  revealMessagePath: RevealResult
  readConfigFile: ConfigFileResult
  /**
   * `null` means no tail is held for that call; an empty `text` means one is held with nothing
   * printed.
   */
  readCommandOutput: CommandTail | null
  /**
   * `null` means nothing is held for that call; empty `parts` means the answer carried no words.
   */
  readToolAnswer: ToolAnswer | null
  /** What one sub-agent did (its transcript, journal or script), or why not. */
  readChildWork: ChildWorkResult
  /**
   * What the provider says about one child now: is it working, will it listen. Kept apart from the
   * read and the send so each verb means one thing.
   */
  readChildState: ChildStateResult
  /** Offer a message to a child. `ok: false` is ordinary: a working child refuses. */
  sendToChild: ChildSendResult
  /** The page before the one the caller holds. Same shape, so paging is one loop, not two. */
  earlierHistory: HistoryWindow
  /** The NEWEST page — what "jump to latest" reads after scrolling back released the tail. */
  latestHistory: HistoryWindow
  targetHistory: HistoryWindow | null
  /** What each provider can do, as the adapters declare it. */
  capabilities: ProviderCapabilityMap
  providerCatalogue: readonly ProviderDescriptor[]
  providerConnections: readonly ProviderConnection[]
  connectionKinds: readonly ConnectionKindView[]
  connectionViews: readonly ConnectionView[]
  updateProviderConnection: UpdatedProviderConnection
  addProviderConnection: AddedProviderConnection
  addServerConnection: ConnectionView
  removeProviderConnection: void
  /** {@link DEFAULT_PROFILE_ID} first and always present, even before any provider home exists. */
  profiles: string[]
  /** The identity read back from its row, in the shape `agentIdentities` lists. */
  createAgent: AgentIdentity
  /** Every identity a grant could name, plus the folders that are not one, plus the switch. */
  agentIdentities: AgentIdentities
  /** The registry row read back; a refusal throws with its sentence. */
  registerExternalMcpServer: ExternalMcpServerRow
  /** `false` means it was already gone, which is not an error. */
  removeExternalMcpServer: boolean
  /**
   * The identity read back, or null when there was no row; it says when a model choice was cleared
   * ({@link AgentProviderSet}).
   */
  setAgentProvider: AgentProviderSet | null
  /** Read back, or null when there was no row; the store saves a blank name as null. */
  setAgentDisplayName: AgentIdentity | null
  readConversationIdentity: ConversationIdentity | null
  readConversationIdentities: readonly ConversationIdentity[]
  readConversationTasks: ConversationTaskPageResult
  readAllConversationTasks: AllConversationTasksResult
  readConversationTitleHistory: ConversationTitleHistory | null
  renameConversation: ConversationRenameResult
  setCurrentRules: CurrentRulesResult
  /** The piece a person took back, or the rail that refused it ({@link WorkTakenBackByAPerson}). */
  takeBackWork: WorkTakenBackByAPerson
  /** The piece a person closed, or the rail that refused it ({@link WorkClosedByAPerson}). */
  closeWork: WorkClosedByAPerson
  modelList: ModelList
  providerLaunchChoices: ProviderLaunchChoices
  resolveProviderLaunch: ResolvedProviderLaunch
  /** The provider's hand-added models after the add. */
  addHandAddedModel: readonly string[]
  /** The provider's hand-added models after the delete. */
  deleteHandAddedModel: readonly string[]
  apiKeyStatus: ApiKeyStatus
  setApiKey: ApiKeyChanged
  removeApiKey: ApiKeyChanged
  checkApiKey: ApiKeyCheck
  providerVersions: Readonly<Record<Provider, ProviderProgramNow>>
  keptRules: KeptRules
  removeKeptRule: KeptRuleRemoved
  providerSetup: Readonly<Record<Provider, ProviderSetup | null>>
  providerUsage: Readonly<Record<Provider, readonly ProviderUsageReading[]>>
  providerResources: Readonly<Record<Provider, ProviderResources>>
  /** The instructions as now stored, read back, or null when there was no row. */
  instructAgent: AgentInstructionsReading | null
  /** An identity with no row and one with no rules both answer an empty history. */
  agentInstructions: AgentInstructionsReading
  agentMethods: MethodLibrary | null
  agentMethodBody: MethodBody | null
  agentMethodChanges: MethodHistoryResult
  removeAgentMethod: MethodChangeResult
  undoAgentMethod: MethodChangeResult
  checkInterruptedAgentMethods: MethodChangeResult
  agentOwnNotes: OwnNotesReading | null
  agentOwnNotesUnread: OwnNotesUnread
  saveOwnNotes: OwnNotesReading | null
  undoOwnNotes: OwnNotesReading | null
  markOwnNotesSeen: boolean
  agentRulesUnread: InstructionUnread
  undoAgentRules: AgentInstructionsReading | null
  markAgentRulesSeen: boolean
  /**
   * Each store carries a `state`, so a store never created and one with nothing written read
   * differently.
   */
  agentMemory: AgentMemoryReading
  /** The agent-input popup's read. */
  whatThisAgentWasGiven: WhatThisAgentWasGiven
  whatTheModelGot: WhatTheModelGot
  /**
   * Null when the identity has no row. A refused amendment still answers with the store as it now
   * stands, not a throw.
   */
  amendAgentMemory: AgentMemoryAmended | null
  undoAgentMemory: AgentMemoryAmended | null
  checkInterruptedMemory: MemoryChecked | null
  decideInstruction: AnswerAck
  decideMcpServerRequest: AnswerAck
  /** A payload, not a boolean: a held identity's refusal names what holds it. */
  removeAgent: AgentRemoved
  archiveConversation: ArchiveOutcome
  restoreConversation: ArchiveOutcome
  checkDeleteConversation: DeleteVerdict
  deleteConversation: DeleteOutcome
  /** Read back from the store, which reads any value but `auto` as `ask`. */
  setDefaultApprovalMode: { defaultApprovalMode: 'ask' | 'auto' }
  /** Whether this profile's credential can still run a turn. */
  checkProviderAuth: AuthState
  reprovisionProviderAuth: ReprovisionOutcome
  reprovisionProviderHomes: ProviderHomesReprovision
  /** How the sign-in ended, INCLUDING what the credential looks like afterwards. */
  signInProvider: ProviderSignInResult
  /** Nothing — cancelling is an acknowledgement, and cancelling nothing is still success. */
  cancelProviderSignIn: void
}

export type RuntimeCommandResult<K extends RuntimeCommandKind> = RuntimeCommandResults[K]
