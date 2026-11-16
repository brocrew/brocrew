import type { AppDatabase } from '../../../db/connection'
import type { SessionCatalogue } from '../../ledger'
import { createSessionCatalogueRead } from './catalogue-read'

export function createSqliteCatalogueRead(db: AppDatabase) {
  const SESSION_COLUMNS = `provider_session.id AS id, provider, external_ref, cwd, status, approval_mode, profile_id, reasoning_effort, model, plan_mode, plan_ended_at, model_or_effort_set_by_a_person_at, reported_model, reported_effort, adopted_at, restored_at, child_descent, provider_session.created_at AS created_at, provider_session.updated_at AS updated_at`
  const HAS_EVENTS_COLUMN = `EXISTS (SELECT 1 FROM events
                                       WHERE events.session_id = provider_session.id
                                         AND events.generation = coalesce(g.active, 0)) AS has_events`
  const GENERATION_COLUMNS = `${HAS_EVENTS_COLUMN},
            g.normalizer_version AS normalizer_version,
            g.building AS building,
            g.failure AS failure`
  const GENERATION_JOIN = `LEFT JOIN derived_generation g ON g.session_id = provider_session.id`
  const LAST_ENDING_COLUMN = `(SELECT t.end_reason FROM turn t
                                WHERE t.session_id = provider_session.id
                                  AND t.generation = coalesce(g.active, 0)
                                  AND t.closed_at IS NOT NULL
                                ORDER BY t.ordinal DESC LIMIT 1) AS last_end_reason`
  const selectAll = db.prepare(
    `SELECT ${SESSION_COLUMNS}, ${GENERATION_COLUMNS}, ${LAST_ENDING_COLUMN}
       FROM provider_session ${GENERATION_JOIN}
      ORDER BY provider_session.updated_at DESC`,
  )
  const selectOne = db.prepare(
    `SELECT ${SESSION_COLUMNS}, ${GENERATION_COLUMNS}, ${LAST_ENDING_COLUMN}
       FROM provider_session ${GENERATION_JOIN} WHERE provider_session.id = ?`,
  )
  return {
    ...createSessionCatalogueRead(selectAll, selectOne),
    hasSession(sessionId: string): boolean {
      return selectOne.get(sessionId) !== undefined
    },
  }
}

export function createSqliteCatalogue(db: AppDatabase): SessionCatalogue {
  return asyncCatalogue(createSqliteCatalogueRead(db))
}

export function asyncCatalogue(
  read: ReturnType<typeof createSessionCatalogueRead>,
): SessionCatalogue {
  return {
    async find(sessionId) {
      return read.find(sessionId)
    },
    async findLive(sessionId) {
      return read.findLive(sessionId)
    },
    async resumable() {
      return read.resumable()
    },
    async unresumable() {
      return read.unresumable()
    },
    async recorded() {
      return read.recorded()
    },
    async recordedOne(sessionId) {
      return read.recordedOne(sessionId)
    },
  }
}
