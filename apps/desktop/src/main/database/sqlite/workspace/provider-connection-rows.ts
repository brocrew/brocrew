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
  ssh_host: string | null
  enabled: number
  contract_version: number
}

/** The `provider_connection` row with this id, as stored. */
export function connectionRowOf(db: AppDatabase, id: string): ConnectionRow | undefined {
  return db
    .prepare(
      `SELECT id, provider, name, description, auth_method, credential_source, base_url, ssh_host, enabled, contract_version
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

/** Store a row's name and description; `false` when the provider already has one by this name. */
export function nameConnectionRow(
  db: AppDatabase,
  row: { readonly id: string; readonly provider: string },
  name: string,
  description: string | null,
  baseUrl?: string,
  sshHost?: string,
): boolean {
  return unlessTheNameIsTaken(() =>
    db
      .prepare(
        `UPDATE provider_connection SET name = ?, description = ?, base_url = COALESCE(?, base_url),
            ssh_host = COALESCE(?, ssh_host)
          WHERE id = ? AND provider = ?`,
      )
      .run(name, description, baseUrl ?? null, sshHost ?? null, row.id, row.provider),
  )
}

/** The enabled rows, a provider's or all: the built-in rows, then each as it was added. */
export function enabledConnectionRows(db: AppDatabase, provider?: string): ConnectionRow[] {
  return db
    .prepare(
      `SELECT id, provider, name, description, auth_method, credential_source, base_url, ssh_host, enabled, contract_version
       FROM provider_connection
       WHERE enabled = 1 AND (provider = @provider OR @provider IS NULL)
       ORDER BY id NOT IN (provider || ':sign-in', provider || ':api-key'),
         id <> provider || ':sign-in', rowid`,
    )
    .all({ provider: provider ?? null }) as ConnectionRow[]
}

/** Store a new row; `false` when the provider already has one by this name. */
export function insertConnectionRow(
  db: AppDatabase,
  row: Omit<ConnectionRow, 'ssh_host'> & { ssh_host?: string | null },
): boolean {
  return unlessTheNameIsTaken(() =>
    db
      .prepare(
        `INSERT INTO provider_connection
           (id, provider, name, description, auth_method, credential_source, base_url, ssh_host, enabled, contract_version)
         VALUES (@id, @provider, @name, @description, @auth_method, @credential_source, @base_url, @ssh_host, @enabled, @contract_version)`,
      )
      .run({ ssh_host: null, ...row }),
  )
}

/** Whether a conversation or an agent records this connection. */
export function connectionIsRecorded(db: AppDatabase, id: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM provider_session WHERE connection_id = @id
         UNION ALL SELECT 1 FROM agent_identity WHERE connection_id = @id LIMIT 1`,
      )
      .get({ id }) !== undefined
  )
}

/** Move what conversations and agents record from one connection to another. */
export function moveConnectionRecords(db: AppDatabase, from: string, to: string): void {
  for (const table of ['provider_session', 'agent_identity'])
    db.prepare(`UPDATE ${table} SET connection_id = @to WHERE connection_id = @from`).run({
      from,
      to,
    })
}

export function deleteConnectionRow(db: AppDatabase, id: string): void {
  db.prepare('DELETE FROM provider_connection WHERE id = ?').run(id)
}

/** The provider's removed row that ran on this SSH host, the last added first. */
export function removedServerRow(
  db: AppDatabase,
  provider: string,
  sshHost: string,
): { readonly id: string } | undefined {
  return db
    .prepare(
      `SELECT id FROM provider_connection
       WHERE provider = ? AND ssh_host = ? AND enabled = 0 ORDER BY rowid DESC LIMIT 1`,
    )
    .get(provider, sshHost) as { id: string } | undefined
}

/** The SSH hosts of the provider's removed servers, the last added first. */
export function removedServerHosts(db: AppDatabase, provider: string): string[] {
  return (
    db
      .prepare(
        `SELECT ssh_host FROM provider_connection
         WHERE provider = ? AND ssh_host IS NOT NULL AND enabled = 0
         GROUP BY ssh_host ORDER BY max(rowid) DESC`,
      )
      .all(provider) as { ssh_host: string }[]
  ).map((row) => row.ssh_host)
}

/** Enable a removed row under a name; `false` when the provider already has one by this name. */
export function enableConnectionRow(db: AppDatabase, id: string, name: string): boolean {
  return unlessTheNameIsTaken(() =>
    db.prepare('UPDATE provider_connection SET name = ?, enabled = 1 WHERE id = ?').run(name, id),
  )
}

/** Disable a row under a new name; `false` when the provider already has one by this name. */
export function disableConnectionRow(db: AppDatabase, id: string, name: string): boolean {
  return unlessTheNameIsTaken(() =>
    db.prepare('UPDATE provider_connection SET name = ?, enabled = 0 WHERE id = ?').run(name, id),
  )
}

function unlessTheNameIsTaken(write: () => unknown): boolean {
  try {
    write()
    return true
  } catch (error) {
    if (error instanceof Database.SqliteError && error.code === 'SQLITE_CONSTRAINT_UNIQUE')
      return false
    throw error
  }
}
