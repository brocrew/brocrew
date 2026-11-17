import type { SessionStore } from '../../../db/session-store'
import type { UserTurnEvent } from '../../../../shared/human-answer-contracts'
import type { QueuedMessageEvent } from '../../../../shared/conversation-events'
import type { RuntimeEventMessage } from '../../../../shared/runtime-ipc'
import { TURN_ATTRIBUTION_KEYS } from '../../../../shared/runtime-ipc'
import { REQUEST_IS_OPEN, aPersonsSince } from '../../../../shared/questions'
import { MOVE_WORDS, moveReceiptLine } from '../../../../shared/move-request'
import { conversationLink } from '../../../../shared/links'
import type { OriginalMoveRequest, RecordMovedRequestInput, WorkCommands } from '../../work'

import { createRecordedWorkProjection } from './recorded-window'

type MoveCommands = Pick<
  WorkCommands,
  'originalMoveRequest' | 'recordMovedRequest' | 'recordMoveHandover'
>

function originalMoveRequest(
  store: SessionStore,
  sessionId: string,
  turn?: string | number,
): OriginalMoveRequest {
  const conversation = store.recordedOne(sessionId)
  if (conversation === null || conversation.foundInUserHome || conversation.restoredFromBundle)
    return null
  const row =
    typeof turn === 'string'
      ? store.recordedTurnMessage(sessionId, turn)
      : turn === undefined
        ? (store.newestOfType?.(sessionId, 'user_turn') ?? null)
        : (store.eventsFrom(sessionId, turn, 1)[0] ?? null)
  if (
    row === null ||
    row.event.type !== 'user_turn' ||
    (typeof turn === 'number' && row.ordinal !== turn)
  )
    return null
  const event = row.event
  if (
    event.parts !== undefined ||
    TURN_ATTRIBUTION_KEYS.some((key) => key !== 'movedFrom' && event[key] !== undefined)
  )
    return null
  return row as typeof row & { event: UserTurnEvent }
}

/** Uses the writer's existing connection and transaction owner. */
export function createSqliteMoveCommands(
  store: SessionStore,
  now: () => number = Date.now,
): MoveCommands {
  return {
    async originalMoveRequest({ sessionId, turn }) {
      return store.atomically(() => originalMoveRequest(store, sessionId, turn))
    },

    async recordMovedRequest(input: RecordMovedRequestInput) {
      const project = createRecordedWorkProjection(store, input.recordedWindows)
      const {
        source,
        requestId,
        offer,
        sourceName,
        attachments,
        by,
        at,
        forNextStart = true,
        destinationTitle = offer.destinationName,
      } = input
      const done = store.atomically(() => {
        if (by.who !== 'a-person') throw new Error(MOVE_WORDS.personOnly)
        const bound = store.questionsRaisedIn(source).get(requestId)?.move
        if (
          bound === undefined ||
          bound.destination !== offer.destination ||
          bound.sourceOrdinal !== offer.sourceOrdinal ||
          bound.sourceTurnId !== offer.sourceTurnId ||
          source === offer.destination
        )
          throw new Error(MOVE_WORDS.ended)
        const decision = store.theDecisionOn(source, requestId)
        if (decision?.by?.who === 'a-person' && decision.movedTo !== undefined)
          return { receipt: decision.movedTo, entries: [], queued: null }
        const question = store.routedRequestsOf(source).find((one) => one.requestId === requestId)
        if (
          question === undefined ||
          !REQUEST_IS_OPEN[question.state] ||
          aPersonsSince(question) === null
        )
          throw new Error(MOVE_WORDS.ended)
        const original = originalMoveRequest(store, source, offer.sourceTurnId ?? offer.sourceOrdinal)
        if (original === null) throw new Error(MOVE_WORDS.noOriginal)
        const messageId = `move-${source}-${requestId}`
        const destinationLink = conversationLink(offer.destination, destinationTitle)
        const receipt = {
          sessionId: offer.destination,
          messageId,
          destinationLink,
          receiptLine: moveReceiptLine(destinationLink),
        }
        const queued: QueuedMessageEvent = {
          type: 'message_queued',
          messageId,
          kind: 'work',
          text: original.event.text,
          ...(attachments.length === 0 ? {} : { attachments: [...attachments] }),
          movedFrom: { sessionId: source, name: sourceName, ordinal: original.ordinal, requestId },
          ...(forNextStart ? { forItsNextStart: true as const } : {}),
        }
        const entries: RuntimeEventMessage[] = [
          {
            sessionId: offer.destination,
            ordinal: store.nextOrdinal(offer.destination),
            at,
            event: queued,
          },
          {
            sessionId: source,
            ordinal: store.nextOrdinal(source),
            at,
            event: { type: 'user_decision', requestId, outcome: 'answered', by, movedTo: receipt },
          },
        ]
        for (const entry of entries) store.append(entry.sessionId, entry.ordinal, entry.event, at)
        return { receipt, entries, queued }
      })
      let projectionFailed = false
      const entries = done.entries.map((entry) => {
        if (projectionFailed) return entry
        const projected = project(entry)
        projectionFailed = projected.recordedWindow?.is === 'failed'
        return projected
      })
      return { ...done, entries }
    },

    async recordMoveHandover({ sessionId, minimumOrdinal, event, recordedWindows }) {
      const project = createRecordedWorkProjection(store, recordedWindows)
      const entry = store.atomically(() => {
        const ordinal = Math.max(minimumOrdinal, store.nextOrdinal(sessionId))
        const at = now()
        store.append(sessionId, ordinal, event, at)
        return { sessionId, ordinal, at, event }
      })
      return project(entry)
    },
  }
}
