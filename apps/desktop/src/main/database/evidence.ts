import type { RecoveryHistory } from './contracts'
import { createSqliteRecoveryHistory } from './sqlite/evidence/history-reader'

export type { RecoveryHistory } from './contracts'

export function createHistoryReader(file: string): RecoveryHistory {
  return createSqliteRecoveryHistory(file)
}

import type { CopyCheck, MigrationsRead, BuildMigration } from './contracts'
import * as facts from './sqlite/evidence/database-facts'
import { checkTheCopy as checkSqliteCopy } from './sqlite/evidence/copy-check'

export { readCodexDiscovery, codexRolloutPath, codexRolloutsOf } from './sqlite/evidence/codex'
export {
  hasPendingMigrations,
  isTheBuildsMigration,
  isLineagePrefix,
  lineageFit,
  sameMigrations,
} from './sqlite/evidence/database-facts'

export async function checkTheCopy(copy: string, holdMs = 0, readonly = false): Promise<CopyCheck> {
  return checkSqliteCopy(copy, holdMs, readonly)
}

export async function migrationsOf(
  file: string,
  options: { readonly userData?: string } = {},
): Promise<MigrationsRead> {
  return facts.migrationsOf(file, options)
}

export async function buildLineage(migrationsFolder: string): Promise<readonly BuildMigration[]> {
  return facts.buildLineage(migrationsFolder)
}
