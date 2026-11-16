import { join } from 'node:path'
import { SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared'
import type { SignInChanges } from '../../workspace'
import type { AppDatabase } from '../../../db/connection'
import { importSideFile, objectIn } from './side-file-import'

/** The file older builds kept these moments in, imported once into `sign_in_change`. */
export const SIGN_IN_CHANGES_FILE = 'sign-in-changes.json'

const INSERT = 'INSERT OR REPLACE INTO sign_in_change (provider, changed_at) VALUES (?, ?)'

export function createSqliteSignInChanges(database: AppDatabase): SignInChanges {
  const all = database.prepare('SELECT provider, changed_at AS at FROM sign_in_change')
  const clear = database.prepare('DELETE FROM sign_in_change')
  const insert = database.prepare(INSERT)
  const write = database.transaction((changed: ReadonlyMap<Provider, number>) => {
    clear.run()
    for (const [provider, at] of changed) insert.run(provider, at)
  })
  return {
    read: async () =>
      new Map((all.all() as { provider: Provider; at: number }[]).map((r) => [r.provider, r.at])),
    async write(changed) {
      write(changed)
    },
  }
}

/** Imports `sign-in-changes.json` (`{version, changed: {provider: at}}`) from `userData`, once. */
export async function importSignInChangesFile(database: AppDatabase, userData: string): Promise<void> {
  importSideFile(database, join(userData, SIGN_IN_CHANGES_FILE), (said) => {
    const insert = database.prepare(INSERT)
    const changed = objectIn(objectIn(said)['changed'])
    for (const provider of SUPPORTED_PROVIDERS) {
      const at = changed[provider]
      if (typeof at === 'number' && Number.isFinite(at) && at > 0) insert.run(provider, at)
    }
  })
}
