import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../../db/connection'
import type { LaunchEffortReader, UnrecordedLaunch } from '../../session-models'
import type { SessionModelsStore } from './store-operations'

// The workspace's application data version, independent of its Drizzle schema migrations.
const MODELS_LINKED_VERSION = 1

export function createSqliteSessionModels(db: AppDatabase, now: () => number): SessionModelsStore {
  const writeModel = db.prepare(
    `UPDATE provider_session SET model = ?, connection_id = COALESCE(?, connection_id), updated_at = ? WHERE id = ?`,
  )
  const writeReasoningEffort = db.prepare(
    `UPDATE provider_session SET reasoning_effort = ?, updated_at = ? WHERE id = ?`,
  )
  const writeSetByAPerson = db.prepare(
    `UPDATE provider_session SET model_or_effort_set_by_a_person_at = ?, updated_at = ? WHERE id = ?`,
  )
  const writeReported = db.prepare(
    `UPDATE provider_session SET reported_model = ?, reported_effort = ? WHERE id = ?`,
  )
  const linkReportedModels = db.prepare(
    `UPDATE provider_session
       SET model = reported_model, reasoning_effort = COALESCE(reported_effort, reasoning_effort)
       WHERE model IS NULL AND trim(reported_model) <> ''`,
  )
  const countWithoutModel = db.prepare<[], { count: number }>(
    'SELECT count(*) AS count FROM provider_session WHERE model IS NULL',
  )
  const linkLaunchModel = db.prepare(
    `UPDATE provider_session SET model = ?, reasoning_effort = COALESCE(?, reasoning_effort)
       WHERE id = ? AND model IS NULL`,
  )
  const modelsWereLinked = () =>
    Number(db.pragma('user_version', { simple: true })) >= MODELS_LINKED_VERSION
  // Only this transaction writes, from what the launch read found, so nothing is recorded until
  // that read has finished.
  const linkModelsOnce = db.transaction(
    (launches: readonly UnrecordedLaunch[], readLaunchEffort: LaunchEffortReader) => {
      if (modelsWereLinked()) return undefined
      // The provider's last report can reflect a model change after launch.
      const fromReports = linkReportedModels.run().changes
      const pending = countWithoutModel.get()?.count ?? 0
      let fromLaunches = 0
      for (const { id, provider, model, settings } of launches) {
        const effort = settings === null ? null : readLaunchEffort(provider, JSON.parse(settings))
        fromLaunches += linkLaunchModel.run(model, effort, id).changes
      }
      db.pragma(`user_version = ${MODELS_LINKED_VERSION}`)
      return { fromReports, fromLaunches, leftUnnamed: pending - fromLaunches }
    },
  )
  const readWhatItRunsOn = db.prepare(
    `SELECT model, reasoning_effort, model_or_effort_set_by_a_person_at, reported_model, reported_effort
       FROM provider_session WHERE id = ?`,
  )
  return {
    modelsWereLinked,
    unrecordedLaunches: () => readUnrecordedLaunches(db),
    linkUnrecordedModels(launches, readLaunchEffort) {
      return linkModelsOnce.immediate(launches, readLaunchEffort)
    },
    setModel(sessionId, model, connectionId) {
      writeModel.run(model, connectionId ?? null, now(), sessionId)
    },
    setReasoningEffort(sessionId, effort) {
      writeReasoningEffort.run(effort, now(), sessionId)
    },
    aPersonSetItsModelOrEffort(sessionId, at) {
      writeSetByAPerson.run(at, now(), sessionId)
    },
    setReportedModel(sessionId, model, effort) {
      writeReported.run(model, effort, sessionId)
    },
    whatItRunsOn(sessionId) {
      const row = readWhatItRunsOn.get(sessionId) as
        | {
            model: string | null
            reasoning_effort: string | null
            model_or_effort_set_by_a_person_at: number | null
            reported_model: string | null
            reported_effort: string | null
          }
        | undefined
      return row === undefined
        ? null
        : {
            model: row.model,
            reasoningEffort: row.reasoning_effort,
            aPersonChoseItAt: row.model_or_effort_set_by_a_person_at,
            reportedModel: row.reported_model,
            reportedEffort: row.reported_effort,
          }
    },
  }
}

/**
 * The newest named launch of each conversation with no model and no provider report, read from its
 * ledger. This is the slow read of the link: it takes a connection of its own off the main thread.
 */
export function readUnrecordedLaunches(
  db: AppDatabase,
  stopped = (): boolean => false,
): UnrecordedLaunch[] {
  const withoutModel = db.prepare<[], { id: string; provider: Provider }>(
    `SELECT id, provider FROM provider_session
       WHERE model IS NULL AND COALESCE(trim(reported_model), '') = ''`,
  )
  // A reopen can keep its predecessor's prompt while recording its own launch settings.
  const newestNamedLaunch = db.prepare<
    [{ session: string }],
    { model: string; settings: string | null }
  >(
    `SELECT json_extract(start, '$.promptStart.model') AS model, settings
       FROM (
         SELECT launch.ordinal, COALESCE(prompt.payload, launch.payload) AS start,
                CASE WHEN json_valid(launch.payload) THEN launch.payload -> '$.given.settings' END AS settings
           FROM events AS launch INDEXED BY events_kind_owner_idx
           LEFT JOIN events AS prompt INDEXED BY events_kind_owner_idx
             ON prompt.type = 'launched' AND prompt.session_id = launch.session_id
             AND prompt.generation = launch.generation AND prompt.ordinal < launch.ordinal
             AND prompt.ordinal = CASE WHEN json_valid(launch.payload) THEN
               CASE WHEN json_type(launch.payload, '$.promptStart.from') = 'integer'
                    THEN json_extract(launch.payload, '$.promptStart.from') END
             END
          WHERE launch.type = 'launched' AND launch.session_id = @session
            AND launch.generation = COALESCE(
              (SELECT active FROM derived_generation WHERE session_id = @session), 0)
       )
       WHERE CASE WHEN json_valid(start) THEN json_type(start, '$.promptStart.model') = 'text'
         AND trim(model) <> '' END
       ORDER BY ordinal DESC LIMIT 1`,
  )
  const launches: UnrecordedLaunch[] = []
  for (const { id, provider } of withoutModel.all()) {
    if (stopped()) throw new Error('the read was asked to stop')
    const launch = newestNamedLaunch.get({ session: id })
    if (launch !== undefined) launches.push({ id, provider, ...launch })
  }
  return launches
}
