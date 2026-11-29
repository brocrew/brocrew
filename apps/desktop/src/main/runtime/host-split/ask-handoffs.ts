import type { AskLedgerReference } from '../../../shared/ask-delivery-contracts'
import type { UnqueuedMessageEvent } from '../../../shared/conversation-events'
import type { RuntimeEventMessage } from '../../../shared/runtime-ipc'

export interface RecordedAskAttempt {
  reference: AskLedgerReference
  generation: number
  ordinal: number
}

export interface AcceptedAskReceipt {
  attempt: RecordedAskAttempt
  endings?: readonly UnqueuedMessageEvent[]
  afterCommit?: (endings: readonly RuntimeEventMessage[] | null) => void
  releaseUnrecorded?: () => void
  noteInputRecorded: () => void
}
