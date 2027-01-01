import type { SendReceipt } from './tool-outcome'

export interface MovedPersonRequest {
  readonly text: string
  readonly files: SendReceipt['attachments']
}

interface MoveHandover {
  readonly excerpt?: string
  readonly wholePassage?: string
  /** The card lists these paths alongside its kept files. Move still forwards them as attachments. */
  readonly originalFiles?: readonly { readonly path: string }[]
}

export interface MoveOffer {
  readonly destination: string
  readonly destinationName: string
  readonly sourceTurnId?: string
  /** Older recorded offers named the same message by its ledger position. */
  readonly sourceOrdinal?: number
  /** Present when the card's prompt is the hand-over. Older offers pass the source message as-is. */
  readonly handover?: MoveHandover
}

/** Older readers recognize only objects. A tuple keeps a new offer out of their Move reads. */
export type RecordedMoveOffer =
  | Omit<MoveOffer, 'handover'>
  | readonly [
      Pick<MoveOffer, 'destination' | 'destinationName'> &
        MoveHandover & {
          readonly sourceTurnId: string
        },
    ]

export interface MoveOrigin {
  readonly sessionId: string
  readonly name: string
  readonly ordinal: number
  readonly requestId: string
  readonly personRequest?: MovedPersonRequest
}

export interface MoveReceipt {
  readonly sessionId: string
  readonly messageId: string
  /** Absent on receipts recorded before destination links were kept. */
  readonly destinationLink?: string
  readonly receiptLine?: string
}

export interface DecideMoveRequestInput {
  readonly sessionId: string
  readonly requestId: string
  readonly decision: 'move' | 'here'
}

export type MoveRequestAck =
  | ({ readonly outcome: 'moved' } & MoveReceipt)
  | { readonly outcome: 'here' }
  | { readonly outcome: 'refused'; readonly reason: string }
