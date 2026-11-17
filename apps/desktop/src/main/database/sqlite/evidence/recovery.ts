import type { RecoveryDatabaseEvidence, VerifyCopy } from '../../contracts'
import { freeBytesOn } from '../../../archive/native-io'
import { nodeFs, type RecoveryFs } from '../../../recovery/files'
import { CheckpointFailed, checkFreeSpace } from '../../../recovery/checkpoint-space'
import * as facts from './database-facts'

interface RecoveryDependencies {
  readonly fs?: RecoveryFs
  readonly freeBytes?: (path: string) => number | null
  readonly verifyCopy: VerifyCopy
}

/** Binds recovery's existing filesystem and worker verifier inside module composition. */
export function createSqliteRecoveryEvidence(deps: RecoveryDependencies): RecoveryDatabaseEvidence {
  const fs = deps.fs ?? nodeFs
  const freeBytes = deps.freeBytes ?? freeBytesOn
  return {
    migrationsOf: (file, options = {}) =>
      facts.migrationsOf(file, { ...options, fs, freeBytes }),
    buildLineage: (folder) => facts.buildLineage(folder, fs),
    inRollbackMode: (file) => facts.inRollbackMode(file, fs),
    prepareDatabaseSnapshot: (file, options) =>
      facts.prepareDatabaseSnapshot(file, {
        fs,
        signal: options.signal,
        expectedMigrations: options.expectedMigrations,
        beforeWrite: (bytes) => checkFreeSpace(options.userData, bytes, freeBytes),
        verifySource: options.verifySource
          ? async () => {
              const checked = await deps.verifyCopy(file, true)
              if (checked.kind === 'damaged')
                throw new CheckpointFailed(
                  `The live database did not pass SQLite's own check (${checked.check}).`,
                  false,
                )
              if (checked.kind === 'failed') throw new Error(checked.message)
            }
          : undefined,
      }),
  }
}
