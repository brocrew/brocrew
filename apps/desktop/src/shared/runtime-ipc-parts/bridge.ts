import type { PauseAct } from './commands'
import type { ConnectionKindView, ConnectionView } from '../connection-views'
import type { AddedProviderConnection } from '../provider-connection-edit'
import type { UpdateProviderConnectionInput } from '../provider-connection-edit'
import type { AgentIdentity } from '../agent-identity-contracts'
import type {
  AgentMemoryAmended,
  AgentMemoryReading,
  MemoryAmendmentAsked,
  MemoryCheckAsked,
  MemoryChecked,
  MemoryUndoAsked,
} from '../agent-memory'
import type { AgentRemoved } from '../agent-roster'
import type { RulesBaseline } from '../agent-rules'
import type { ArchiveOutcome, DeleteOutcome, DeleteVerdict } from '../conversation-archive'
import type {
  AllConversationTasksInput,
  AllConversationTasksResult,
  ConversationTaskPageInput,
  ConversationTaskPageResult,
} from '../conversation-task-page'
import type {
  ConversationIdentity,
  ConversationIdentityBatchInput,
  ConversationRenameInput,
  ConversationRenameResult,
  ConversationTitleHistory,
  ConversationTitleHistoryInput,
  CurrentRulesInput,
  CurrentRulesResult,
} from '../conversation-title'
import type {
  ResumableSessionInfo,
  UnresumableSessionInfo,
} from '../conversation-listing-contracts'
import type { PublicationEpoch } from '../data-version'
import type { DigestReading } from '../digest'
import type { ExternalMcpServerReach, ExternalMcpServerRow } from '../external-mcp'
import type { LimitsDisplayAnswer, LimitsDisplayChanged } from '../limits-display'
import type { LinkResolution } from '../link-resolution'
import type { ListingAnswer, RecentConversation } from '../listing-published'
import type {
  AgentModelChoice,
  ModelChoiceSaved,
  ModelList,
  SessionSettingChanged,
} from '../model-choice-contracts'
import type { DecideMoveRequestInput, MoveRequestAck } from '../move-contracts'
import type { AgentInstructionsReading, InstructionUnread } from '../own-instructions'
import type { OwnNotesReading, OwnNotesUnread, OwnNotesWrite } from '../own-notes'
import type { PersonsQueueAnswer } from '../persons-published'
import type { WorkClosedByAPerson, WorkTakenBackByAPerson } from '../piece-called'
import type {
  ProviderLaunchChoices,
  ProviderModelReadInput,
  ResolveProviderLaunchInput,
  ResolvedProviderLaunch,
} from '../provider-launch'
import type { LedgerWalk, PersonsDecision } from '../question-contracts'
import type { RecentActivityReading } from '../recent-activity'
import type { RuntimeChangeMessage } from './change-notices'
import type {
  ScheduledOccurrence,
  ScheduledWorkId,
  ScheduledWorkRow,
} from '../scheduled-work-contract'
import type {
  MethodBody,
  MethodChangeResult,
  MethodDeleteSelection,
  MethodHistoryResult,
  MethodLibrary,
} from '../saved-method-library'
import type { SkillsReply, SkillsRequest } from '../skills-window'
import type { WhatEachConversationIsWaitingOn, WorkGivenOut } from '../task-contracts'
import type { ForestListed, ForestNodesPage, ForestReading, ForestScope } from '../the-whole-forest'
import type { WhatIsBeingDone } from '../what-is-being-done'
import type { WhatTheModelGot, WhatThisAgentWasGiven } from '../what-this-agent-was-given'
import type { WhoCalledWhom } from '../who-called-whom'
import type { WorkspaceReading } from '../workspace-reading'
import type { AgentIdentities, NewAgent } from './identity'
import type {
  AdoptionReport,
  ExportAsked,
  ExportedSession,
  ImportedBundle,
  ImportedFromHome,
  ImportedRecording,
  LibraryEntry,
  LibraryPage,
  SetStarredConversation,
  LibraryQuery,
  RebuiltLedger,
} from './library'
import type {
  ApiKeyChanged,
  ApiKeyStatus,
  CheckProviderAuthInput,
  KeptRuleRemoved,
  KeptRules,
  ProviderCapabilityMap,
  ProviderConfigInfo,
  ProviderHomesReprovision,
  ProviderProfileInput,
  ProviderResources,
  ProviderSignInResult,
  ProviderUsageReading,
  ProvidersChangedMessage,
} from './providers'
import type {
  ChildSendResult,
  ChildStateResult,
  ChildWorkInput,
  ChildWorkResult,
  ConfigFileResult,
  FilesKeptForWindow,
  FilesKeptScope,
  InstructionSourceResult,
  MessagePath,
  MessagePathAsk,
  MessagePathTarget,
  OpenMessagePathResult,
  ResourceDrawing,
  ResourceReading,
  ResourceReveal,
  RevealResult,
  SessionPathTarget,
  WorkflowOutputResult,
} from './resources'
import type {
  AgentProviderSet,
  AnswerAck,
  AnswerActionInput,
  ApprovalModeDisclosure,
  CancelQueuedMessageInput,
  CreateSessionInput,
  CreatedSession,
  EarlierHistoryInput,
  EndPlanModeInput,
  FirstMessageAnswer,
  HistoryWindow,
  LaunchInput,
  LookInput,
  ProcessMemory,
  ProviderAnswerAck,
  QueueOutcome,
  WordsKeptForItsStart,
  RefusedLaunch,
  ReleasedSession,
  RespondPermissionInput,
  RespondUserInputInput,
  ResumeInput,
  ResumedSession,
  RuntimeEventMessage,
  RuntimeStatesMessage,
  SendInput,
  SessionInput,
  SessionLivenessMessage,
  SetApprovalModeInput,
  SetSessionSettingInput,
  StartAndSendInput,
  StopBackgroundWorkInput,
} from './sessions'
import type {
  AuthState,
  CommandTail,
  ProviderSetup,
  ReprovisionOutcome,
  ToolAnswer,
} from '@brobot2/runtime'
import type { ApiKeyCheck, ProviderVersion } from '@brobot2/runtime/provider-module'
import type { Provider, ProviderConnection, ProviderDescriptor } from '@brobot2/shared'

/** The API the preload exposes on `window.api.runtime`. */
export interface RuntimeBridge {
  providerLaunchChoices(input: ProviderModelReadInput): Promise<ProviderLaunchChoices>
  resolveProviderLaunch(input: ResolveProviderLaunchInput): Promise<ResolvedProviderLaunch>
  skills(request: SkillsRequest): Promise<SkillsReply>
  /**
   * `answerARefusal: true` answers a launch refusal that has a reason as a {@link RefusedLaunch}.
   * One generic signature, not overloads, so a bad input is reported property by property.
   */
  createSession<Asked extends true | undefined = undefined>(
    input: CreateSessionInput & { readonly answerARefusal?: Asked },
  ): Promise<Asked extends true ? CreatedSession | RefusedLaunch : CreatedSession>
  send(input: SendInput): Promise<WordsKeptForItsStart | void>
  /** Asks the running turn to stop, then sends once it has ended. */
  sendInterrupting(input: SendInput): Promise<WordsKeptForItsStart | void>
  /** Hold this until the running turn ends, then send it. */
  queueMessage(input: SendInput): Promise<QueueOutcome>
  /** Take a queued message back before it is sent. */
  cancelQueuedMessage(input: CancelQueuedMessageInput): Promise<void>
  /** Take a held message back and stop the turn, as one press, so its words never go. */
  takeBackAndStop(input: CancelQueuedMessageInput): Promise<void>
  respondPermission(input: RespondPermissionInput): Promise<ProviderAnswerAck>
  respondUserInput(input: RespondUserInputInput): Promise<ProviderAnswerAck>
  resolveLink(target: string): Promise<LinkResolution>
  /** A person answers a to-do an agent asked of them: Done or Can't do it, with a note. */
  answerAction(input: AnswerActionInput): Promise<AnswerAck>
  decideMoveRequest(input: DecideMoveRequestInput): Promise<MoveRequestAck>
  interrupt(input: SessionInput): Promise<void>
  pause(act: PauseAct): Promise<boolean>
  /**
   * Asks one background command to stop, leaving the turn running; `true` means the ask went out.
   */
  stopBackgroundWork(input: StopBackgroundWorkInput): Promise<boolean>
  close(input: SessionInput): Promise<void>
  refreshConfig(input: SessionInput): Promise<ProviderConfigInfo>
  compact(input: SessionInput): Promise<void>
  /** Stop proposing, start doing, and tell the agent so, in one step. */
  endPlanMode(input: EndPlanModeInput): Promise<void>
  setApprovalMode(input: SetApprovalModeInput): Promise<ApprovalModeDisclosure>
  setSessionSetting(input: SetSessionSettingInput): Promise<SessionSettingChanged>
  listResumable(): Promise<ResumableSessionInfo[]>
  listUnresumable(): Promise<UnresumableSessionInfo[]>
  adoptSessions(): Promise<AdoptionReport>
  exportSession(input: ExportAsked): Promise<ExportedSession>
  /**
   * `path` is a file the person chose, typed or picked with {@link RendererApi.chooseBundle}.
   * A refusal comes back as a value.
   */
  importBundleFile(input: { path: string }): Promise<ImportedBundle>
  resume(input: ResumeInput): Promise<ResumedSession>
  /**
   * Shows one conversation in this window and starts nothing. {@link
   * CreatedSession.cannotTakeAMessage} says when a message from here cannot continue it.
   */
  look(input: LookInput): Promise<ResumedSession>
  /**
   * This window no longer has the conversation open: rows written while nothing runs it stop
   * coming here until it looks again.
   */
  stopLooking(input: SessionInput): Promise<void>
  /**
   * A person's first message and the start it causes, in one act: either the words go and it runs
   * here, or nothing it started is left running (unless something else reached it first:
   * {@link FirstMessageNotSent.running}). Events of the start arrive before this resolves.
   */
  startAndSend(input: StartAndSendInput): Promise<FirstMessageAnswer>
  /**
   * Stops this window's pending launch and awaits its close; `false` when no such launch is
   * pending.
   */
  cancelLaunch(input: LaunchInput): Promise<boolean>
  /**
   * Every session the host still runs for this window, to correct the renderer's own list.
   * Called when a window's store is built.
   */
  attachOpen(): Promise<ResumedSession[]>
  /**
   * Take over a running conversation nobody owns; it arrives as a re-attach does.
   * Rejects with which refusal it is rather than answering null.
   */
  claim(input: SessionInput): Promise<ResumedSession>
  /**
   * Hand a conversation back to nobody, the inverse of {@link RuntimeBridge.claim}.
   * Rejects with which refusal it is, as claim does.
   */
  release(input: SessionInput): Promise<ReleasedSession>
  /**
   * Open routed requests waiting on a person. Read-only; the queue answers through the request's
   * response verb and can answer an unowned conversation without claiming it.
   */
  decisionsForAPerson(): Promise<LedgerWalk<PersonsDecision>>
  readLimitsDisplay(): Promise<LimitsDisplayAnswer>
  onLimitsDisplayChanged(listener: (message: LimitsDisplayChanged) => void): () => void
  /** This run's publisher, which stamped answers and notices name. */
  currentEpoch(): Promise<PublicationEpoch>
  /** The person's queue as one stamped publication: eight parts, each with its own coverage. */
  personsQueue(): Promise<PersonsQueueAnswer>
  /** Both halves of the listing as one stamped publication. */
  listConversations(): Promise<ListingAnswer>
  listRecentConversations(): Promise<readonly RecentConversation[]>
  digest(from: number, to: number): Promise<DigestReading>
  recentActivity(input: { from: number; to: number }): Promise<RecentActivityReading>
  workGivenBy(input: { sessionId: string }): Promise<LedgerWalk<WorkGivenOut>>
  whoCalledWhom(input: { sessionId: string }): Promise<WhoCalledWhom>
  readWorkspace(): Promise<WorkspaceReading>
  readScheduledWork(): Promise<readonly ScheduledWorkRow[]>
  cancelScheduledWork(input: ScheduledWorkId): Promise<boolean>
  dismissScheduledReminder(input: ScheduledOccurrence): Promise<boolean>
  claimScheduledReminderToast(input: ScheduledOccurrence): Promise<boolean>
  whatIsBeingDone(): Promise<WhatIsBeingDone>
  /**
   * Polled: a wait moves when another conversation's ledger is written, which this conversation's
   * stream does not carry. The host words each row (`ConversationWaiting.waitingOnTheWorkOf`); the
   * window only draws it. `waiting-on-a-worker` asks nobody for anything, so it is not a `Needing`.
   */
  whatEachConversationIsWaitingOn(): Promise<WhatEachConversationIsWaitingOn>
  /**
   * Join it to its neighbours on the conversation id, not the identity:
   * {@link ConversationAtWork.identity} is the launcher's raw spelling and
   * `ForestConversation.identity` is the folded slug.
   */
  forestReading(scope: ForestScope): Promise<ForestReading>
  /** Nodes for up to `FOREST_PAGE` of a reading's `unfolded` conversations. */
  forestNodes(reading: ForestListed, conversations: readonly string[]): Promise<ForestNodesPage>
  /**
   * Memory of each running conversation's provider process, by pid, measured when asked;
   * a conversation with no figure is left out.
   */
  processMemory(): Promise<ProcessMemory>
  /** Our sessions and the user's own provider homes, merged and searchable. */
  listLibrary(input: LibraryQuery): Promise<LibraryPage>
  listStarredConversations(): Promise<readonly LibraryEntry[]>
  setStarredConversation(input: SetStarredConversation): Promise<void>
  /**
   * Fills in a recorded conversation's prior messages from the home this app provisioned.
   * Takes our id, unlike {@link importUserHomeSession}, which takes the provider's.
   */
  importRecordedSession(input: { sessionId: string }): Promise<ImportedRecording>
  /** Import one conversation out of a provider home. */
  importUserHomeSession(input: {
    provider: Provider
    providerSessionId: string
  }): Promise<ImportedFromHome>
  /** Re-reads the provider's file and replaces our transcript of it; what a `stale` row offers. */
  rebuildLedger(input: { sessionId: string }): Promise<RebuiltLedger>
  /**
   * No `path` parameter: the path is looked up in this app's ledger, so the channel cannot read
   * an arbitrary file.
   */
  readWorkflowOutput(input: SessionInput & { taskId: string }): Promise<WorkflowOutputResult>
  /** Named by its index in the provider's list of loaded files, not by path. */
  readInstructionSource(input: SessionInput & { index: number }): Promise<InstructionSourceResult>
  /**
   * No `sessionId`: the id names a row in this app's own table, so a recording can open a
   * resource as a live conversation can.
   */
  readResource(input: { resourceId: string }): Promise<ResourceReading>
  /** A kept picture or PDF by id: its bytes and the type to draw them as. */
  drawResource(input: { resourceId: string }): Promise<ResourceDrawing>
  /** Shows a kept file in its folder by id; nothing is opened. */
  revealResource(input: { resourceId: string }): Promise<ResourceReveal>
  /** What each path-like text in one message names now. */
  resolveMessagePaths(input: MessagePathAsk): Promise<MessagePath[]>
  /** Opens a document on the allowlist in its default app, else shows the path in the file manager. */
  openMessagePath(input: MessagePathTarget): Promise<OpenMessagePathResult>
  /** Shows the path in the file manager; never opens it. */
  revealMessagePath(input: MessagePathTarget): Promise<RevealResult>
  filesKept(input: FilesKeptScope): Promise<FilesKeptForWindow>
  filesLibrary(
    request: import('../files-library').FilesLibraryRequest,
  ): Promise<import('../files-library').FilesLibraryResult>
  teamProfileGraph(
    request: import('../team-profile-graph').TeamProfileGraphRequest,
  ): Promise<import('../team-profile-graph').TeamProfileGraphResult>
  searchWork(input: {
    conversation: string
    query: import('../work-search').WorkSearchQuery
  }): Promise<import('../work-search').WorkSearchResult>
  /** Shows one of this session's paths in its folder; nothing is opened. */
  revealPath(input: SessionInput & { target: SessionPathTarget }): Promise<RevealResult>
  /**
   * By name, not path: main looks it up among the files this session's provider config declares,
   * `auth.json` included.
   */
  readConfigFile(input: SessionInput & { name: string }): Promise<ConfigFileResult>
  /** Polled while a card shows a running command. */
  readCommandOutput(input: SessionInput & { toolCallId: string }): Promise<CommandTail | null>
  /** Not polled: a tool's answer does not change once it lands. */
  readToolAnswer(input: SessionInput & { toolCallId: string }): Promise<ToolAnswer | null>
  /**
   * No `path` parameter: the folder comes from the session's provider home, and the agent id
   * must be one this app's ledger recorded.
   */
  readChildWork(input: SessionInput & ChildWorkInput): Promise<ChildWorkResult>
  /** Polled while a child viewer is open; the agent id must be one the ledger recorded. */
  readChildState(input: SessionInput & { agentId: string }): Promise<ChildStateResult>
  /**
   * Main re-reads the child's state and answers a refusal while it is working, not only the button.
   */
  sendToChild(input: SessionInput & { agentId: string; text: string }): Promise<ChildSendResult>
  /**
   * The page before `before`, for a live session or a recording alike; a position rather than a
   * page index stays correct while a live session appends.
   */
  earlierHistory(input: EarlierHistoryInput): Promise<HistoryWindow>
  /**
   * The newest page, for 'jump to latest': a window that scrolled far back has released the tail
   * and cannot fold the live stream without it.
   */
  latestHistory(input: SessionInput): Promise<HistoryWindow>
  targetHistory(
    input: SessionInput & { target: import('../transcript-target').TranscriptTarget },
  ): Promise<HistoryWindow | null>
  /**
   * Takes no session: the launcher asks before one exists. Ask this rather than branching on
   * the provider.
   */
  capabilities(): Promise<ProviderCapabilityMap>
  /** Registered descriptor facts in declaration order, without probing a provider. */
  providerCatalogue(): Promise<readonly ProviderDescriptor[]>
  /** Existing connection metadata only; no credential, home preparation or provider probe. */
  providerConnections(): Promise<readonly ProviderConnection[]>
  connectionKinds(provider: Provider): Promise<readonly ConnectionKindView[]>
  /**
   * The set-up connections, and an added one that lost its key, each with its kind. Status is only
   * what the door itself learned.
   */
  connectionViews(provider?: Provider): Promise<readonly ConnectionView[]>
  updateProviderConnection(input: UpdateProviderConnectionInput): Promise<ProviderConnection>
  addProviderConnection(input: {
    provider: Provider
    name: string
    key: string
  }): Promise<AddedProviderConnection>
  addServerConnection(input: {
    provider: Provider
    name: string
    host: string
  }): Promise<ConnectionView>
  removeProviderConnection(input: { provider: Provider; connectionId: string }): Promise<void>
  /**
   * The one model list a person picks from: the provider's rows and hand-added ones, the last
   * pick, and what a new conversation starts on.
   */
  modelList(input: ProviderModelReadInput): Promise<ModelList>
  /** Answers the hand-added models. */
  addHandAddedModel(input: { provider: Provider; model: string }): Promise<readonly string[]>
  /** Answers the hand-added models. */
  deleteHandAddedModel(input: { provider: Provider; model: string }): Promise<readonly string[]>
  /** 🔒 Where a provider's API key stands — never the key. */
  apiKeyStatus(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyStatus>
  /**
   * 🔒 Keep a provider's API key, replacing any before it; answers where it stands now, and
   * `refused` — words to act on, never the key — when it was not kept.
   */
  setApiKey(input: {
    provider: Provider
    key: string
    connectionId?: string
  }): Promise<ApiKeyChanged>
  /** 🔒 Stop using a provider's API key; answers where it stands now. */
  removeApiKey(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyChanged>
  /** Asks the provider whether it accepts the key that is set. */
  checkApiKey(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyCheck>
  /** ⚑ Each provider's program as this install bundles it ({@link ProviderVersion}). */
  providerVersions(): Promise<Readonly<Record<Provider, ProviderVersion>>>
  /** Every rule an *Always allow* kept beyond its conversation, file by file. */
  keptRules(): Promise<KeptRules>
  /** Remove one rule the kept-rules list holds from its file. */
  removeKeptRule(input: {
    provider: Provider
    file: string
    kept: string
  }): Promise<KeptRuleRemoved>
  /**
   * How a person puts each provider's own login on this computer: its tool, the installer and
   * sign-in command for this platform, and which platform that is. `null` for a provider that signs
   * in inside this app and needs nothing installed.
   */
  providerSetup(): Promise<Readonly<Record<Provider, ProviderSetup | null>>>
  /**
   * ⚑ Each provider's newest usage reading per metered window ({@link ProviderUsageReading}); an
   * empty list is no reading yet. ⚑ {@link onProvidersChanged} says when a new one lands.
   */
  providerUsage(): Promise<Readonly<Record<Provider, readonly ProviderUsageReading[]>>>
  /**
   * Measured when asked, no more often than every five seconds (a sooner ask gets the last
   * answer); nothing is measured while nobody asks.
   */
  providerResources(): Promise<Readonly<Record<Provider, ProviderResources>>>
  /**
   * ⚑ A provider's login or usage moved ({@link ProvidersChangedMessage}). Returns the
   * unsubscribe.
   */
  onProvidersChanged(listener: (message: ProvidersChangedMessage) => void): () => void
  /**
   * Profile ids from the provider-home folders, the default always listed first.
   * A launch can create a folder, so RuntimeScreen re-reads after one.
   */
  profiles(): Promise<string[]>
  /**
   * Rejects when the slug is taken; slugs compare case-folded, so `Worker` and `worker` are one
   * identity.
   */
  createAgent(input: NewAgent): Promise<AgentIdentity>
  /** The agent roster, service identities and external server associations. */
  agentIdentities(): Promise<AgentIdentities>
  /** A person's verb; rejects with a sentence when the server cannot be registered. */
  registerExternalMcpServer(input: {
    name: string
    url: string
    reach: ExternalMcpServerReach
  }): Promise<ExternalMcpServerRow>
  /** `false` when no such server was registered. */
  removeExternalMcpServer(input: { serverId: string }): Promise<boolean>
  /**
   * `null` hands it back to the app's fallback; null answer when the identity has no row.
   * A running conversation keeps its provider.
   */
  setAgentProvider(input: {
    profileId: string
    provider: Provider | null
  }): Promise<AgentProviderSet | null>
  /**
   * `null` clears the name; null answer when the identity has no row.
   * A rename is announced on the `agents` change subject.
   */
  setAgentDisplayName(input: {
    profileId: string
    displayName: string | null
  }): Promise<AgentIdentity | null>
  readConversationIdentity(input: { sessionId: string }): Promise<ConversationIdentity | null>
  readConversationIdentities(
    input: ConversationIdentityBatchInput,
  ): Promise<readonly ConversationIdentity[]>
  readConversationTasks(input: ConversationTaskPageInput): Promise<ConversationTaskPageResult>
  readAllConversationTasks(input: AllConversationTasksInput): Promise<AllConversationTasksResult>
  readConversationTitleHistory(
    input: ConversationTitleHistoryInput,
  ): Promise<ConversationTitleHistory | null>
  renameConversation(input: ConversationRenameInput): Promise<ConversationRenameResult>
  setCurrentRules(input: CurrentRulesInput): Promise<CurrentRulesResult>
  /**
   * Take back the piece a service is on, as a person (see {@link RuntimeCommandResults.takeBackWork}).
   */
  takeBackWork(input: { piece: string }): Promise<WorkTakenBackByAPerson>
  /** Close stopped work, as a person (see {@link RuntimeCommandResults.closeWork}). */
  closeWork(input: { piece: string }): Promise<WorkClosedByAPerson>
  /**
   * What this identity's new conversations start on; `provider: null` clears it.
   * An open conversation keeps its own.
   */
  setAgentModelAndEffort(input: {
    profileId: string
    provider: Provider | null
    model: string | null
    effort: string | null
    connectionId?: string
  }): Promise<ModelChoiceSaved>
  /** The default `setAgentModelAndEffort` wrote, or `null`. */
  agentModelAndEffort(input: { profileId: string }): Promise<AgentModelChoice | null>
  /** Null when nothing was written, such as when a newer version was saved since `baseline`. */
  instructAgent(input: {
    profileId: string
    baseline?: RulesBaseline
    text: string
    broughtBack?: number
  }): Promise<AgentInstructionsReading | null>
  /** Every version this identity has been given, and every ask waiting against it. */
  agentInstructions(input: { profileId: string }): Promise<AgentInstructionsReading>
  agentMethods(input: {
    profileId: string
    offset?: number
    limit?: number
  }): Promise<MethodLibrary | null>
  agentMethodBody(input: { profileId: string; key: string }): Promise<MethodBody | null>
  agentMethodChanges(input: {
    profileId: string
    offset?: number
    limit?: number
  }): Promise<MethodHistoryResult>
  removeAgentMethod(input: {
    profileId: string
    selection: MethodDeleteSelection
  }): Promise<MethodChangeResult>
  undoAgentMethod(input: { profileId: string; changeId: string }): Promise<MethodChangeResult>
  checkInterruptedAgentMethods(input: { profileId: string }): Promise<MethodChangeResult>
  agentOwnNotes(input: { profileId: string }): Promise<OwnNotesReading | null>
  agentOwnNotesUnread(input: { profileId: string }): Promise<OwnNotesUnread>
  saveOwnNotes(input: { profileId: string } & OwnNotesWrite): Promise<OwnNotesReading | null>
  undoOwnNotes(input: {
    profileId: string
    expectedVersion: number
  }): Promise<OwnNotesReading | null>
  markOwnNotesSeen(input: { profileId: string; throughVersion: number }): Promise<boolean>
  agentRulesUnread(input: { profileId: string }): Promise<InstructionUnread>
  undoAgentRules(input: {
    profileId: string
    expectedVersion: number
  }): Promise<AgentInstructionsReading | null>
  markAgentRulesSeen(input: { profileId: string; throughVersion: number }): Promise<boolean>
  /**
   * This identity's memory under every provider, read now, with a person's amendments.
   * Needs no conversation. Paged with `after` or `limit`.
   */
  agentMemory(input: {
    profileId: string
    offset?: number
    limit?: number
  }): Promise<AgentMemoryReading>
  /**
   * The launch record when kept, otherwise a marked composition made now; files and memory are
   * read now.
   */
  whatThisAgentWasGiven(sessionId: string): Promise<WhatThisAgentWasGiven>
  /**
   * One message as the model got it: BroBot's parts in reading order and the provider's record of
   * the turn. `ordinal` is the message's place in the conversation's record.
   */
  whatTheModelGot(sessionId: string, ordinal: number): Promise<WhatTheModelGot>
  /**
   * Removes or corrects one memory entry and answers with the store as it now stands;
   * null when the identity has no row.
   */
  amendAgentMemory(input: MemoryAmendmentAsked): Promise<AgentMemoryAmended | null>
  undoAgentMemory(input: MemoryUndoAsked): Promise<AgentMemoryAmended | null>
  checkInterruptedMemory(input: MemoryCheckAsked): Promise<MemoryChecked | null>
  /** Approve or refuse one ask an agent made against an identity's instructions. */
  decideInstruction(input: { askId: string; approve: boolean }): Promise<AnswerAck>
  /** Approve or refuse one agent's request to register an MCP server. */
  decideMcpServerRequest(input: { requestId: string; approve: boolean }): Promise<AnswerAck>
  /**
   * Refused while anything holds the identity. Its provider-home folders stay on disk
   * (`AGENT_REMOVAL_MEANS`).
   */
  removeAgent(input: { profileId: string }): Promise<AgentRemoved>
  /** Archive a conversation and the helpers below it: stopped, kept, and out of the person's lists. */
  archiveConversation(input: { sessionId: string }): Promise<ArchiveOutcome>
  /** Bring an archived conversation and its archived helpers back to the person's lists. */
  restoreConversation(input: { sessionId: string }): Promise<ArchiveOutcome>
  /** What deleting a conversation would remove, each part for the person to tick. */
  checkDeleteConversation(input: { sessionId: string }): Promise<DeleteVerdict>
  /** Delete the ticked parts of a conversation, and nothing else. */
  deleteConversation(input: { sessionId: string; parts: string[] }): Promise<DeleteOutcome>
  /** The approval mode new conversations begin in; a running conversation keeps its own. */
  setDefaultApprovalMode(input: {
    mode: 'ask' | 'auto'
  }): Promise<{ defaultApprovalMode: 'ask' | 'auto' }>
  /**
   * Whether a profile's credential can still run a turn, asked of its connection or provider
   * program, not inferred from an error sentence.
   */
  checkProviderAuth(input: CheckProviderAuthInput): Promise<AuthState>
  /**
   * Re-establishes this profile's use of its connection's sign-in; the provider's auth operation
   * supplies the result.
   */
  reprovisionProviderAuth(
    input: ProviderProfileInput & { connectionId?: string },
  ): Promise<ReprovisionOutcome>
  /** Re-copy this install’s profile homes, preserving keys and running tasks; reopen idle sessions. */
  reprovisionProviderHomes(input: {
    provider: Provider
    statusOnly?: boolean
  }): Promise<ProviderHomesReprovision>
  /**
   * Sign this profile into its own account. **Resolves when the browser flow settles**, which may
   * be minutes — render a Cancel beside it and call {@link RuntimeBridge.cancelProviderSignIn}.
   */
  signInProvider(
    input: ProviderProfileInput & { connectionId?: string },
  ): Promise<ProviderSignInResult>
  /** Withdraw an in-flight sign-in. Safe when there is none. */
  cancelProviderSignIn(input: ProviderProfileInput): Promise<void>
  onEvent(listener: (message: RuntimeEventMessage) => void): () => void
  onLiveness(listener: (message: SessionLivenessMessage) => void): () => void
  /**
   * Something this window lists has moved: ask again (see {@link RUNTIME_CHANGED_CHANNEL}).
   * Returns the unsubscribe.
   */
  onChanged(listener: (message: RuntimeChangeMessage) => void): () => void
  /**
   * What an agent is doing now, and which files were kept; see {@link RUNTIME_STATES_CHANNEL}.
   * Returns the unsubscribe.
   */
  onStates(listener: (message: RuntimeStatesMessage) => void): () => void
}
