import { createProfileExecutionOwner, type ProfileOwnerStore } from './profile-execution-owner'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { AppDatabase } from '../lifecycle/connection'
import { NO_PROFILE_EXECUTION, PROFILE_EXECUTION_FILE } from '../../../profile-execution-file'
import type { KeptProfileExecution, ProfileExecution, ProfileExecutionRead, ProfileExecutionKept } from '../../workspace'
import { importSideFile, objectIn } from './side-file-import'

const PROFILE_EXECUTION_VERSIONS = [1, 2]

/** What `database` keeps; the graph worker reads it in its own snapshot. */
export function readProfileExecution(database: AppDatabase): ProfileExecutionRead {
  const state = database
    .prepare('SELECT services_off AS off FROM profile_execution_state WHERE id = 1')
    .get() as { off: number } | undefined
  if (state === undefined) return { readable: true, kept: NO_PROFILE_EXECUTION, absent: true }
  const rows = database.prepare('SELECT identity_id AS id, entry FROM profile_execution').all() as {
    id: string
    entry: string
  }[]
  const profiles = Object.fromEntries(
    rows.map(({ id, entry }) => [id, JSON.parse(entry) as ProfileExecution]),
  )
  return { readable: true, kept: state.off === 1 ? { servicesOff: true, profiles } : { profiles } }
}

/**
 * What the host reads: as {@link readProfileExecution}, except that an older build's file still
 * waiting to be imported is unreadable, so every kind is unknown rather than normal.
 */
export function readProfileExecutionIn(
  database: AppDatabase,
  userData: string,
): ProfileExecutionRead {
  const imported =
    database
      .prepare('SELECT 1 FROM imported_side_file WHERE name = ?')
      .get(PROFILE_EXECUTION_FILE) !== undefined
  if (!imported && existsSync(join(userData, PROFILE_EXECUTION_FILE)))
    return { readable: false, why: `${PROFILE_EXECUTION_FILE} could not be imported` }
  return readProfileExecution(database)
}

/** Keep `kept`, replacing what was kept, in one transaction. */
export function writeProfileExecution(
  database: AppDatabase,
  kept: KeptProfileExecution,
): void {
  database.transaction(() => replaceProfileExecution(database, kept))()
}

function replaceProfileExecution(database: AppDatabase, kept: KeptProfileExecution): void {
  database.prepare('DELETE FROM profile_execution').run()
  const insert = database.prepare(
    'INSERT INTO profile_execution (identity_id, entry) VALUES (?, ?)',
  )
  for (const [id, entry] of Object.entries(kept.profiles)) insert.run(id, JSON.stringify(entry))
  database
    .prepare(
      `INSERT INTO profile_execution_state (id, services_off) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET services_off = excluded.services_off`,
    )
    .run(kept.servicesOff === true ? 1 : 0)
}

/** Imports `profile-execution.json` (v1 or v2) from `userData` once, each entry as written. */
export function importProfileExecutionFile(database: AppDatabase, userData: string): void {
  importSideFile(database, join(userData, PROFILE_EXECUTION_FILE), (said) => {
    const whole = objectIn(said)
    if (!PROFILE_EXECUTION_VERSIONS.includes(whole['version'] as number))
      throw new Error('it is not a version this build imports')
    replaceProfileExecution(database, {
      profiles: objectIn(whole['profiles']) as Record<string, ProfileExecution>,
      ...(whole['servicesOff'] === true ? { servicesOff: true } : {}),
    })
  })
}

export function createSqliteProfileExecutionOwner(
  database: AppDatabase,
  userData: string,
  store: ProfileOwnerStore,
): ReturnType<typeof createProfileExecutionOwner> {
  return createProfileExecutionOwner(
    () => readProfileExecutionIn(database, userData),
    (kept) => writeProfileExecution(database, kept),
    store,
  )
}

export function createSqliteProfileExecution(
  database: AppDatabase,
  userData: string,
  store: ProfileOwnerStore,
): ProfileExecutionKept {
  return createSqliteProfileExecutionOwner(database, userData, store).profile
}
