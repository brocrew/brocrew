import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../../db/connection'
import { agentIdentityRowId, foldProfileName } from './identity'
import {
  parseProvider,
  parseModelChoice,
  modelChoiceWritten,
} from '../../../db/session-store-parts/model-choice-storage'
import { NONE_STARTED, type StartedOn } from '../../../../shared/agent-roster'
import type { createSqliteIdentityStatements, IdentityRow } from './identity-statements'
import type { IdentityPreferencesStore } from './store-operations'

export function createSqliteIdentityPreferences(
  db: AppDatabase,
  spawnSql: ReturnType<typeof createSqliteIdentityStatements>,
  blankToNull: (value: string | null | undefined) => string | null,
): IdentityPreferencesStore {
  const setAgentProviderTx = db.transaction(
    (profileSlug: string, provider: Provider | null): boolean => {
      const rowId = agentIdentityRowId(profileSlug)
      if (spawnSql().writeProvider.run(provider, rowId).changes === 0) return false
      if (provider === null) return true
      const held = spawnSql().readModelChoice.get(foldProfileName(profileSlug)) as
        { model_choice: string | null } | undefined
      const choice = held === undefined ? null : parseModelChoice(held.model_choice)
      if (choice !== null && choice.provider !== provider) {
        spawnSql().writeModelChoice.run(null, rowId)
      }
      return true
    },
  )

  const saveProviderIfNoneIsSavedTx = db.transaction(
    (profileSlug: string, provider: Provider): boolean => {
      const row = spawnSql().identityBySlug.get(foldProfileName(profileSlug)) as
        IdentityRow | undefined
      if (row === undefined || parseProvider(row.provider) !== null) return false
      return spawnSql().writeProvider.run(provider, row.id).changes > 0
    },
  )

  return {
    providerOf(profileSlug) {
      const row = spawnSql().identityBySlug.get(foldProfileName(profileSlug)) as
        IdentityRow | undefined
      return row === undefined ? null : parseProvider(row.provider)
    },

    startedOnOf(profileSlug) {
      const rows = spawnSql().startedOnOf.all(agentIdentityRowId(profileSlug)) as {
        provider: string
        started: number
      }[]
      return rows.reduce<StartedOn>((on, row) => {
        const provider = parseProvider(row.provider)
        return provider === null ? on : { ...on, [provider]: on[provider] + row.started }
      }, NONE_STARTED)
    },

    saveProviderIfNoneIsSaved(profileSlug, provider) {
      return saveProviderIfNoneIsSavedTx(profileSlug, provider)
    },

    setAgentProvider(profileSlug, provider) {
      return setAgentProviderTx(profileSlug, provider)
    },

    setAgentDisplayName(profileSlug, displayName) {
      return (
        spawnSql().writeDisplayName.run(blankToNull(displayName), agentIdentityRowId(profileSlug))
          .changes > 0
      )
    },

    modelChoiceOf(profileSlug) {
      const row = spawnSql().readModelChoice.get(foldProfileName(profileSlug)) as
        { model_choice: string | null } | undefined
      return row === undefined ? null : parseModelChoice(row.model_choice)
    },

    setModelChoice(profileSlug, choice) {
      return (
        spawnSql().writeModelChoice.run(modelChoiceWritten(choice), agentIdentityRowId(profileSlug))
          .changes > 0
      )
    },
  }
}
