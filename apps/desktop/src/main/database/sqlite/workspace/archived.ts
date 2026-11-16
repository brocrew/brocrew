import { join } from 'node:path'
import type { AppDatabase } from '../../../db/connection'
import type { ArchivedStorage } from '../../workspace'
import { importSideFile, objectIn } from './side-file-import'

export const ARCHIVED_FILE = 'archived.json'

const INSERT =
  'INSERT OR IGNORE INTO archived_conversation (conversation_id, archived_at) VALUES (?, ?)'

/** The existing host cache hydrates once, then changes only after an acknowledged write. */
export function createSqliteArchivedConversations(database: AppDatabase): ArchivedStorage {
  const all = database.prepare(
    'SELECT conversation_id AS id, archived_at AS at FROM archived_conversation',
  )
  const insert = database.prepare(INSERT)
  const remove = database.prepare('DELETE FROM archived_conversation WHERE conversation_id = ?')
  const add = database.transaction((ids: readonly string[], at: number) => {
    for (const id of ids) insert.run(id, at)
  })
  const drop = database.transaction((ids: readonly string[]) => {
    for (const id of ids) remove.run(id)
  })
  return {
    async read() {
      const rows = all.all() as { id: string; at: number }[]
      return new Map(rows.map(({ id, at }) => [id, at]))
    },
    async add(ids, at) {
      add(ids, at)
    },
    async remove(ids) {
      drop(ids)
    },
  }
}

/** Imports `archived.json` (`{version, archived: {id: {at}}}`) from `userData`, once. */
export async function importArchivedFile(database: AppDatabase, userData: string): Promise<void> {
  importSideFile(database, join(userData, ARCHIVED_FILE), (said) => {
    const insert = database.prepare(INSERT)
    for (const [id, entry] of Object.entries(objectIn(objectIn(said)['archived']))) {
      const at = objectIn(entry)['at']
      if (typeof at === 'number' && Number.isFinite(at)) insert.run(id, at)
    }
  })
}
