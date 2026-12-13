import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../../db/connection'
import type { LaunchEffortReader, ModelLinkLogger } from '../../session-models'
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
  const withoutModel = db.prepare<[], { id: string; provider: Provider }>(
    'SELECT id, provider FROM provider_session WHERE model IS NULL',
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
  const linkLaunchModel = db.prepare(
    `UPDATE provider_session SET model = ?, reasoning_effort = COALESCE(?, reasoning_effort)
       WHERE id = ? AND model IS NULL`,
  )
  const modelsWereLinked = () =>
    Number(db.pragma('user_version', { simple: true })) >= MODELS_LINKED_VERSION
  const linkModelsOnce = db.transaction(
    (readLaunchEffort: LaunchEffortReader, logProgress: ModelLinkLogger) => {
      if (modelsWereLinked()) return
      const startedAt = performance.now()
      logProgress('conversation model link: started')
      // The provider's last report can reflect a model change after launch.
      const fromReports = linkReportedModels.run().changes
      const pending = withoutModel.all()
      let fromLaunches = 0
      for (const { id, provider } of pending) {
        const launch = newestNamedLaunch.get({ session: id })
        if (launch === undefined) continue
        const effort =
          launch.settings === null ? null : readLaunchEffort(provider, JSON.parse(launch.settings))
        fromLaunches += linkLaunchModel.run(launch.model, effort, id).changes
      }
      db.pragma(`user_version = ${MODELS_LINKED_VERSION}`)
      return { startedAt, fromReports, fromLaunches, leftUnnamed: pending.length - fromLaunches }
    },
  )
  const readWhatItRunsOn = db.prepare(
    `SELECT model, reasoning_effort, model_or_effort_set_by_a_person_at, reported_model, reported_effort
       FROM provider_session WHERE id = ?`,
  )
  return {
    linkUnrecordedModels(readLaunchEffort, logProgress) {
      const linked = modelsWereLinked()
        ? undefined
        : linkModelsOnce.immediate(readLaunchEffort, logProgress)
      if (linked === undefined) {
        logProgress('conversation model link: already done, skipped')
        return
      }
      const { startedAt, fromReports, fromLaunches, leftUnnamed } = linked
      const elapsedMs = Math.round(performance.now() - startedAt)
      logProgress(
        `conversation model link: finished, linked ${fromReports} from provider reports, ` +
          `${fromLaunches} from launch records, ${leftUnnamed} left unnamed, in ${elapsedMs} ms`,
      )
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
