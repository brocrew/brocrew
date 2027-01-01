import type { MoveOffer, MoveReceipt, MovedPersonRequest } from '../../shared/move-contracts'
import type { HandedPath } from '../../shared/attachment-contracts'
import type { QueuedMessageEvent, UserDecisionEvent } from '../../shared/conversation-events'
import type { ActedBy } from '../../shared/who-did-it'
import type { ArchivedConversations } from '../archived-file'
import { REQUEST_IS_OPEN } from '../../shared/questions'
import { moveReceiptLine } from '../../shared/move-request'
import { sendFilesSaid } from './send-overflow'
import type { SendReceipt } from '../../shared/tool-outcome'
import { conversationLink } from '../../shared/links'
import type { RuntimeEventMessage } from '../../shared/runtime-ipc'
import type { SessionStore } from '../db/session-store'
import {
  type RowToAppend,
  type MovedRequests,
  sqliteMovedRequests,
  moveOffersForTurn,
  originalMoveRequest,
  type MoveDecision,
} from '../database/index'

export function exactMoveExcerpt(source: string, offered: string): string | undefined {
  const phrase = offered.trim().split(/\s+/u)
  const literalWords = phrase.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return source.match(new RegExp(literalWords.join('\\s+'), 'u'))?.[0]
}

export function distinctMoveFiles(
  store: SessionStore,
  files: SendReceipt['attachments'],
): SendReceipt['attachments'] {
  const seen = new Set<string>()
  return files.filter((file) => {
    const kept = 'resource' in file ? store.resource(file.resource) : undefined
    const key =
      'path' in file
        ? file.path
        : kept == null
          ? file.resource
          : JSON.stringify([kept.sha256, kept.name])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function moveHandoverText(
  prompt: string,
  personText: string,
  files: SendReceipt['attachments'],
): string {
  const quote = personText
    .split(/\r\n|\n|\r/)
    .map((line) => '> ' + line)
    .join('\n')
  return (
    'Hand-over from the offering agent:\n\n' +
    prompt +
    '\n\nThe person’s own words:\n\n' +
    quote +
    sendFilesSaid(files)
  )
}

export function moveOfferDecisions(
  store: SessionStore,
  source: string,
  requestId: string,
  offer: MoveOffer,
  by: ActedBy,
  movedTo?: MoveReceipt,
): UserDecisionEvent[] {
  return [
    {
      type: 'user_decision',
      requestId,
      outcome: 'answered',
      by,
      ...(movedTo === undefined ? {} : { movedTo }),
    },
    ...rejectOpenMoveOffersForTurn(store, source, offer, by, requestId),
  ]
}

export function rejectOpenMoveOffersForTurn(
  store: SessionStore,
  source: string,
  offer: MoveOffer,
  by: ActedBy,
  except?: string,
): UserDecisionEvent[] {
  const offers = new Set(moveOffersForTurn(store, source, offer))
  return store
    .routedRequestsOf(source)
    .flatMap((request) =>
      request.requestId !== except &&
      offers.has(request.requestId) &&
      REQUEST_IS_OPEN[request.state]
        ? [{ type: 'user_decision', requestId: request.requestId, outcome: 'rejected', by }]
        : [],
    )
}

/**
 * Accept the Move and any archive removal together, before dispatch: the rows are composed here and
 * written as one awaited command, which checks again that the Move still stands.
 */
export async function recordMovedRequest(
  store: SessionStore,
  source: string,
  requestId: string,
  offer: MoveOffer,
  sourceName: string,
  attachments: readonly HandedPath[],
  by: ActedBy,
  at: number,
  {
    forNextStart = true,
    destinationTitle = offer.destinationName,
    archived,
    commands = sqliteMovedRequests(store, archived),
    leavingTheArchive = [],
    handover,
    handoverProfile,
    onRecorded = () => {},
  }: {
    forNextStart?: boolean
    destinationTitle?: string
    archived?: Pick<ArchivedConversations, 'has' | 'removeInTransaction'>
    commands?: MovedRequests
    leavingTheArchive?: readonly RowToAppend[]
    handover?: { text: string; personRequest: MovedPersonRequest }
    handoverProfile?: string | null
    /** As the rows commit, before the command resolves: see `RowsAppended`. */
    onRecorded?: (entries: readonly RuntimeEventMessage[]) => void
  } = {},
): Promise<{
  decision: MoveDecision
  entries: RuntimeEventMessage[]
  queued: QueuedMessageEvent | null
  removedFromTheArchive: boolean
}> {
  const original = originalMoveRequest(store, source, offer.sourceTurnId ?? offer.sourceOrdinal)
  const messageId = `move-${source}-${requestId}`
  const destinationLink = conversationLink(offer.destination, destinationTitle)
  const receipt = {
    sessionId: offer.destination,
    messageId,
    destinationLink,
    receiptLine: moveReceiptLine(destinationLink),
  }
  const queued: QueuedMessageEvent | null =
    original === null
      ? null
      : {
          type: 'message_queued',
          messageId,
          kind: 'work',
          text: handover?.text ?? original.event.text,
          ...(handover === undefined
            ? {}
            : {
                attribution: 'app_authored' as const,
                relayedFrom: source,
                ...(handoverProfile == null ? {} : { relayedFromProfile: handoverProfile }),
              }),
          ...(attachments.length === 0 ? {} : { attachments: [...attachments] }),
          movedFrom: {
            sessionId: source,
            name: sourceName,
            ordinal: original.ordinal,
            requestId,
            ...(handover === undefined ? {} : { personRequest: handover.personRequest }),
          },
          ...(forNextStart ? { forItsNextStart: true as const } : {}),
        }
  const rows: RowToAppend[] =
    queued === null
      ? []
      : [
          { sessionId: offer.destination, event: queued, at, ordinal: { atLeast: 0 } },
          ...moveOfferDecisions(store, source, requestId, offer, by, receipt).map((event) => ({
            sessionId: source,
            event,
            at,
            ordinal: { atLeast: 0 },
          })),
        ]
  let entries: RuntimeEventMessage[] = []
  const recorded = await commands.recordMovedRequest({
    source,
    requestId,
    offer,
    by,
    originalOrdinal: original?.ordinal ?? null,
    rows,
    leavingTheArchive: queued === null ? [] : leavingTheArchive,
    onAppended: (ordinals) => {
      const written = [...rows, ...leavingTheArchive]
      entries = ordinals.map((ordinal, index) => {
        const { sessionId, event } = written[index]!
        return { sessionId, ordinal, at, event }
      })
      onRecorded(entries)
    },
  })
  if (recorded.kind === 'decided-before')
    return { decision: recorded.decision, entries: [], queued: null, removedFromTheArchive: false }
  return {
    decision: { outcome: 'moved', ...receipt },
    entries,
    queued,
    removedFromTheArchive: recorded.removedFromTheArchive,
  }
}
