import { createSqliteRecoveryEvidence } from '../../src/main/database/sqlite/evidence/recovery'
import type { RecoveryDatabaseEvidence, VerifyCopy } from '../../src/main/database/contracts'
import type { MakeCheckpointOptions } from '../../src/main/recovery/checkpoint'
import type { CoordinatorDeps, RecoveryTestOptions } from '../../src/main/recovery/coordinator'
import type { RestoreOptions } from '../../src/main/recovery/restore'
import type { RecoveryFs } from '../../src/main/recovery/files'
import { checkTheCopy } from '../../src/main/database/sqlite/evidence/copy-check'

/**
 * A recovery copy's check, run in the test's own thread: the same check the app's worker runs, for
 * tests about what a checkpoint does with its answer rather than where it is run.
 */
export const checkTheCopyHere: VerifyCopy = (copy, readonly) =>
  Promise.resolve(checkTheCopy(copy, 0, readonly))

/** Bind the final fixture options, including its fault-injected dependencies. */
export function withRecoveryDatabase<
  const T extends {
    readonly fs?: RecoveryFs
    readonly freeBytes?: (path: string) => number | null
    readonly verifyCopy: VerifyCopy
  } & (
    | Omit<MakeCheckpointOptions, 'database'>
    | Omit<RestoreOptions, 'database'>
    | Omit<CoordinatorDeps, 'database'>
    | Omit<RecoveryTestOptions, 'database'>
  ),
>(options: T): Omit<T, 'database'> & { readonly database: RecoveryDatabaseEvidence } {
  return {
    ...options,
    database: createSqliteRecoveryEvidence({
      fs: options.fs,
      freeBytes: options.freeBytes,
      verifyCopy: options.verifyCopy,
    }),
  }
}
