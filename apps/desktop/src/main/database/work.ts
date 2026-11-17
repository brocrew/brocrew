import type { BeginWorkRecordingInput, WorkRecording } from './work-recording'
import type { Provider } from '@brobot2/shared'
import type { RuntimeEvent } from '@brobot2/runtime'
import type { HandedPath } from '../../shared/attachment-contracts'
import type { QueuedMessageEvent, UnqueuedMessageEvent, ReplacedByEvent } from '../../shared/conversation-events'
import type { UserTurnEvent, TurnAuthorship } from '../../shared/human-answer-contracts'
import type { MoveOffer, MoveReceipt } from '../../shared/move-contracts'
import type { RuntimeEventMessage } from '../../shared/runtime-ipc'
import type { ActedBy } from '../../shared/who-did-it'
import type {
  QuestionAskedEvent,
  QuestionEndedWithItsPieceEvent,
  RequestRoutedEvent,
} from '../../shared/question-contracts'
import type {
  WorkClosedEvent,
  WorkRebriefedEvent,
  WorkRepliedEvent,
  WorkRetitledEvent,
  WorkStatusSetEvent,
  WorkTakenBackEvent,
} from '../../shared/task-contracts'
import type { PersistedEvent } from '../db/ledger-row-types'
import type { GivenInput, ResourceRow } from '../db/session-store'
import type { ExternalMcpServerReach, ExternalMcpServerRow } from '../../shared/external-mcp'
import type {
  McpServerRequestEnding,
  McpServerRequestSettledEvent,
  McpServerRequestWaiting,
} from '../../shared/mcp-server-requests'

export type {
  ProviderSessionOf,
  TiedOutside,
  TreeDeleted,
} from './sqlite/work/conversation-tree'
export type { QuestionCopySlice } from './sqlite/work/question-copies'

export interface RecordedWorkObservation {
  readonly conversation: string
  readonly mapPresent: boolean
  readonly anySinkAlive: boolean
}

export type WorkPublicationEntry = RuntimeEventMessage & {
  readonly recordedWindow?:
    | { readonly is: 'ready'; readonly provider?: Provider }
    | { readonly is: 'failed'; readonly cause: unknown }
}

export interface OriginalMoveRequestInput {
  readonly sessionId: string
  readonly turn?: string | number
}

export type OriginalMoveRequest = (PersistedEvent & { event: UserTurnEvent }) | null

export interface RecordMovedRequestInput {
  readonly recordedWindows?: readonly RecordedWorkObservation[]
  readonly source: string
  readonly requestId: string
  readonly offer: MoveOffer
  readonly sourceName: string
  readonly attachments: readonly HandedPath[]
  readonly by: ActedBy
  readonly at: number
  readonly forNextStart?: boolean
  readonly destinationTitle?: string
}

export interface RecordedMovedRequest {
  readonly receipt: MoveReceipt
  readonly entries: WorkPublicationEntry[]
  readonly queued: QueuedMessageEvent | null
}

export interface RecordMoveHandoverInput {
  readonly recordedWindows?: readonly RecordedWorkObservation[]
  readonly sessionId: string
  readonly minimumOrdinal: number
  readonly event: UnqueuedMessageEvent
}

export type NewWorkResource = Omit<ResourceRow, 'resource' | 'createdAt' | 'title'> & {
  readonly title: string
}

export interface LedgerAppendTarget {
  readonly conversation: string
  readonly minimumOrdinal: number
}

export interface PassedUpQuestionEnding {
  readonly target: LedgerAppendTarget
  readonly requestId: string
}

export interface KeepWorkResourcesInput {
  readonly resources: readonly NewWorkResource[]
  readonly at: number
}

export interface RecordWorkReplyInput {
  readonly recordedWindows?: readonly RecordedWorkObservation[]
  readonly conversation: string
  readonly minimumOrdinal: number
  readonly at: number
  readonly resources: readonly NewWorkResource[]
  readonly reply: Omit<WorkRepliedEvent, 'resources' | 'resultDocument'>
  readonly resultIndex: number
  readonly copies: readonly PassedUpQuestionEnding[]
}

export interface RecordedWorkReply {
  readonly resources: readonly ResourceRow[]
  readonly entry: WorkPublicationEntry & { readonly event: WorkRepliedEvent }
  readonly passedUp: readonly WorkPublicationEntry[]
}

export interface RecordPieceEndingInput {
  readonly recordedWindows?: readonly RecordedWorkObservation[]
  readonly owner: LedgerAppendTarget
  readonly event: WorkTakenBackEvent | WorkClosedEvent
  readonly ending: QuestionEndedWithItsPieceEvent['ending']
  readonly copies: readonly PassedUpQuestionEnding[]
}

export interface TakenPersonalWork {
  readonly piece: string
  readonly parent: string
  readonly number: number
  readonly label: string
  readonly giver: null
  readonly title: string
  readonly brief: string
  readonly definitionOfDone: string
  readonly folder: null
  readonly givenFolder: null
  readonly inputs: readonly GivenInput[]
}

export interface RecordPersonalWorkInput {
  readonly recordedWindows?: readonly RecordedWorkObservation[]
  readonly conversation: string
  readonly parent: { readonly piece: string; readonly label: string } | null
  readonly work: Pick<TakenPersonalWork, 'piece' | 'title' | 'brief' | 'definitionOfDone' | 'inputs'>
  readonly messageId: string | null
  readonly minimumOrdinal: number
}

export interface RecordedPersonalWork {
  readonly taking: TakenPersonalWork
  readonly parent: { readonly piece: string; readonly label: string }
  readonly entry: WorkPublicationEntry
}

export type McpAskerRecording =
  | { readonly is: 'starting' }
  | { readonly is: 'ready'; readonly minimumOrdinal: number }

export type McpServerRequestReading =
  | { readonly is: 'waiting'; readonly waiting: McpServerRequestWaiting }
  | { readonly is: 'gone'; readonly wasMade: boolean }

export interface RecordMcpApprovalInput {
  readonly recordedWindows?: readonly RecordedWorkObservation[]
  readonly waiting: McpServerRequestWaiting
  readonly offered: readonly string[]
  readonly by: ActedBy
  readonly asker: McpAskerRecording
}

export interface RegisterManualMcpServerInput {
  readonly name: string
  readonly url: string
  readonly reach: ExternalMcpServerReach
}

export type RegisteredManualMcpServer =
  | { readonly row: null }
  | {
      readonly row: ExternalMcpServerRow
      readonly waiting:
        | { readonly is: 'ready'; readonly requests: readonly McpServerRequestWaiting[] }
        | { readonly is: 'failed'; readonly cause: unknown }
    }

export type RecordedMcpApproval =
  | { readonly is: 'gone' }
  | { readonly is: 'starting' }
  | { readonly is: 'settled'; readonly as: 'could-not-register'; readonly why: string; readonly entry: WorkPublicationEntry }
  | { readonly is: 'settled'; readonly as: 'superseded'; readonly entry: WorkPublicationEntry }
  | {
      readonly is: 'approved'
      readonly row: ExternalMcpServerRow
      readonly granted: readonly string[] | null
      readonly notGiven: readonly string[]
      readonly entry: WorkPublicationEntry
    }

export interface RecordMcpSettlementInput {
  readonly recordedWindows?: readonly RecordedWorkObservation[]
  readonly waiting: McpServerRequestWaiting
  readonly ending: Exclude<McpServerRequestEnding, 'approved'>
  readonly by: ActedBy
  readonly said: Pick<McpServerRequestSettledEvent, 'why'>
  readonly asker: McpAskerRecording
}

export type RecordedMcpSettlement =
  | { readonly is: 'gone' | 'starting' }
  | {
      readonly is: 'settled'
      readonly as: Exclude<McpServerRequestEnding, 'approved'>
      readonly entry: WorkPublicationEntry
    }

export interface RecordMcpTakeDownInput {
  readonly requestId: string
  readonly asker: McpAskerRecording
  readonly recordedWindows?: readonly RecordedWorkObservation[]
}

export type RecordedMcpTakeDown =
  | { readonly is: 'free' }
  | { readonly is: 'starting' }
  | { readonly is: 'gone'; readonly wasMade: boolean }
  | { readonly is: 'settled'; readonly as: 'superseded'; readonly entry: WorkPublicationEntry }

export type OrdinaryWorkChangeEvent = WorkRetitledEvent | WorkStatusSetEvent | WorkRebriefedEvent

export interface RecordOrdinaryWorkChangeInput {
  readonly owner: Pick<RecordWorkUpdateInput['owner'], 'conversation' | 'minimumOrdinal'> & {
    readonly state: 'live' | 'stopped'
  }
  readonly event: OrdinaryWorkChangeEvent
}

export type RecordedOrdinaryWorkChange =
  | {
      readonly is: 'written'
      readonly entry: RuntimeEventMessage & { readonly event: OrdinaryWorkChangeEvent }
      readonly nextOrdinal: number
    }
  | {
      readonly is: 'failed'
      readonly cause: unknown
      readonly boundary: 'record' | 'operation'
      readonly nextOrdinal: number
    }

export type HeldWordEndingEvent = UnqueuedMessageEvent & TurnAuthorship & {
  readonly reason: 'cancelled' | 'retracted'
}

export interface RecordHeldWordEndingInput {
  readonly owner: RecordOrdinaryWorkChangeInput['owner']
  readonly event: HeldWordEndingEvent
}

export type RecordedHeldWordEnding =
  | {
      readonly is: 'written'
      readonly entry: RuntimeEventMessage & { readonly event: HeldWordEndingEvent }
      readonly nextOrdinal: number
    }
  | Extract<RecordedOrdinaryWorkChange, { is: 'failed' }>

export interface RecordHeldWordsInput {
  readonly owner: RecordOrdinaryWorkChangeInput['owner']
  readonly event: QueuedMessageEvent & TurnAuthorship
}

export type RecordedHeldWords =
  | {
      readonly is: 'written'
      readonly entry: RuntimeEventMessage & { readonly event: QueuedMessageEvent }
      readonly nextOrdinal: number
    }
  | Extract<RecordedOrdinaryWorkChange, { is: 'failed' }>

export type QuestionRowEvent = QuestionAskedEvent | RequestRoutedEvent

export interface RecordQuestionRowInput {
  readonly owner: Pick<RecordOrdinaryWorkChangeInput['owner'], 'conversation' | 'minimumOrdinal'> & {
    readonly state: 'live'
  }
  readonly event: QuestionRowEvent
}

export type RecordedQuestionRow =
  | {
      readonly is: 'written'
      readonly entry: RuntimeEventMessage & { readonly event: QuestionRowEvent }
      readonly nextOrdinal: number
    }
  | Extract<RecordedOrdinaryWorkChange, { is: 'failed' }>

export type AppScheduledWorkEvent = Extract<RuntimeEvent, { type: 'scheduled_work' }> & {
  readonly source: 'app/receipts'
}

export interface RecordScheduledWorkInput {
  readonly owner: RecordOrdinaryWorkChangeInput['owner']
  readonly event: AppScheduledWorkEvent
}

export type RecordedScheduledWork =
  | {
      readonly is: 'written'
      readonly entry: RuntimeEventMessage & { readonly event: AppScheduledWorkEvent }
      readonly nextOrdinal: number
    }
  | Extract<RecordedOrdinaryWorkChange, { is: 'failed' }>

export interface RecordConversationReplacementInput {
  readonly conversation: string
  readonly replacement: string
}

export type RecordedConversationReplacement =
  | {
      readonly is: 'written'
      readonly entry: RuntimeEventMessage & { readonly event: ReplacedByEvent }
    }
  | { readonly is: 'failed'; readonly cause: unknown }

export type UpdateWorkEvent = OrdinaryWorkChangeEvent | WorkClosedEvent

export interface RecordWorkUpdateInput {
  readonly recordedWindows?: readonly RecordedWorkObservation[]
  readonly owner: {
    readonly conversation: string
    readonly minimumOrdinal: number
    readonly deferOrdinary: boolean
    readonly state: 'live' | 'stopped' | 'starting'
  }
  readonly title: WorkRetitledEvent | null
  readonly status: WorkStatusSetEvent | null
  readonly resources: readonly NewWorkResource[]
  readonly rebrief: WorkRebriefedEvent | null
  readonly close: {
    readonly event: WorkClosedEvent
    readonly copies: readonly {
      readonly conversation: string
      readonly minimumOrdinal: number
      readonly requestId: string
    }[]
  } | null
}

export type WorkUpdatePublication =
  | { readonly is: 'written'; readonly entry: WorkPublicationEntry }
  | { readonly is: 'deferred'; readonly event: UpdateWorkEvent }
  | { readonly is: 'write-failed'; readonly cause: unknown }

export interface RecordedWorkUpdate {
  readonly publications: readonly WorkUpdatePublication[]
  readonly resources: readonly ResourceRow[]
  readonly resourcesAt: number | null
  readonly ownerNextOrdinal: number
  readonly closed: { readonly endedQuestions: number } | null
}

export class WorkUpdateFailed extends Error {
  constructor(
    cause: unknown,
    readonly progress: RecordedWorkUpdate,
    readonly boundary: 'record' | 'operation' | 'projection',
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = 'WorkUpdateFailed'
  }
}

export interface WorkCommands {
  beginWorkRecording(input: BeginWorkRecordingInput): Promise<WorkRecording>
  registerManualMcpServer(input: RegisterManualMcpServerInput): Promise<RegisteredManualMcpServer>
  mcpServerNameIsRegistered(name: string): Promise<boolean>
  mcpServerRequest(requestId: string): Promise<McpServerRequestReading>
  mcpAskerReceivesServer(asker: string, name: string): Promise<boolean>
  originalMoveRequest(input: OriginalMoveRequestInput): Promise<OriginalMoveRequest>
  /** Accepts the destination queue and source decision together, before dispatch. */
  recordMovedRequest(input: RecordMovedRequestInput): Promise<RecordedMovedRequest>
  /** Resolves after the moved queue is durably ended, before provider handover. */
  recordMoveHandover(input: RecordMoveHandoverInput): Promise<WorkPublicationEntry>
  keepWorkResources(input: KeepWorkResourcesInput): Promise<readonly ResourceRow[]>
  recordOrdinaryWorkChange(input: RecordOrdinaryWorkChangeInput): Promise<RecordedOrdinaryWorkChange>
  recordHeldWordEnding(input: RecordHeldWordEndingInput): Promise<RecordedHeldWordEnding>
  recordHeldWords(input: RecordHeldWordsInput): Promise<RecordedHeldWords>
  recordQuestionRow(input: RecordQuestionRowInput): Promise<RecordedQuestionRow>
  recordScheduledWork(input: RecordScheduledWorkInput): Promise<RecordedScheduledWork>
  recordConversationReplacement(input: RecordConversationReplacementInput): Promise<RecordedConversationReplacement>
  recordWorkUpdate(input: RecordWorkUpdateInput): Promise<RecordedWorkUpdate>
  recordWorkReply(input: RecordWorkReplyInput): Promise<RecordedWorkReply>
  recordPieceEnding(input: RecordPieceEndingInput): Promise<readonly WorkPublicationEntry[]>
  recordPersonalWork(input: RecordPersonalWorkInput): Promise<RecordedPersonalWork>
  recordMcpApproval(input: RecordMcpApprovalInput): Promise<RecordedMcpApproval>
  recordMcpSettlement(input: RecordMcpSettlementInput): Promise<RecordedMcpSettlement>
  takeDownMcpRequest(input: RecordMcpTakeDownInput): Promise<RecordedMcpTakeDown>
}
