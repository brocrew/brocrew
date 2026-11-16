import type { Provider } from '@brobot2/shared'
import type { AppDatabase, AppStatement } from '../../../db/connection'
import type { SessionStore } from '../../../db/session-store'
import type { ModelAndEffort } from '../../../../shared/model-choice-contracts'
import { sameModel } from '../../../../shared/model-choice'

function parseStrings(stored: string | null): readonly string[] {
  if (stored === null) return []
  try {
    const raw: unknown = JSON.parse(stored)
    return Array.isArray(raw)
      ? raw.filter((one): one is string => typeof one === 'string' && one.trim() !== '')
      : []
  } catch {
    return []
  }
}

export function createSqliteProviderSettings(
  db: AppDatabase,
  blankToNull: (value: string | null | undefined) => string | null,
): Pick<
  SessionStore,
  | 'handAddedModels'
  | 'addHandAddedModel'
  | 'deleteHandAddedModel'
  | 'lastPicked'
  | 'hasSealedApiKey'
  | 'forgetSealedApiKey'
  | 'aPersonPicked'
> {
  let modelListStatements: { read: AppStatement; write: AppStatement } | null = null
  const modelListSql = (): NonNullable<typeof modelListStatements> =>
    (modelListStatements ??= {
      read: db.prepare(
        `SELECT hand_added, last_model, last_effort FROM provider_model_setting WHERE provider = ?`,
      ),
      write: db.prepare(
        `INSERT INTO provider_model_setting (provider, hand_added, last_model, last_effort, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (provider) DO UPDATE SET
           hand_added = excluded.hand_added, last_model = excluded.last_model,
           last_effort = excluded.last_effort, updated_at = excluded.updated_at`,
      ),
    })
  interface APersonsList {
    readonly handAdded: readonly string[]
    readonly lastPicked: ModelAndEffort | null
  }
  const modelListOf = (provider: Provider): APersonsList => {
    const row = modelListSql().read.get(provider) as
      | {
          hand_added: string | null
          last_model: string | null
          last_effort: string | null
        }
      | undefined
    if (row === undefined) return { handAdded: [], lastPicked: null }
    const lastModel = blankToNull(row.last_model)
    return {
      handAdded: parseStrings(row.hand_added),
      lastPicked:
        lastModel === null ? null : { model: lastModel, effort: blankToNull(row.last_effort) },
    }
  }
  const writeTheList = db.transaction(
    (
      provider: Provider,
      change: (held: APersonsList) => APersonsList,
      at: number,
    ): APersonsList => {
      const next = change(modelListOf(provider))
      modelListSql().write.run(
        provider,
        next.handAdded.length === 0 ? null : JSON.stringify(next.handAdded),
        next.lastPicked?.model ?? null,
        next.lastPicked?.effort ?? null,
        at,
      )
      return next
    },
  )
  return {
    handAddedModels(provider) {
      return modelListOf(provider).handAdded
    },
    addHandAddedModel(provider, model, at) {
      return writeTheList(
        provider,
        (held) => ({
          ...held,
          handAdded: held.handAdded.some((one) => sameModel(one, model))
            ? held.handAdded
            : [...held.handAdded, model],
        }),
        at,
      ).handAdded
    },
    deleteHandAddedModel(provider, model, at) {
      return writeTheList(
        provider,
        (held) => ({ ...held, handAdded: held.handAdded.filter((one) => one !== model) }),
        at,
      ).handAdded
    },
    lastPicked(provider) {
      return modelListOf(provider).lastPicked
    },
    hasSealedApiKey(provider) {
      return (
        db.prepare('SELECT 1 FROM provider_api_key WHERE provider = ?').get(provider) !== undefined
      )
    },
    forgetSealedApiKey(provider) {
      db.prepare('DELETE FROM provider_api_key WHERE provider = ?').run(provider)
    },
    aPersonPicked(provider, pair, at) {
      writeTheList(provider, (held) => ({ ...held, lastPicked: pair }), at)
    },
  }
}
