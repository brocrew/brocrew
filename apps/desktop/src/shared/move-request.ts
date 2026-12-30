import type { MoveOffer, MoveOrigin, MoveReceipt } from './move-contracts'
import { linkTargetId } from './links'
import { PREVIEW_CHARS } from './text-budgets'

export const MOVE_IT = 'Move it'
export const DO_IT_HERE = 'Do it here'
export const MOVE_WORDS = {
  personOnly: 'Only the person can move a request.',
  noOriginal: 'There is no request from the person to move.',
  unavailable: 'That conversation is unavailable. Nothing was moved.',
  shape: 'A move offer must go to a person, with no options or agent.',
  hereAlready: 'That is this conversation. Nothing was moved.',
  ended: 'This move offer has ended. Nothing was moved.',
  notRecorded: 'The move could not be recorded. Nothing was moved.',
} as const

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const name = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200
const label = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= PREVIEW_CHARS
const ordinal = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function moveOfferOf(value: unknown): MoveOffer | undefined {
  if (
    !record(value) ||
    !name(value.destination) ||
    !label(value.destinationName) ||
    (!name(value.sourceTurnId) && !ordinal(value.sourceOrdinal))
  )
    return undefined
  const handover = value.handover
  if (
    handover !== undefined &&
    (!record(handover) ||
      (handover.excerpt !== undefined && typeof handover.excerpt !== 'string'))
  )
    return undefined
  return {
    destination: value.destination,
    destinationName: value.destinationName,
    ...(name(value.sourceTurnId)
      ? { sourceTurnId: value.sourceTurnId }
      : { sourceOrdinal: value.sourceOrdinal as number }),
    ...(handover === undefined
      ? {}
      : { handover: typeof handover.excerpt === 'string' ? { excerpt: handover.excerpt } : {} }),
  }
}

export function moveOriginOf(value: unknown): MoveOrigin | undefined {
  if (
    !record(value) ||
    !name(value.sessionId) ||
    !label(value.name) ||
    !ordinal(value.ordinal) ||
    !name(value.requestId)
  )
    return undefined
  return {
    sessionId: value.sessionId,
    name: value.name,
    ordinal: value.ordinal,
    requestId: value.requestId,
  }
}

export function moveReceiptOf(value: unknown): MoveReceipt | undefined {
  if (!record(value) || !name(value.sessionId) || !name(value.messageId)) return undefined
  const receipt = { sessionId: value.sessionId, messageId: value.messageId }
  if (!label(value.destinationLink)) return receipt
  try {
    if (
      !value.destinationLink.startsWith('[') ||
      !value.destinationLink.endsWith(
        `](brocrew://conversation/${linkTargetId(value.sessionId)})`,
      ) ||
      value.receiptLine !== moveReceiptLine(value.destinationLink)
    )
      return receipt
    return {
      ...receipt,
      destinationLink: value.destinationLink,
      receiptLine: moveReceiptLine(value.destinationLink),
    }
  } catch {
    return receipt
  }
}

export function moveReceiptLine(destinationLink: string): string {
  return `Your request is now in ${destinationLink}.`
}

/**
 * What the agent a request was moved to is told, in front of the person's words: where it came
 * from, and that the person already chose to continue here.
 */
export function movedHereLine(sourceLink: string): string {
  return `The person moved this request here from ${sourceLink}. Continue here; don't offer to move it back.`
}

export const MOVE_SEND_UNCONFIRMED =
  'Delivery unconfirmed. Check the other conversation before resending.'
