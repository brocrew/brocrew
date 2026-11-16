import type { HandedPath } from '../../shared/attachment-contracts'
import type { QueuedMessageEvent, UnqueuedMessageEvent } from '../../shared/conversation-events'
import type { UserTurnEvent } from '../../shared/human-answer-contracts'
import type { MoveOffer, MoveReceipt } from '../../shared/move-contracts'
import type { RuntimeEventMessage } from '../../shared/runtime-ipc'
import type { ActedBy } from '../../shared/who-did-it'
import type { PersistedEvent } from '../db/ledger-row-types'

export interface OriginalMoveRequestInput {
  readonly sessionId: string
  readonly turn?: string | number
}

export type OriginalMoveRequest = (PersistedEvent & { event: UserTurnEvent }) | null

export interface RecordMovedRequestInput {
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
  readonly entries: RuntimeEventMessage[]
  readonly queued: QueuedMessageEvent | null
}

export interface RecordMoveHandoverInput {
  readonly sessionId: string
  readonly minimumOrdinal: number
  readonly event: UnqueuedMessageEvent
  readonly at: number
}

export interface WorkCommands {
  originalMoveRequest(input: OriginalMoveRequestInput): Promise<OriginalMoveRequest>
  /** Accepts the destination queue and source decision together, before dispatch. */
  recordMovedRequest(input: RecordMovedRequestInput): Promise<RecordedMovedRequest>
  /** Resolves after the moved queue is durably ended, before provider handover. */
  recordMoveHandover(input: RecordMoveHandoverInput): Promise<RuntimeEventMessage>
}
