import Database from 'better-sqlite3'
import type { AppDatabase } from '../../../db/connection'

export interface ConnectionRow {
  id: string
  provider: string
  name: string
  description: string | null
  auth_method: string
  credential_source: string
  base_url: string | null
  enabled: number
  contract_version: number
}

/** The `provider_connection` row with this id, as stored. */
export function connectionRowOf(db: AppDatabase, id: string): ConnectionRow | undefined {
  return db
    .prepare(
      `SELECT id, provider, name, description, auth_method, credential_source, base_url, enabled, contract_version
     FROM provider_connection WHERE id = ?`,
    )
    .get(id) as ConnectionRow | undefined
}

/** The id of the row with this id, or else of the provider's row with this name in any case. */
export function connectionIdNamed(
  db: AppDatabase,
  provider: string,
  idOrName: string,
): string | undefined {
  const row = db
    .prepare(
      `SELECT id FROM provider_connection
       WHERE id = ? OR (provider = ? AND name = ? COLLATE NOCASE)
       ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1`,
    )
    .get(idOrName, provider, idOrName, idOrName) as { id: string } | undefined
  return row?.id
}

/** Store a row's name and description. */
export function nameConnectionRow(
  db: AppDatabase,
  row: { readonly id: string; readonly provider: string },
  name: string,
  description: string | null,
): boolean {
  try {
    db.prepare(
      'UPDATE provider_connection SET name = ?, description = ? WHERE id = ? AND provider = ?',
    ).run(name, description, row.id, row.provider)
    return true
  } catch (error) {
    if (error instanceof Database.SqliteError && error.code === 'SQLITE_CONSTRAINT_UNIQUE')
      return false
    throw error
  }
}
