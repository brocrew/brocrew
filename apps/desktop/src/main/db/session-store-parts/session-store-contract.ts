import type { PersonsQuestionsWalk } from '../../../shared/persons-questions-read'
import type { AppNotice } from '../../../shared/app-notice'
import type { HeldMessage, HeldMessageFate } from '../../../shared/held-messages'
import { type LedgerWindowQuery, type LedgerWindow } from '../../database/sqlite/ledger/history'
import {
  type ResumableSession,
  type LiveSessionRow,
  type UnresumableSession,
  type Catalogue,
  type RecordedSession,
  type RecordedPageInput,
} from '../session-catalogue-read'
import type { DigestRow, PersistedEvent } from '../ledger-row-types'
import type { WorkLedgerRead, WorkRow } from '../work-ledger-read'
import type { AncestryContext } from '../../database/sqlite/ledger/ancestry-read'
import { type RowsUnread } from '../../../shared/rows-unread'
import type {
  HolderReconciliationReceipt,
  ReconciliationReceipt,
  WorkRecoveryEvent,
} from '../../../shared/reconciliation-contracts'
import type {
  LedgerWalk,
  ProviderRequestEvent,
  RaisedQuestion,
  RequestOnlyAPersonCanSettle,
  RoutedRequest,
} from '../../../shared/question-contracts'
import type { TranscriptEvent } from '../../../shared/conversation-events'
import type { RuntimeEventMessage } from '../../../shared/runtime-ipc'
import type { MoveReceipt } from '../../../shared/move-contracts'
import type { ModelAndEffort } from '../../../shared/model-choice-contracts'
import type { SessionModelsStore } from '../../database/sqlite/agents/store-operations'
import type { AgentKnowledgeShared, OwnInstructionsCommit } from '../agent-knowledge-history'
import type { ThreadLeadRow } from '../../database/sqlite/ledger/thread-lead-reader'
import type {
  HumanAnswers,
  HumanFinalContext,
  UserTurnEvent,
} from '../../../shared/human-answer-contracts'
import type {
  PieceRow,
  StatusLine,
  WorkGivenEvent,
  WorkGivenOut,
} from '../../../shared/task-contracts'
import {
  type ConversationTitle,
  type ConversationTitleHistory,
  type ConversationTitleHistoryCursor,
  type ConversationTitledEvent,
} from '../../../shared/conversation-title'
import type { ScheduleLevel } from '../../../shared/agent-state-contracts'
import { type OwnNotesStore } from '../../database/sqlite/agents/own-notes-store'
import { type Committed } from '../../database/committed-changes'
import type {
  PastWorkSearchResult,
  PastWorkAfter,
  PastWorkSource,
  PastWorkTranscriptScope,
} from '../../../shared/past-work-search'
import type { WorkerBorn, ServiceBorn } from '../../database/sqlite/workspace/profile-execution'
import { type parseSessionRef, type NotStartedBecause } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import {
  type ExternalMcpServerReach,
  type ExternalMcpServerRow,
} from '../../../shared/external-mcp'
import { type WorkEdge } from '../../../shared/who-called-whom'
import type { ProviderLimitAccountLife, ProviderLimitSeen } from '../../../shared/provider-limit'
import type { IdentityHistory, StartedOn } from '../../../shared/agent-roster'
import type { ChildDescent } from '../../adopt/discover-sessions'
import type {
  AgentIdentity,
  AgentIdentityName,
  IdentityCreator,
  NewAgent,
  LedgerStatus,
} from '../../../shared/runtime-ipc'
import { type ProviderSessionOf, type RemovalStage, type TreeDeleted } from '../conversation-tree'
import { type ForestStore } from '../forest-store'
import type { CheckpointRow } from '../window-fold-checkpoint'
import { type LedgerWriteStamp } from '../ledger-write-stamp'
import { type OpenTurn, type LeftRunning, type TurnAsItEnded } from '../turn-evidence-read'
import { type WorkThatNamesIt } from '../../../shared/piece-called'
import {
  type AskToStop,
  type LastEndedTurn,
  type StopsRead,
} from '../../../shared/how-work-stopped'
import {
  type Exchange,
  type ReceivedInATurn,
  type TaskRecordExchange,
  type TranscriptRead,
  type TranscriptPage,
} from '../../../shared/last-exchange'
import { type ActedBy } from '../../../shared/who-did-it'
import {
  type InstructionAskWaiting,
  type InstructionEnding,
  type OwnInstructionsVersion,
  type OwnInstructionsWrite,
} from '../../../shared/own-instructions'
import {
  type MadeMcpServerRequest,
  type McpServerRequestWaiting,
} from '../../../shared/mcp-server-requests'
import type {
  SpawnedConversation,
  ConversationBinding,
  ResourceRow,
  ResourcePosition,
  KeptFileRow,
  KeptFilesAsked,
  KeptFilesPaged,
  KeptFilesFrom,
  GivenPiece,
  NewSessionRecord,
  WaitingMessage,
  AdoptedSessionRecord,
  SessionSnapshot,
  PieceHeld,
  WindowOpenWork,
  ScheduleEvidenceRead,
  QueuedPromptProgress,
  ProviderFailureNoticeProgress,
  ProviderFailureEpisode,
  ProviderFailureAt,
  ProviderFailureEvidence,
  RecordedTurn,
  TurnEndReason,
} from './session-store-rows'

import type { PersonDocumentStore } from '../../database/sqlite/workspace/person-documents'
import type { ScheduledWorkStore } from '../../database/sqlite/workspace/scheduled-work'

/** Which messages found waiting at a launch go at their conversation's next start. */
export interface StillGoes {
  goesAfterACrash(sessionId: string, messageId: string): boolean
  /** Told of every conversation the launch reads in which a message may still wait. */
  aMessageWaitsIn(sessionId: string): void
}

export interface SessionStore
  extends OwnNotesStore, WorkLedgerRead, ForestStore, AgentKnowledgeShared, SessionModelsStore {
  scheduledWork(): ScheduledWorkStore
  personDocuments(): PersonDocumentStore
  starredLibraryIds(): ReadonlySet<string>
  setStarredLibraryId(libraryId: string, starred: boolean, previousId?: string): boolean
  instructionAsksWaitingIn(
    conversation: string,
    unread: RowsUnread,
  ): readonly InstructionAskWaiting[] | null
  /** True when none of this store's tracked iterating statements is still mid-read. */
  canReadFreshSnapshot?(): boolean
  create(record: NewSessionRecord): void
  /** The recorded connection, or null; no default is chosen here. */
  connectionOf(sessionId: string): string | null
  /** The server its recorded connection is on was removed, and not added again. */
  itsServerWasRemoved(sessionId: string): boolean
  /**
   * Those with a `launched` row since `onTheKey.since` followed by a completed turn get
   * `onTheKey.connectionId`, the rest `connectionId`. Throws unless each connection belongs to this
   * provider.
   */
  linkUnrecordedConversations(
    provider: Provider,
    connectionId: string,
    onTheKey?: { readonly connectionId: string; readonly since: number },
  ): void
  firstLaunchOf(
    record: Pick<
      NewSessionRecord,
      'id' | 'model' | 'reasoningEffort' | 'planMode' | 'launchedAs' | 'connectionId'
    >,
  ): boolean
  aLaunchWentUnnamed(sessionId: string): boolean
  /**
   * Clears the id a launch asked for, while its provider has named nothing and no turn went in, so
   * the conversation's next start is a first start.
   */
  forgetALaunchThatWroteNothing(sessionId: string, launchedAs: string): void
  /**
   * Clears the thread ref and launched_as of a conversation with no turn row or history-bearing
   * row, unless adopted or restored.
   */
  forgetAThreadNoTurnWentInto(sessionId: string): boolean
  adopt(record: AdoptedSessionRecord): void
  identityOf(sessionId: string): {
    profileSlug: string
  } | null
  /** One identity, or null when no agent has that name. */
  agentIdentityOf(profileSlug: string): AgentIdentity | null
  agentIdentities(): readonly AgentIdentity[]
  agentIdentityPage(
    after: string,
    limit: number,
  ): {
    readonly identities: readonly Pick<AgentIdentity, 'id' | 'slug' | 'displayName' | 'createdAt'>[]
    readonly count: number
  }
  agentIdentityNameById(id: string): AgentIdentityName | null
  reconciliationNames(
    conversations: readonly string[],
  ): readonly (AgentIdentityName & { conversation: string })[]
  createAgentIdentity(
    said: NewAgent,
    broughtIntoBeingBy: IdentityCreator | null,
  ): AgentIdentity | null
  providerOf(profileSlug: string): Provider | null
  startedOnOf(profileSlug: string): StartedOn
  saveProviderIfNoneIsSaved(profileSlug: string, provider: Provider): boolean
  currentOwnInstructionsOf?(profileSlug: string): OwnInstructionsVersion | null
  writeOwnInstructions(said: OwnInstructionsWrite, at: number): OwnInstructionsVersion | null
  writeDirectAgentRules(
    said: OwnInstructionsWrite,
    at: number,
    /**
     * Runs inside the rules' transaction; its returned function runs after it, before this call
     * returns.
     */
    inTheSameWrite: (commit: OwnInstructionsCommit) => () => void,
  ): Promise<OwnInstructionsCommit | null>
  undoOwnInstructions(
    profileSlug: string,
    expectedVersion: number,
    by: ActedBy,
    at: number,
  ): OwnInstructionsVersion | null
  hasPendingMethodChange(profileSlug: string): boolean
  markInstructionsSeen(profileSlug: string, version: number, by: ActedBy): boolean
  instructionAsksWaiting(unread?: RowsUnread): readonly InstructionAskWaiting[]
  instructionAskersAmong(owners: readonly string[], unread: RowsUnread): readonly string[]
  settleInstructionAsk(askId: string, ending: InstructionEnding, by: ActedBy, at: number): boolean
  /** Every MCP server request no ending names yet, oldest first, across every conversation. */
  mcpServerRequestsWaiting(unread?: RowsUnread): readonly McpServerRequestWaiting[]
  /** The request's name and ending (null while waiting); null when no readable row made it. */
  mcpServerRequestMade(requestId: string): MadeMcpServerRequest | null
  externalMcpServers(): readonly ExternalMcpServerRow[]
  registerExternalMcpServer(said: {
    name: string
    url: string
    reach: ExternalMcpServerReach
  }): ExternalMcpServerRow | null
  removeExternalMcpServer(serverId: string): boolean
  setAgentProvider(profileSlug: string, provider: Provider | null): boolean
  setAgentDisplayName(profileSlug: string, displayName: string | null): boolean
  renameAgentDisplayName(
    profileSlug: string,
    displayName: string | null,
  ): Promise<AgentIdentity | null>
  handAddedModels(provider: Provider): readonly string[]
  addHandAddedModel(provider: Provider, model: string, at: number): readonly string[]
  deleteHandAddedModel(provider: Provider, model: string, at: number): readonly string[]
  /** The pick remembered on one connection of the provider. */
  lastPicked(provider: Provider, connectionId: string): ModelAndEffort | null
  aPersonPicked(connectionId: string, pair: ModelAndEffort, at: number): void
  /** The keys that hold a saved pick, newest first. */
  pickedKeys(): readonly string[]
  conversationsPerIdentity(): readonly IdentityHistory[]
  removeAgentIdentity(profileSlug: string): boolean
  defaultApprovalModeChosen(): boolean
  defaultApprovalMode(): 'ask' | 'auto'
  setDefaultApprovalMode(mode: 'ask' | 'auto'): void
  parentOf(sessionId: string): string | null
  refreshAdopted(
    sessionId: string,
    updatedAt: number,
    child?: ChildDescent,
  ): { timestampChanged: boolean; descentChanged: boolean }
  learnDescent(sessionId: string, child?: ChildDescent): boolean
  setApprovalMode(sessionId: string, mode: 'ask' | 'auto'): void
  endPlanMode(sessionId: string, at: number): void
  startPlanMode(sessionId: string, at: number): void
  findByProviderRef(provider: Provider, sessionId: string): string | null
  nameItsLaunch(sessionId: string, ref: ReturnType<typeof parseSessionRef>): boolean
  append(sessionId: string, ordinal: number, event: TranscriptEvent, at: number, id?: string): void
  /** The greatest id among the rows whose ids begin so. */
  newestRowNamed?(prefix: string): string | undefined
  holdsRow?(id: string): boolean
  /**
   * Throws, writing nothing, unless the trimmed title is one line of 1 to 200 characters and the
   * author is valid.
   */
  titleConversation(
    conversation: string,
    ordinal: number,
    titled: ConversationTitledEvent,
    at: number,
  ): void
  /** The newest title set on a conversation in its current history, or `null` when none was. */
  conversationTitle(conversation: string, unread?: RowsUnread): ConversationTitle | null
  conversationTitleHistory(
    conversation: string,
    before?: ConversationTitleHistoryCursor,
  ): ConversationTitleHistory
  appendMany(
    sessionId: string,
    entries: { ordinal: number; event: TranscriptEvent; at: number }[],
  ): void
  inTransaction(): boolean
  atomically<T>(work: () => T): T
  onCommitted(listener: (change: Committed) => void): () => void
  /** Asks whether another connection has committed since the last look; one resync if so. */
  checkCommitted(): void
  /**
   * Sessions with a readable ref, excluding those found in the user home or restored from a
   * bundle.
   */
  resumable(): ResumableSession[]
  /** The recorded sessions that cannot be reopened, each with the reason it cannot. */
  unresumable(): UnresumableSession[]
  /** `resumable()` and `unresumable()` from one read, each list in the same order as its own read. */
  catalogue(): Catalogue
  recorded(): RecordedSession[]
  recordedPage(input: RecordedPageInput): RecordedSession[]
  recordedOne(sessionId: string): RecordedSession | null
  searchPastWork(
    caller: string,
    words: string,
    profile?: string,
    cursor?: string,
    transcript?: PastWorkTranscriptScope,
  ): PastWorkSearchResult
  closePastWorkSearch(): void
  /** Whether an agent identity has this slug, case-folded. */
  knowsProfile(name: string): boolean
  pastWorkSearchSource(
    caller: string,
    profile?: string,
    after?: PastWorkAfter,
    recent?: PastWorkSource['recent'],
  ): PastWorkSource | null
  replacements(): readonly { readonly replaced: string; readonly by: string }[]
  newestScheduleLevels(owners?: ReadonlySet<string>): readonly {
    readonly conversation: string
    readonly level: ScheduleLevel
    readonly compactedAt: number | null
    readonly notStartedSaid?: Readonly<Record<string, NotStartedBecause>>
  }[]
  newestScheduleLevel(
    sessionId: string,
  ): ReturnType<SessionStore['newestScheduleLevels']>[number] | null
  scheduleEvidenceRows(sessionId: string): ScheduleEvidenceRead
  /** Whether the conversation's ledger holds a scheduling row of any kind, however long ago. */
  holdsSchedulingRows(sessionId: string): boolean
  lastStatusAt(sessionId: string): number | null
  find(sessionId: string): ResumableSession | null
  findLive(sessionId: string): LiveSessionRow | null
  workflowOutputPath(sessionId: string, taskId: string, unread?: RowsUnread): string | null
  workflowAgentTask(sessionId: string, agentId: string, unread?: RowsUnread): string | null
  workflowAgentIds(sessionId: string, taskId: string, unread?: RowsUnread): string[]
  reportedSubAgent(sessionId: string, agentId: string, unread?: RowsUnread): boolean
  events(sessionId: string): PersistedEvent[]
  eventsFrom(sessionId: string, fromOrdinal: number, limit: number): PersistedEvent[]
  newestOfType?(
    sessionId: string,
    type: TranscriptEvent['type'],
    before?: number,
    from?: number,
  ): PersistedEvent | null
  threadLeadRows?(
    sessionId: string,
    leadsOpenWith: string,
    before?: number,
    historicalLeadsOpenWith?: string,
    /** Inclusive ordinal floor for pages; omitted: the whole history before the upper bound. */
    fromOrdinal?: number,
  ): readonly ThreadLeadRow[]
  ancestryContext(
    sessionId: string,
    page: readonly PersistedEvent[],
    through: number,
    budget: number,
  ): AncestryContext
  turnWindow(sessionId: string, options: LedgerWindowQuery): LedgerWindow
  latestHumanAnswers(sessionId: string): HumanAnswers
  humanFinalsInWindow(
    sessionId: string,
    from: number,
    through: number,
  ): ReadonlyMap<number, HumanFinalContext>
  ledgerStatus(sessionId: string): LedgerStatus
  beginGeneration(sessionId: string): number
  clearOrphanBuilds(running: ReadonlySet<string>, owners?: ReadonlySet<string>): number
  settleOrphanRuns(at: number, running: ReadonlySet<string>, owners?: ReadonlySet<string>): number
  /**
   * Writes the ending a close writes into a conversation whose turn the app found open at a start
   * and closed `unknown`, when nothing in the conversation ends it yet; the row it wrote, if any.
   */
  markTheCutTurn(sessionId: string, turnId: string, at: number): RuntimeEventMessage | null
  whatACrashLeftRunning(running: ReadonlySet<string>): readonly LeftRunning[]
  recordedTurnOpening(sessionId: string, turnId: string): UserTurnEvent | null
  recordedTurnMessage(
    sessionId: string,
    turnId: string,
  ): (PersistedEvent & { event: UserTurnEvent }) | null
  ensurePersonalRoot(sessionId: string, at: number): WorkRow
  theOpenTurn(sessionId: string): OpenTurn | null
  theNewestTurn(sessionId: string): string | null
  aLifeOpenedTheTurn(
    sessionId: string,
    turnId: string,
    life: { readonly generation: number; readonly launched: number },
  ): boolean
  howATurnEnded(sessionId: string, turnId: string): TurnAsItEnded | null
  whatBecameOfAMessage(
    sessionId: string,
    messageId: string,
    keepRestartedBrief?: boolean,
  ): 'sent' | 'ended' | 'waiting' | 'absent'
  /** The same rows as a sender's row reads them, in the order asked. */
  whatBecameOfHeldMessages(messages: readonly HeldMessage[]): readonly HeldMessageFate[]
  startupRepairOwners(
    phase?: 'builds' | 'runs' | 'requests' | 'work' | 'unfinished',
  ): readonly string[]
  /**
   * Records what a launch found waiting as not sent, except what still goes at a start: `stillGoes`
   * is not asked about a message that was already being handed over.
   */
  settleStrandedMessagesInSteps(
    at: number,
    running: ReadonlySet<string>,
    unread?: RowsUnread,
    owners?: ReadonlySet<string>,
    stillGoes?: StillGoes,
  ): Generator<() => void, number>
  settleStrandedMessages(
    at: number,
    running: ReadonlySet<string>,
    unread?: RowsUnread,
    owners?: ReadonlySet<string>,
    stillGoes?: StillGoes,
  ): number
  /** Each conversation whose newest held message came after `since` and after a quit closed it. */
  whereAMessageCameAfter(since: number): readonly string[]
  messagesWaitingIn(
    sessionId: string,
    unread?: RowsUnread,
    maximumRows?: number,
  ): readonly WaitingMessage[]
  settleStrandedRequests(
    at: number,
    running: ReadonlySet<string>,
    unread?: RowsUnread,
    owners?: ReadonlySet<string>,
  ): number
  stalledWorkNobodyWasToldAbout(
    unread?: RowsUnread,
    noOpenPieces?: (owner: string) => boolean,
    work?: WindowOpenWork,
  ): LedgerWalk<PieceRow>
  stalledWorkItsGiverWasToldAbout(
    unread?: RowsUnread,
    noOpenPieces?: (owner: string) => boolean,
    work?: WindowOpenWork,
  ): LedgerWalk<PieceRow>
  providerLimitsSeen(
    now: number,
    signInChangedAt?: ReadonlyMap<Provider, number>,
    accountLives?: readonly ProviderLimitAccountLife[],
  ): LedgerWalk<ProviderLimitSeen>
  readAheadProviderWalls(now: number, budgetMs: number): boolean
  settleRestartedWork(
    at: number,
    running: ReadonlySet<string>,
    unread?: RowsUnread,
    wokenForAJob?: ReadonlySet<string>,
    diedInTheBackground?: Set<string>,
    continuing?: ReadonlySet<string>,
    owners?: ReadonlySet<string>,
  ): number
  /** With `requests`, it walks only the conversations that routed one of them. */
  questionsAPersonMustAnswer(
    unread?: RowsUnread,
    requests?: readonly string[],
  ): PersonsQuestionsWalk<RoutedRequest>
  decisionsAwaitingAPerson(unread?: RowsUnread): LedgerWalk<RequestOnlyAPersonCanSettle>

  numberUnder(parent: string): number
  recordGive(given: GivenPiece, ordinal: number, event: WorkGivenEvent, at: number): void
  /**
   * Roots included; with the flag, also conversations holding a provider-turn-failed reconciliation
   * row.
   */
  reconciliationOwners(includeProviderFailureNotices?: boolean): readonly string[]
  /**
   * `openPieces` supplies a holder's open pieces when the caller already folded them; without it
   * each holder is folded here, noting what it skips in `unread`.
   */
  reconciliationWork(
    holders?: ReadonlySet<string>,
    unread?: RowsUnread,
    openPieces?: (owner: string) => readonly PieceRow[],
  ): readonly WorkRow[]
  reconciliationReceiptsForOwner(owner: string): readonly HolderReconciliationReceipt[]
  reconciliationRecovery(owner: string): WorkRecoveryEvent | null
  reconciliationDrivenByTurn(owner: string, turn: string): readonly string[]
  /** Where recovery reads `turn` to: its ending row, `undefined` while open, `null` if not current. */
  reconciliationCut(owner: string, turn: string): number | null | undefined
  reconciliationPieces(
    owner: string,
    unread?: RowsUnread,
  ): {
    readonly pieces: readonly PieceRow[]
    readonly newestTurn: string | null
    readonly driven: readonly string[] | null
  }
  reconciliationReceipts(owner: string, piece: string): readonly ReconciliationReceipt[]
  queuedPromptProgress(
    target: string,
    messageId: string,
    appNotice: AppNotice,
  ): QueuedPromptProgress
  providerFailureNoticeProgress(target: string, messageId: string): ProviderFailureNoticeProgress
  reconciliationDelivery(
    target: string,
    messageId: string,
  ): 'pending' | 'running' | 'turn-ended' | 'not-delivered'
  /** Reads each owner's retitles once; null when a piece cannot be read. */
  activityWorkNames(
    pieces: readonly string[],
  ): ReadonlyMap<string, { readonly label: string; readonly title: string | null } | null>
  workByLabel(label: string): WorkRow | null
  /**
   * First by insertion order (rowid, not clock time), root or not; its label is the conversation's
   * address.
   */
  firstTaskOf(conversation: string): { readonly piece: string; readonly label: string } | null
  defaultConversationTitle(conversation: string, includeOpening?: boolean): string | null
  rootOf(conversation: string): WorkRow | null
  /**
   * The conversations a person started, whichever agent runs them: each owns a root, no other
   * conversation started it, and it is no service.
   */
  startedByAPerson(): ReadonlySet<string>
  /**
   * Writes the kept folds unless another connection committed since `seenAt` (data_version when the
   * caller looked); returns whether it wrote.
   */
  keepWindowFoldCheckpoint(madeBy: string, rows: readonly CheckpointRow[], seenAt: bigint): boolean
  serviceBorn(conversation: string): boolean
  servicesBorn(): readonly ServiceBorn[]
  /**
   * worker_registered at generation 0, ordinal 0; throws on a row over 4096 characters, unreadable,
   * or not matching its identity.
   */
  workersBorn(): readonly WorkerBorn[]
  /** Throws when the replacement chain cannot be read in full. */
  workerGiverContains(giver: string, conversation: string): boolean
  /** The last conversation in its replacement chain; throws as workerGiverContains does. */
  workerInItsPlace(conversation: string): string
  workerLineage(conversation: string): readonly string[]
  rootLines(root: string): { readonly title: string | null; readonly statusLine: StatusLine | null }
  workThatNames(conversation: string, unread?: RowsUnread): WorkThatNamesIt | null
  workThatNamesAndItsWait(
    conversation: string,
    unread?: RowsUnread,
    folded?: readonly PieceRow[],
    includeNamingStatus?: boolean,
  ): {
    readonly named: WorkThatNamesIt | null
    readonly waitingOnPurpose: PieceRow | null
    readonly namingTaskStatus?: string
  }
  workThatNamesUnder(
    conversation: string,
    piece: string,
    unread?: RowsUnread,
  ): WorkThatNamesIt | null
  /** The rows given under one piece, by number — rows, not folded. */
  childrenOf(piece: string, after?: number, limit?: number): readonly WorkRow[]
  countChildrenAfter(piece: string, after: number): number
  pieceOfItsChainHeldBy(piece: string, owner: string): string | null
  turnBlockPiecesOwnedBy(owner: string, unread?: RowsUnread): readonly PieceRow[]
  openPiecesOf(owner: string, unread?: RowsUnread): readonly PieceRow[]
  /** Whether a conversation of the profile ran on a server, a removed one included. */
  hasWorkedOnAServer(profileSlug: string): boolean
  conversationsOf(profileSlug: string): readonly {
    readonly conversation: string
    readonly parent: string | null
    readonly startedAt: number
    readonly lastActiveAt: number
  }[]
  /**
   * The most recently active conversations of `recipientProfile` that hold work given from the
   * giver's profile (or, for a giver with no profile, from the giver itself), newest first: at most
   * `limit`, and whether there are more. Each carries the title of its latest task.
   */
  recentConversationsGivenFrom(
    giver: string,
    recipientProfile: string,
    limit: number,
  ): {
    readonly rows: readonly { readonly conversation: string; readonly title: string | null }[]
    readonly more: boolean
  }
  newestPiecesHeldIn(
    conversations: readonly string[],
    limit: number,
    unread?: RowsUnread,
  ): {
    /** The newest it could read, newest given first. */
    readonly rows: readonly PieceHeld[]
    /** How many of the newest work rows were selected, read or not. */
    readonly newest: number
    /** How many those conversations hold in all. */
    readonly total: number
  }
  pieceItWasStartedWith(conversation: string, unread?: RowsUnread): string | null
  /** Keeps one resource row, under `input.resource` when the caller minted its id first. */
  addResource(
    input: Omit<ResourceRow, 'resource' | 'createdAt' | 'title'> & {
      readonly title: string
      readonly resource?: string
    },
    at: number,
  ): ResourceRow
  /** The resources kept for one piece, oldest first. */
  resourcesOf(
    piece: string,
    after?: ResourcePosition | null,
    limit?: number,
  ): readonly ResourceRow[]
  countResourcesAfter(piece: string, after: ResourcePosition | null): number
  filesKept(asked: KeptFilesAsked): readonly KeptFileRow[]
  /** The tree's files and the holder's added files, named in one pass over their union. */
  filesKeptTogether(asked: Extract<KeptFilesAsked, { scope: 'tree' }>): {
    readonly tree: readonly KeptFileRow[]
    readonly added: readonly KeptFileRow[]
  }
  madeBy(
    profileSlug: string,
    limit: number,
  ): { readonly rows: readonly KeptFileRow[]; readonly total: number }
  keptFilesNewestFirst(
    asked: KeptFilesPaged,
    page: KeptFilesFrom,
  ): {
    readonly rows: readonly KeptFileRow[]
    /**
     * Position of every row read, by file id, including rows left out of `rows` because their piece
     * is gone.
     */
    readonly positions: ReadonlyMap<string, number>
    readonly through: number | null
  }
  keptFilesBefore(asked: KeptFilesPaged, olderThan: number, cap: number): number
  /** Where a kept file stands in the order files were kept, or `null`: no file is kept under that id. */
  keptPosition(id: string): number | null
  resource(id: string): ResourceRow | null
  untitledResources(limit: number): readonly ResourceRow[]
  titleResource(id: string, title: string): boolean
  titledResources(
    after: number,
    limit: number,
    keptBefore: number,
  ): readonly { readonly at: number; readonly row: ResourceRow }[]
  retitleResource(id: string, was: string, title: string): boolean
  digestWindow(from: number, to: number): LedgerWalk<DigestRow>
  /** Like digestWindow, but read fresh for exactly this window, keeping nothing. */
  activityWindow(from: number, to: number): LedgerWalk<DigestRow>
  conversationsHeldByNoAgent(): number
  /**
   * The pieces this conversation gave, oldest first; with `'open'`, only those still open. A
   * reconciliation takes the open ones from the window worker's snapshot when it has them.
   */
  piecesGivenBy(sessionId: string, unread?: RowsUnread, only?: 'open'): readonly PieceRow[]
  workGivenOutBy(sessionId: string): LedgerWalk<WorkGivenOut>
  spawnedBy(sessionId: string): LedgerWalk<SpawnedConversation>
  startedHereCounts(): readonly (readonly [conversation: string, count: number])[]
  /** A conversation and every conversation below it (`conversation-tree.ts`): itself first. */
  conversationTree(root: string): string[]
  /** Every piece held outside a tree below its work, deepest first (`conversation-tree.ts`). */
  piecesHeldOutsideBelow(tree: readonly string[]): string[]
  /** Every provider session a conversation had, by the ids its provider's files are named by. */
  providerSessionsOf(conversation: string): ProviderSessionOf[]
  /** Also deletes pieces held outside below it, in one transaction (`conversation-tree.ts`). */
  deleteTheTree(tree: readonly string[]): TreeDeleted
  /** The conversations of a tree that may hold work a conversation outside it gave (`conversation-tree.ts`). */
  ownersOfWorkGivenFromOutside(tree: readonly string[]): string[]
  /** Up to one batch of the conversation's rows its tree's delete does not read; how many went. */
  removeRowsBeforeTheDelete(
    conversation: string,
    tree: readonly string[],
    stage: RemovalStage,
  ): number
  conversationBinding(sessionId: string): ConversationBinding | null
  workThisOneGaveOut(sessionId: string): LedgerWalk<WorkEdge>
  workThisOneWasGiven(sessionId: string): LedgerWalk<WorkEdge>
  workReportedTo(sessionId: string): ReadonlySet<string>
  /** The conversations on a removed server that were given work, whatever became of it. */
  holdersOfGivenWorkOn(connectionId: string): readonly string[]
  /**
   * Stall at or before the owner's legacy stall cut and told to the giver's replacement chain;
   * false on any unread row.
   */
  legacyOrdinaryStallWasReported(owner: string, piece: string, giver: string): boolean
  routedRequestsOf(sessionId: string, unread?: RowsUnread): readonly RoutedRequest[]
  questionsRoutedTo(parentSessionId: string, unread?: RowsUnread): readonly RoutedRequest[]
  whoRoutedToWhom(
    parents?: readonly string[],
  ): readonly { readonly asker: string; readonly parent: string }[]
  latestMoveOffer?(
    sessionId: string,
  ): import('../../../shared/question-contracts').QuestionAskedEvent | null
  theDecisionOn(
    sessionId: string,
    requestId: string,
  ): {
    readonly outcome: string
    readonly by: ActedBy | null
    readonly movedTo?: MoveReceipt
  } | null
  theRequestRouted(
    sessionId: string,
    requestId: string,
  ): { asked: ProviderRequestEvent; ordinal: number } | null
  questionsRaisedIn(sessionId: string, unread?: RowsUnread): ReadonlyMap<string, RaisedQuestion>
  questionStatesIn(
    sessionId: string,
    unread?: RowsUnread,
  ): ReadonlyMap<string, Pick<RaisedQuestion, 'piece' | 'raisedBy'>>
  whenAPersonLastWrote(sessionId: string): number | null
  requestsItsLastEndedTurnInterrupted(sessionId: string): readonly string[]
  lastEndedTurn(sessionId: string, unread?: RowsUnread): LastEndedTurn | null
  /** The newest refused or failed turn, or the one `at` names when it is among the newest. */
  providerFailureEpisode(
    sessionId: string,
    unread?: RowsUnread,
    evidence?: ProviderFailureEvidence,
    at?: ProviderFailureAt,
  ): ProviderFailureEpisode
  lastExchange(sessionId: string): Exchange
  lastExchangeForTaskRecord(sessionId: string): TaskRecordExchange
  whatOpenedTheLastEndedTurn(sessionId: string): ReceivedInATurn | null
  transcript(sessionId: string, read: TranscriptRead): TranscriptPage
  lastAskToStop(sessionId: string, unread?: RowsUnread, source?: StopsRead): AskToStop | null
  lastExplicitStopRequest(
    sessionId: string,
  ): { readonly asker: string; readonly reason: string } | null
  appendGeneration(
    sessionId: string,
    generation: number,
    entries: { ordinal: number; event: TranscriptEvent; at: number }[],
  ): void
  promoteGeneration(
    sessionId: string,
    generation: number,
    through: { normalizerVersion: number; derivedThrough: number },
  ): boolean
  abandonGeneration(sessionId: string, generation: number, failure: string | null): void
  discardGeneration(sessionId: string, generation: number, limit: number): number
  deadGenerations(sessionId: string): number[]
  turns(sessionId: string): RecordedTurn[]
  closeOpenTurn(sessionId: string, reason: TurnEndReason, at: number): boolean
  reopened(sessionId: string, at: number): boolean
  closedByTheQuit(sessionIds: readonly string[], at: number): void
  whatTheQuitClosed(): readonly string[]
  whatTheNewestQuitClosed(notBefore: number): readonly string[]
  /**
   * Launched conversations not in `running`, status not ended or errored, newest background_work
   * row at or after `notBefore`.
   */
  whatTheCrashLeftOpen(notBefore: number, running: ReadonlySet<string>): readonly string[]
  /** `inARow`: its turn was cut off several times in a row, so nothing goes on with it by itself. */
  restartedWorkLate(
    conversation: string,
    pieces: readonly string[],
    at: number,
    inARow?: true,
  ): void
  backgroundTheRestartStopped(
    alsoTheseDied: readonly string[],
    before: number,
    notBefore: number,
    owners?: ReadonlySet<string>,
    quitClosed?: readonly string[],
  ): readonly { conversation: string; stopped: readonly string[]; endedAt: number }[]
  terminate(
    sessionId: string,
    status: 'ended' | 'errored',
    reason: TurnEndReason,
    at: number,
  ): boolean
  importSnapshot(snapshot: SessionSnapshot): void
  sourceSessionIds(sessionId: string): readonly string[]
  acceptedAskHandoff(
    sessionId: string,
    generation: number,
    afterOrdinal: number,
    attempt: string,
  ): PersistedEvent | null
  associateBundleSource(
    sessionId: string,
    sourceIds: readonly string[],
    ledger: SessionSnapshot['ledger'],
  ): void
  nextOrdinal(sessionId: string): number
  lastOrdinalWrite(sessionId: string): LedgerWriteStamp | undefined
}
