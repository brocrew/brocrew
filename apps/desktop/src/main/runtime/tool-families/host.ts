import type { AgentToolAnswer } from '@brobot2/runtime'
import type { ListingAsked } from '../../../shared/listed-work'
import type { ConversationStartChoice } from '../../../shared/runtime-ipc'
import type { SpawnRefusal } from '../spawn-rails'
import type { SendRecipientState } from '../../../shared/tool-outcome'
import type { PreparedSendFiles, PreparedSendText } from '../send-overflow'
import type {
  AnswerQuestionInput,
  AnswerWithItsStop,
  FactsAQueueCarries,
  InterruptOutcome,
  MessageNowOutcome,
  RecordedAgentMessage,
  TheDoorsReach,
} from '../message-records'
import type { ConversationTasksInput, ConversationTasksResult } from '../conversation-tasks'
import type { CompactConversationInput, CompactConversationOutcome } from '../compact-conversation'
import type {
  ActionAsked,
  QuestionRecipient,
  VisibleQuestion,
} from '../../../shared/question-contracts'
import type {
  AgentCard,
  AgentsListed,
  ArchivedListed,
  DirectoryPageInput,
} from '../agent-directory'
import type {
  ConversationRenameInput,
  ConversationRenameResult,
  ConversationTitleAuthor,
} from '../../../shared/conversation-title'
import type { AgentMessageKind, PieceRow, TaskOutcome } from '../../../shared/task-contracts'
import type {
  AgentOwnNotesOutcome,
  AgentRecordReading,
  AgentRulesOutcome,
  CreateAgentOutcome,
  McpServerAsked,
  McpServerRequestOutcome,
  ProposeRulesOutcome,
  RulesProposal,
  TakeBackOutcome,
  TakeOnWorkOutcome,
  UpdateWorkInput,
  UpdateWorkOutcome,
} from '../host-split/host-command-contracts'
import type { AgentOwnNotesReading, OwnNotesReceipt, OwnNoteWrite } from '../../../shared/own-notes'
import type {
  AgentRulesReading,
  AgentRulesReceipt,
  AgentRulesWrite,
} from '../../../shared/agent-rules'
import type { AskOutcome, WithdrawQuestionOutcome } from '../question-rails'
import type { Caller } from '../conversation-caller'
import type { DocumentContent, DocumentForm } from '../../../shared/documents'
import type {
  ReceivedInATurn,
  TranscriptAnswer,
  TranscriptAsked,
} from '../../../shared/last-exchange'
import type { FindFilesAsked, FoundFiles } from '../kept-file-search'
import type { GiveOutcome } from '../spawn-rails'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type {
  MadeByItsProfile,
  PieceBoard,
  PieceRecord,
  TaskRecordSelection,
  WhatAPieceIsToIt,
} from '../work-records'
import type { MailboxKind } from '../../../shared/conversation-events'
import type { NewAgent, QueueOutcome } from '../../../shared/runtime-ipc'
import type {
  PastWorkSearchResult,
  PastWorkTranscriptScope,
} from '../../../shared/past-work-search'
import type { ProfileReading, WhatThePersonCanEnd } from '../agent-records'
import type { RefusalFacts } from '../../../shared/refusals'
import type { ReplyOutcome } from '../reply-rails'
import type { ResourceRefusal } from '../../resources/resources'
import type { ProviderFailureEvidence, ResourceRow } from '../../db/session-store'
import type { ToolName } from './catalog'
import type { PersonDocuments } from '../person-documents'
import type { AgentSchedules, ScheduledWorkRow } from '../../../shared/scheduled-work-contract'
import type { WorkSearchQuery, WorkSearchResult } from '../../../shared/work-search'
import type { ThemeStore } from '../../themes/store'
import type { TextOfRecording } from '../../dictation/recordings'

export interface AgentStatusRead {
  readonly card: AgentCard
  readonly failures: readonly {
    readonly piece: PieceRow['piece']
    readonly failure: NonNullable<PieceRow['providerTurnFailure']>
  }[]
  readonly questionFailure: NonNullable<PieceRow['providerTurnFailure']> | null
  readonly failureEvidence?: ProviderFailureEvidence
}

export interface AgentToolHost {
  readonly themes?: Pick<ThemeStore, 'refresh' | 'snapshot' | 'raw' | 'save' | 'set'>
  readonly textOfRecording?: TextOfRecording
  receiptForSend(
    facts: import('../send-receipt').SendFacts,
  ): ReturnType<typeof import('../send-receipt').sendReceipt>
  giveWork(input: unknown, by: Caller): Promise<GiveOutcome>
  schedulesOf(by: Caller): AgentSchedules | null
  /** Whether the person chose this conversation as their assistant. */
  isTheAssistant(by: Caller): boolean
  /** Everything under Scheduled, whoever set it. */
  readScheduledWork(): readonly ScheduledWorkRow[]
  readonly personDocuments: Pick<PersonDocuments, 'show' | 'find'>
  takeOnWork(input: unknown, by: Caller): Promise<TakeOnWorkOutcome>
  updateWork(input: UpdateWorkInput, by: Caller): Promise<UpdateWorkOutcome>
  setCurrentRules(text: string, by: Caller): Promise<void>
  whatAPieceIsTo(sender: string, agent: string, spelled: string): WhatAPieceIsToIt
  readResource(
    resourceId: string,
  ):
    | { ok: true; resource: ResourceRow; form: DocumentForm; content: DocumentContent }
    | { ok: false; refusal: ResourceRefusal }
  queueMessage(
    sessionId: string,
    text: string,
    by: Caller,
    attachments?: readonly HandedPath[],
    kind?: MailboxKind,
    facts?: FactsAQueueCarries,
    says?: AgentMessageKind,
  ): Promise<QueueOutcome>
  afterTheModelLink(conversation: string): Promise<void> | null
  firstChoiceForMessage(
    conversation: string,
    names: Partial<ConversationStartChoice>,
    sender: string,
  ): Promise<{ choice?: ConversationStartChoice } | { refusal: SpawnRefusal }>
  holdAgentMessageForStart(
    sessionId: string,
    text: string,
    by: Caller,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    choice?: ConversationStartChoice,
  ): Promise<RecordedAgentMessage | null> | null
  stateOfARecordedMessage(owner: string, id: string): SendRecipientState
  prepareTextForSend(
    sender: string,
    field: string,
    text: string,
    piece?: string,
  ): Promise<PreparedSendText>
  prepareFilesForSend(
    sender: string,
    paths: readonly string[],
    piece?: string,
  ): Promise<PreparedSendFiles>
  messageAgentNow(
    sessionId: string,
    text: string,
    by: Caller,
    says: AgentMessageKind,
    facts?: FactsAQueueCarries,
  ): Promise<MessageNowOutcome>
  agentsVisibleTo(by: Caller, me: string | null, input?: DirectoryPageInput): Promise<AgentsListed>
  archivedVisibleTo(
    by: Caller,
    me: string | null,
    input?: DirectoryPageInput,
  ): Promise<ArchivedListed>
  whenItWasArchived(id: string): number | null
  agentCard(id: string, by: Caller, me: string | null): AgentCard | null
  agentCards(ids: readonly string[]): Promise<ReadonlyMap<string, AgentCard | null>>
  agentStatus(id: string, by: Caller, me: string): Promise<AgentStatusRead | null>
  servicePieceForStatus(owner: string): string | null | undefined
  whatThePersonCanEnd(id: string): WhatThePersonCanEnd
  whatOpenedItsLastTurn(id: string): {
    readonly took: ReceivedInATurn | null
    readonly readAt: number
  }
  questionDestination(address: string): string | null
  messageDestination(address: string): string | null
  theConversationAddressed(
    address: string,
    by: Caller,
    me: string | null,
    reach: TheDoorsReach,
  ): string
  tookItsPlace(sessionId: string): string | null
  whyWhatIsHeldWaits(sessionId: string, itsStopIsSaid?: boolean): string | null
  profilesVisibleTo(after?: string): ProfileReading
  /** The profile with this slug, or else each one whose agent goes by this name. */
  profilesCalled(called: string): readonly string[]
  agentRecord(profile: string, by: Caller, me: string | null): AgentRecordReading
  replyToParent(
    input: {
      piece: string
      outcome: TaskOutcome
      summary: string
      savedMethod?: string
      resourcePaths: readonly string[]
      resultDocument?: string
      needsUserAction: boolean
    },
    by: Caller,
  ): Promise<ReplyOutcome>
  replyTaskChoice(caller: string): string | undefined
  maySaveMemory(sessionId: string): boolean
  listedBoard(
    sessionId: string,
    asked: ListingAsked,
    kept: ReadonlySet<string>,
  ): Promise<{ board: PieceBoard; endedNotListed: Readonly<Record<string, number>> }>
  answersHeldFor(sessionId: string): ReadonlySet<string>
  pieceRecord(sessionId: string, spelled: string, selection?: TaskRecordSelection): PieceRecord
  pieceRecordForRead(
    sessionId: string,
    spelled: string,
    selection?: TaskRecordSelection,
  ): Promise<PieceRecord>
  pieceIdForAddress(spelled: string): string | null
  listConversationTasks(input: ConversationTasksInput): ConversationTasksResult
  madeByItsProfile(sessionId: string): MadeByItsProfile
  findKeptFiles(asAgent: string, asked: FindFilesAsked): Promise<FoundFiles>
  searchWork?(asAgent: string, input: WorkSearchQuery): Promise<WorkSearchResult>
  searchPastWork?(
    asAgent: string,
    words: string,
    profile?: string,
    cursor?: string,
    transcript?: PastWorkTranscriptScope,
  ): Promise<PastWorkSearchResult>
  whatToCallTheConversation(conversation: string): string
  nameByItsWork(conversation: string): string
  nameByItsWorkUnder(conversation: string, piece: string | null): string
  addressOf(conversation: string): string
  renameConversation(
    input: ConversationRenameInput,
    author: ConversationTitleAuthor,
  ): Promise<ConversationRenameResult>
  takeBackPiece(
    input: { readonly piece: string; readonly reason?: string },
    by: Caller,
  ): Promise<TakeBackOutcome>
  takeBackWhatItsQuestionMadeFalse(
    input: { readonly agent: string; readonly piece: string },
    by: Caller,
  ): void
  answerQuestion(input: AnswerQuestionInput, by: Caller): Promise<AnswerWithItsStop>
  interruptAgent(id: string, by: Caller, reason?: string): Promise<InterruptOutcome>
  compactConversation(input: CompactConversationInput): Promise<CompactConversationOutcome>
  questionsListedFor(sessionId: string): {
    readonly questions: readonly VisibleQuestion[]
    readonly rowsUnread: number
    readonly ledgersSkipped?: number
  }
  noteRefusal(sessionId: string, tool: ToolName, refused: RefusalFacts): void
  createAgentFor(
    me: string,
    said: NewAgent,
    by: Caller,
    itsOwnRules: string | null,
  ): Promise<CreateAgentOutcome>
  raiseAQuestion(
    input: {
      moveTo?: string
      moveExcerpt?: string
      piece: string | null
      question: string
      resources?: readonly string[]
      options: readonly string[]
      who: QuestionRecipient
      agent: string | null
      action?: ActionAsked
    },
    by: Caller,
  ): Promise<AskOutcome>
  requestAnAction(
    input: {
      readonly piece: string | null
      readonly action: string
      readonly files: readonly string[]
    },
    by: Caller,
  ): Promise<AskOutcome>
  withdrawQuestion(input: { requestId: string }, by: Caller): WithdrawQuestionOutcome
  readTranscript(target: string, read: TranscriptAsked): Promise<TranscriptAnswer>
  requestMcpServer(me: string, said: McpServerAsked): McpServerRequestOutcome
  runAgentKnowledgeTool(run: () => Promise<AgentToolAnswer>): Promise<AgentToolAnswer>
  readOwnNotes(
    me: string,
    about: string | undefined,
    by: Caller,
    title?: string,
  ): Promise<AgentOwnNotesOutcome<AgentOwnNotesReading>>
  writeOwnNotes(
    me: string,
    said: OwnNoteWrite,
    by: Caller,
  ): Promise<AgentOwnNotesOutcome<OwnNotesReceipt>>
  readAgentRules(
    me: string,
    about: string,
    by: Caller,
  ): Promise<AgentRulesOutcome<AgentRulesReading>>
  writeAgentRules(
    me: string,
    said: AgentRulesWrite,
    by: Caller,
  ): Promise<AgentRulesOutcome<AgentRulesReceipt>>
  proposeAgentRules(me: string, said: RulesProposal, by: Caller): ProposeRulesOutcome
}
