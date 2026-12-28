import type { PauseAct, RuntimeCommandKind } from './commands'
import type { ListingPosting } from '../answer-repeats'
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
import type { ModelList, SessionSettingChanged } from '../model-choice-contracts'
import type { DecideMoveRequestInput, MoveRequestAck } from '../move-contracts'
import type { AgentInstructionsReading, InstructionUnread } from '../own-instructions'
import type { OwnNotesReading, OwnNotesUnread, OwnNoteSave } from '../own-notes'
import type { DocumentNow, DocumentOpened, PersonDocument } from '../person-documents'
import type { PersonsQueueAnswer } from '../persons-published'
import type { WorkClosedByAPerson, WorkTakenBackByAPerson } from '../piece-called'
import type { ProviderModelReadInput } from '../provider-launch'
import type { LedgerWalk, PersonsDecision } from '../question-contracts'
import type { RecentActivityReading } from '../recent-activity'
import type { RuntimeChangeMessage } from './change-notices'
import type {
  ScheduledOccurrence,
  ScheduledWorkCancellation,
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
import type { WorkUnder, WorkUnderAsked } from '../work-under'
import type { WhatIsBeingDone } from '../what-is-being-done'
import type { WhatTheModelGot, WhatThisAgentWasGiven } from '../what-this-agent-was-given'
import type { HeldMessage, HeldMessageFate } from '../held-messages'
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
  KeptRuleNamed,
  KeptRuleRemoved,
  KeptRules,
  ProviderCapabilityMap,
  ProviderBridge,
  ProviderConfigInfo,
  ProviderProfileInput,
  ProviderSignInResult,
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
  MessagePathPress,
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
import type { CommandTail, ReprovisionOutcome, ToolAnswer } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'

/** The API the preload exposes on `window.api.runtime`. */
export interface RuntimeBridge extends ProviderBridge {
  skills(request: SkillsRequest): Promise<SkillsReply>
  /**
   * `answerARefusal: true` answers a launch refusal that has a reason as a {@link RefusedLaunch}.
   * One generic signature, not overloads, so a bad input is reported property by property. Other
   * refusals still reject.
   */
  createSession<Asked extends true | undefined = undefined>(
    input: CreateSessionInput & { readonly answerARefusal?: Asked },
  ): Promise<Asked extends true ? CreatedSession | RefusedLaunch : CreatedSession>
  send(input: SendInput): Promise<WordsKeptForItsStart | void>
  /** Asks the running turn to stop, then sends once it has ended. */
  sendInterrupting(input: SendInput): Promise<WordsKeptForItsStart | void>
  /**
   * Hold this until the running turn ends, then send it. The answer says whether it was held or,
   * with nothing running, sent.
   */
  queueMessage(input: SendInput): Promise<QueueOutcome>
  /** Take a queued message back before it is sent. */
  cancelQueuedMessage(input: CancelQueuedMessageInput): Promise<void>
  /**
   * Take a held message back and stop the turn, as one press, so its words never go. Refused, in
   * the cancel's words, before any stop.
   */
  takeBackAndStop(input: CancelQueuedMessageInput): Promise<void>
  /**
   * Answers whether the decision was taken, whether a refused card is still answerable, or that the
   * provider has not taken it within the host's bound.
   */
  respondPermission(input: RespondPermissionInput): Promise<ProviderAnswerAck>
  /** As {@link respondPermission}, for an answer. */
  respondUserInput(input: RespondUserInputInput): Promise<ProviderAnswerAck>
  resolveLink(target: string): Promise<LinkResolution>
  /** A person answers a to-do an agent asked of them: Done or Can't do it, with a note. */
  answerAction(input: AnswerActionInput): Promise<AnswerAck>
  decideMoveRequest(input: DecideMoveRequestInput): Promise<MoveRequestAck>
  interrupt(input: SessionInput): Promise<void>
  /** Answers whether the pause is on after the act. */
  pause(act: PauseAct): Promise<boolean>
  /**
   * Asks one background command to stop, leaving the turn running. `true` means the ask went out,
   * not that the work ended: that arrives as `background_work.ended`. `false`, not a rejection,
   * when the adapter has no stop or cannot send one.
   */
  stopBackgroundWork(input: StopBackgroundWorkInput): Promise<boolean>
  close(input: SessionInput): Promise<void>
  /**
   * A fresh read of the home — the snapshot taken at creation goes stale the moment a file changes.
   */
  refreshConfig(input: SessionInput): Promise<ProviderConfigInfo>
  compact(input: SessionInput): Promise<void>
  /**
   * Stop proposing, start doing, and tell the agent so, in one step. The released plan is reported
   * on the liveness channel, so every window watching learns it.
   */
  endPlanMode(input: EndPlanModeInput): Promise<void>
  /** Answers the disclosure after the change, which may show it as pending until the next turn. */
  setApprovalMode(input: SetApprovalModeInput): Promise<ApprovalModeDisclosure>
  /** Answers the settings after the change, and what the pick became beyond it. */
  setSessionSetting(input: SetSessionSettingInput): Promise<SessionSettingChanged>
  /** Every recorded session with a ref to resume from. */
  listResumable(): Promise<ResumableSessionInfo[]>
  listUnresumable(): Promise<UnresumableSessionInfo[]>
  adoptSessions(): Promise<AdoptionReport>
  exportSession(input: ExportAsked): Promise<ExportedSession>
  /**
   * `path` is a file the person chose, typed or picked with {@link RendererApi.chooseBundle}.
   * A refusal comes back as a value.
   */
  importBundleFile(input: { path: string }): Promise<ImportedBundle>
  /** Answers the reopened session, with the transcript it had before. */
  resume(input: ResumeInput): Promise<ResumedSession>
  /**
   * Shows one conversation in this window and starts nothing. {@link
   * CreatedSession.cannotTakeAMessage} says when a message from here cannot continue it. It arrives
   * attached, taken, or from its ledger.
   */
  look(input: LookInput): Promise<ResumedSession>
  /**
   * This window no longer has the conversation open: rows written while nothing runs it stop
   * coming here until it looks again.
   */
  stopLooking(input: SessionInput): Promise<void>
  /**
   * A person's first message and the start it causes, in one act: either the words go and it runs
   * here, or nothing it started is left running (unless something else reached it first: {@link
   * FirstMessageNotSent.running}). Events of the start arrive before this resolves. Host refusals
   * are answered; schema refusals still reject.
   */
  startAndSend(input: StartAndSendInput): Promise<FirstMessageAnswer>
  /**
   * Stops this window's pending launch and awaits its close; `false` when no such launch is
   * pending, often a race with its end.
   */
  cancelLaunch(input: LaunchInput): Promise<boolean>
  /**
   * Every session the host still runs for this window, to correct the renderer's own list. Called
   * when a window's store is built. In a reopen's shape rather than ids, so no session can go away
   * between being named and handed over.
   */
  attachOpen(): Promise<ResumedSession[]>
  /**
   * Take over a running conversation nobody owns; it arrives as a re-attach does. Rejects with
   * which refusal it is rather than answering null. `handover: 'attached'`: the conversation kept
   * running, so a reopen's corrections do not apply to this life; `liveFrom` marks where it began.
   */
  claim(input: SessionInput): Promise<ResumedSession>
  /**
   * Hand a conversation back to nobody, the inverse of {@link RuntimeBridge.claim}. Rejects with
   * which refusal it is, as claim does. Answers the room's state for the conversation, read after
   * the release, so the pane shows what was recorded rather than inferring it from no throw.
   */
  release(input: SessionInput): Promise<ReleasedSession>
  /**
   * Open routed requests waiting on a person. Read-only; the queue answers through the request's
   * response verb and can answer an unowned conversation without claiming it. Every open request
   * that never travelled, oldest routing first.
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
  /** 1516 · The same listing as changed rows; the window puts its own rows back. A desktop page only. */
  listConversationsPosted?(restart?: true): Promise<ListingPosting>
  listRecentConversations(): Promise<readonly RecentConversation[]>
  /** One window's reading, echoed with the standing limit for any window. */
  digest(from: number, to: number): Promise<DigestReading>
  recentActivity(input: { from: number; to: number }): Promise<RecentActivityReading>
  workGivenBy(input: { sessionId: string }): Promise<LedgerWalk<WorkGivenOut>>
  whoCalledWhom(input: { sessionId: string }): Promise<WhoCalledWhom>
  whatBecameOfHeldMessages(input: {
    messages: readonly HeldMessage[]
  }): Promise<readonly HeldMessageFate[]>
  readWorkspace(): Promise<WorkspaceReading>
  readScheduledWork(): Promise<readonly ScheduledWorkRow[]>
  cancelScheduledWork(input: ScheduledWorkCancellation): Promise<boolean>
  dismissScheduledReminder(input: ScheduledOccurrence): Promise<boolean>
  claimScheduledReminderToast(input: ScheduledOccurrence): Promise<boolean>
  /** What each running conversation was last told it is doing. */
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
  /** One page of the pieces given straight under a piece, with the counts of the whole level. */
  workUnder(asked: WorkUnderAsked): Promise<WorkUnder>
  /**
   * Memory of each running conversation's provider process, by pid, measured when asked;
   * a conversation with no figure is left out.
   */
  processMemory(): Promise<ProcessMemory>
  /**
   * One page of the library: our sessions and the user's own provider homes, merged and searchable.
   */
  listLibrary(input: LibraryQuery): Promise<LibraryPage>
  listStarredConversations(): Promise<readonly LibraryEntry[]>
  setStarredConversation(input: SetStarredConversation): Promise<void>
  /**
   * Fills in a recorded conversation's prior messages from the home this app provisioned. Takes our
   * id, unlike {@link importUserHomeSession}, which takes the provider's. The answer says what that
   * did, every ending named.
   */
  importRecordedSession(input: { sessionId: string }): Promise<ImportedRecording>
  /**
   * Import one conversation out of a provider home. The answer says what that did, every ending
   * named.
   */
  importUserHomeSession(input: {
    provider: Provider
    providerSessionId: string
  }): Promise<ImportedFromHome>
  /**
   * Re-reads the provider's file and replaces our transcript of it; what a `stale` row offers. The
   * answer says what that did, every ending named.
   */
  rebuildLedger(input: { sessionId: string }): Promise<RebuiltLedger>
  /**
   * No `path` parameter: the path is looked up in this app's ledger, so the channel cannot read an
   * arbitrary file. Refusals are values with four distinct reasons; `gone` is ordinary, since a
   * temporary output can disappear.
   */
  readWorkflowOutput(input: SessionInput & { taskId: string }): Promise<WorkflowOutputResult>
  /**
   * Named by its index in the provider's list of loaded files, not by path. Read from disk now,
   * which may differ from what the provider loaded at launch; the panel must say so.
   */
  readInstructionSource(input: SessionInput & { index: number }): Promise<InstructionSourceResult>
  /**
   * No `sessionId`: the id names a row in this app's own table, so a recording can open a resource
   * as a live conversation can. Answers its current text, or why it could not be read.
   */
  readResource(input: { resourceId: string }): Promise<ResourceReading>
  /** A kept picture or PDF by id: its bytes and the type to draw them as, or why not. */
  drawResource(input: { resourceId: string }): Promise<ResourceDrawing>
  /** Shows a kept file in its folder by id, or says why not; nothing is opened. */
  revealResource(input: { resourceId: string }): Promise<ResourceReveal>
  /**
   * The documents in the person's Files that are there now. The three reads above take their ids as
   * well.
   */
  documents(): Promise<readonly PersonDocument[]>
  /** Opens a page in the person's Files, by its id, in the browser, or says why not. */
  openDocument(input: { id: string }): Promise<DocumentOpened>
  /**
   * How a document that is open stands now, or why that can't be said: asked again and again, so
   * nothing of it is read.
   */
  documentNow(input: { id: string }): Promise<DocumentNow>
  /** What each path-like text in one message names now. */
  resolveMessagePaths(input: MessagePathAsk): Promise<MessagePath[]>
  /** Opens a document on the allowlist in its default app, else shows the path in the file manager. */
  openMessagePath(input: MessagePathPress): Promise<OpenMessagePathResult>
  /** Shows the path in the file manager; never opens it. */
  revealMessagePath(input: MessagePathTarget): Promise<RevealResult>
  /** The files kept in one scope, or the word for a scope that names nothing. */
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
  /**
   * Polled while a card shows a running command. `null` means no tail is held for that call; an
   * empty `text` means one is held with nothing printed.
   */
  readCommandOutput(input: SessionInput & { toolCallId: string }): Promise<CommandTail | null>
  /**
   * Not polled: a tool's answer does not change once it lands. `null` means nothing is held for
   * that call; empty `parts` means the answer carried no words.
   */
  readToolAnswer(input: SessionInput & { toolCallId: string }): Promise<ToolAnswer | null>
  /**
   * What one sub-agent did (its transcript, journal or script), or why not. No `path` parameter:
   * the folder comes from the session's provider home, and the agent id must be one this app's
   * ledger recorded.
   */
  readChildWork(input: SessionInput & ChildWorkInput): Promise<ChildWorkResult>
  /**
   * What the provider says about one child now: is it working, will it listen. Kept apart from the
   * read and the send so each verb means one thing. Polled while a child viewer is open; the agent
   * id must be one the ledger recorded.
   */
  readChildState(input: SessionInput & { agentId: string }): Promise<ChildStateResult>
  /**
   * Offer a message to a child. `ok: false` is ordinary: a working child refuses. Main re-reads the
   * child's state and answers that refusal, not only the button.
   */
  sendToChild(input: SessionInput & { agentId: string; text: string }): Promise<ChildSendResult>
  /**
   * The page before `before`, for a live session or a recording alike; a position rather than a
   * page index stays correct while a live session appends. The same shape as the page the caller
   * holds, so paging is one loop, not two.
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
   * What each provider can do, as the adapters declare it. Takes no session: the launcher asks
   * before one exists. Ask this rather than branching on the provider.
   */
  capabilities(): Promise<ProviderCapabilityMap>
  /**
   * The one model list a person picks from: the provider's rows and hand-added ones, the last
   * pick, and what a new conversation starts on.
   */
  modelList(input: ProviderModelReadInput): Promise<ModelList>
  /**
   * Every rule an *Always allow* kept beyond its conversation, file by file: on this computer, or on
   * the server of the connection named.
   */
  keptRules(connectionId?: string): Promise<KeptRules>
  /** Remove one rule the kept-rules list holds from its file. */
  removeKeptRule(input: KeptRuleNamed): Promise<KeptRuleRemoved>
  /**
   * Profile ids from the provider-home folders, the default always listed first, even before any
   * provider home exists. A launch can create a folder, so RuntimeScreen re-reads after one.
   */
  profiles(): Promise<string[]>
  /**
   * Rejects when the slug is taken; slugs compare case-folded, so `Worker` and `worker` are one
   * identity. Answers the identity read back from its row, in the shape `agentIdentities` lists.
   */
  createAgent(input: NewAgent): Promise<AgentIdentity>
  /**
   * The agent roster, service identities and external server associations. Every identity a grant
   * could name, plus the folders that are not one, plus the switch.
   */
  agentIdentities(): Promise<AgentIdentities>
  /**
   * A person's verb; rejects with a sentence when the server cannot be registered. Answers the
   * registry row read back.
   */
  registerExternalMcpServer(input: {
    name: string
    url: string
    reach: ExternalMcpServerReach
  }): Promise<ExternalMcpServerRow>
  /** `false` when no such server was registered: it was already gone, which is not an error. */
  removeExternalMcpServer(input: { serverId: string }): Promise<boolean>
  /**
   * `null` hands it back to the app's fallback; null answer when the identity has no row. A running
   * conversation keeps its provider. The answer says when a model choice was cleared ({@link
   * AgentProviderSet}).
   */
  setAgentProvider(input: {
    profileId: string
    provider: Provider | null
  }): Promise<AgentProviderSet | null>
  /**
   * `null` clears the name; null answer when the identity has no row. A rename is announced on the
   * `agents` change subject. The store saves a blank name as null.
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
   * Take back the piece a service is on, as a person. Answers that piece, or the rail that refused
   * it ({@link WorkTakenBackByAPerson}).
   */
  takeBackWork(input: { piece: string }): Promise<WorkTakenBackByAPerson>
  /**
   * Close stopped work, as a person. Answers that piece, or the rail that refused it ({@link
   * WorkClosedByAPerson}).
   */
  closeWork(input: { piece: string }): Promise<WorkClosedByAPerson>
  /**
   * Null when nothing was written, such as when a newer version was saved since `baseline`. Null
   * too when the identity has no row; otherwise the instructions as now stored, read back.
   */
  instructAgent(input: {
    profileId: string
    baseline?: RulesBaseline
    text: string
    broughtBack?: number
  }): Promise<AgentInstructionsReading | null>
  /**
   * Every version this identity has been given, and every ask waiting against it. An identity with
   * no row and one with no rules both answer an empty history.
   */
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
  saveOwnNotes(input: { profileId: string } & OwnNoteSave): Promise<OwnNotesReading | null>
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
   * This identity's memory under every provider, read now, with a person's amendments. Needs no
   * conversation. Paged with `after` or `limit`. Each store carries a `state`, so a store never
   * created and one with nothing written read differently.
   */
  agentMemory(input: {
    profileId: string
    after?: string
    limit?: number
  }): Promise<AgentMemoryReading>
  /**
   * The agent-input popup's read: the launch record when kept, otherwise a marked composition made
   * now; files and memory are read now.
   */
  whatThisAgentWasGiven(sessionId: string): Promise<WhatThisAgentWasGiven>
  /**
   * One message as the model got it: BroBot's parts in reading order and the provider's record of
   * the turn. `ordinal` is the message's place in the conversation's record.
   */
  whatTheModelGot(sessionId: string, ordinal: number): Promise<WhatTheModelGot>
  /**
   * Removes or corrects one memory entry and answers with the store as it now stands; null when the
   * identity has no row. A refused amendment still answers with the store, not a throw.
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
   * (`AGENT_REMOVAL_MEANS`). The answer is a payload, not a boolean: a held identity's refusal
   * names what holds it.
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
  /**
   * The approval mode new conversations begin in; a running conversation keeps its own. Answers it
   * read back from the store, which reads any value but `auto` as `ask`.
   */
  setDefaultApprovalMode(input: {
    mode: 'ask' | 'auto'
  }): Promise<{ defaultApprovalMode: 'ask' | 'auto' }>
  /**
   * Re-establishes this profile's use of its connection's sign-in; the provider's auth operation
   * supplies the result.
   */
  reprovisionProviderAuth(
    input: ProviderProfileInput & { connectionId?: string },
  ): Promise<ReprovisionOutcome>
  /**
   * Sign this profile into its own account. **Resolves when the browser flow settles**, which may
   * be minutes — render a Cancel beside it and call {@link RuntimeBridge.cancelProviderSignIn}. The
   * answer says how the sign-in ended, INCLUDING what the credential looks like afterwards.
   */
  signInProvider(
    input: ProviderProfileInput & { connectionId?: string },
  ): Promise<ProviderSignInResult>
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

/** What main answers to a command: what the window's method of that name resolves to. */
export type RuntimeCommandResult<K extends RuntimeCommandKind> = Awaited<
  ReturnType<RuntimeBridge[K]>
>
