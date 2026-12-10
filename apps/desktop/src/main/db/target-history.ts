import type { AppDatabase } from './connection'
import type { TranscriptTarget } from '../../shared/transcript-target'
import { HISTORY_WINDOW_MAX_EVENTS, theMessagesOf } from '../../shared/runtime-ipc'
import { CARD_TARGET } from './card-target-index'
import type { EventRow } from './ledger-row-types'
import { toPersistedEvents } from './stored-event-codec'

/** Finds the anchor and an exclusive page ceiling, with at most two later terminal facts. */
export function findTargetPosition(db: AppDatabase, sessionId: string, target: TranscriptTarget) {
  const scope = `session_id = @session AND generation = coalesce(
    (SELECT active FROM derived_generation WHERE session_id = @session), 0)`
  const lookup = `${scope} AND ${CARD_TARGET.term}
    AND ${CARD_TARGET.category} = @category AND ${CARD_TARGET.key} = @value`
  const value = target.kind === 'question' ? target.requestId : target.label
  let row = db
    .prepare(
      `SELECT ordinal, payload, created_at FROM events INDEXED BY ${CARD_TARGET.index}
    WHERE ${lookup} ORDER BY ordinal ${target.kind === 'question' ? 'DESC' : 'ASC'} LIMIT 1`,
    )
    .get({ session: sessionId, category: target.kind === 'question' ? 0 : 1, value }) as
    EventRow | undefined
  if (row === undefined) return null
  const briefContext: EventRow[] = []
  if (target.kind === 'brief') {
    const queued = toPersistedEvents([row])[0]?.event
    if (queued?.type === 'message_queued' && queued.messageId !== undefined) {
      const ending = db
        .prepare(
          `SELECT ordinal, payload, created_at FROM events
        INDEXED BY ${CARD_TARGET.index} WHERE ${lookup} AND ordinal > @anchor
        ORDER BY ordinal LIMIT 1`,
        )
        .get({
          session: sessionId,
          category: 4,
          value: queued.messageId,
          anchor: row.ordinal,
        }) as EventRow | undefined
      if (ending !== undefined) {
        const event = toPersistedEvents([ending])[0]?.event
        if (event?.type === 'message_unqueued' && event.reason === 'sent') {
          const delivered = db
            .prepare(
              `SELECT ordinal, payload, created_at FROM events
            INDEXED BY events_kind_owner_idx WHERE ${scope}
            AND type = 'user_turn' AND ordinal > @after ORDER BY ordinal LIMIT 1`,
            )
            .get({ session: sessionId, after: ending.ordinal }) as EventRow | undefined
          const turn =
            delivered === undefined ? undefined : toPersistedEvents([delivered])[0]?.event
          if (
            turn?.type !== 'user_turn' ||
            !theMessagesOf(turn).some((part) => part.label === target.label)
          )
            throw new Error('The delivered brief could not be read.')
          row = delivered!
        } else {
          briefContext.push(ending)
        }
      }
    }
  }
  const params = { session: sessionId, anchor: row.ordinal }
  const eventEnd = db
    .prepare(
      `SELECT ordinal FROM events WHERE ${scope} AND ordinal >= @anchor
    ORDER BY ordinal LIMIT 1 OFFSET ${HISTORY_WINDOW_MAX_EVENTS / 2}`,
    )
    .get(params) as { ordinal: number } | undefined
  const end = db
    .prepare(`SELECT max(ordinal) AS ordinal FROM events WHERE ${scope}`)
    .get({ session: sessionId }) as { ordinal: number }
  const ceiling = eventEnd?.ordinal ?? end.ordinal + 1
  // No following turn start can make the ordinary backward page cut skip the anchor.
  const turnEnd = db
    .prepare(
      `SELECT ordinal FROM events INDEXED BY events_session_ordinal_uq
    WHERE ${scope} AND type = 'user_turn' AND ordinal > @anchor AND ordinal < @ceiling
    ORDER BY ordinal LIMIT 1`,
    )
    .get({ ...params, ceiling }) as { ordinal: number } | undefined
  const before = Math.min(ceiling, turnEnd?.ordinal ?? ceiling)
  if (target.kind === 'brief') return { ordinal: row.ordinal, before, requestContext: briefContext }
  const latest = db.prepare(`SELECT ordinal, payload, created_at FROM events
    INDEXED BY ${CARD_TARGET.index} WHERE ${lookup} AND ordinal >= @anchor
    ORDER BY ordinal DESC LIMIT 1`)
  const requestContext = [2, 3].flatMap((category) => {
    const found = latest.get({ ...params, category, value }) as EventRow | undefined
    return found === undefined ? [] : [found]
  })
  return { ordinal: row.ordinal, before, requestContext }
}
