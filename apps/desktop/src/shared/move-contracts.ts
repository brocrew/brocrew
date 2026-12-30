export interface MoveOffer {
  readonly destination: string
  readonly destinationName: string
  readonly sourceTurnId?: string
  /** Older recorded offers named the same message by its ledger position. */
  readonly sourceOrdinal?: number
  /** Present when the card's prompt is the hand-over. Older offers pass the source message as-is. */
  readonly handover?: { readonly excerpt?: string }
}

/** New offers keep their binding under handover so legacy readers cannot execute them. */
export type RecordedMoveOffer =
  | Omit<MoveOffer, 'handover'>
  | (Pick<MoveOffer, 'destination' | 'destinationName'> & {
      readonly handover: { readonly sourceTurnId: string; readonly excerpt?: string }
    })

export interface MoveOrigin {
  readonly sessionId: string
  readonly name: string
  readonly ordinal: number
  readonly requestId: string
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
