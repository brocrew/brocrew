import type { AppDatabase, AppStatement } from '../../../db/connection'

export function createSqliteMcpStatements(db: AppDatabase) {
  let externalMcpStatements: {
    listServers: AppStatement
    serverByName: AppStatement
    serverById: AppStatement
    insertServer: AppStatement
    deleteServer: AppStatement
    grantsOf: AppStatement
    serversUsableBy: AppStatement
    insertGrant: AppStatement
    clearGrantsOf: AppStatement
  } | null = null
  const externalMcpSql = (): NonNullable<typeof externalMcpStatements> =>
    (externalMcpStatements ??= {
      listServers: db.prepare(
        `SELECT id, name, url, registered_at, reach FROM external_mcp_server ORDER BY registered_at, name`,
      ),
      serverByName: db.prepare(
        `SELECT id, name, url, registered_at, reach FROM external_mcp_server WHERE name = ?`,
      ),
      serverById: db.prepare(
        `SELECT id, name, url, registered_at, reach FROM external_mcp_server WHERE id = ?`,
      ),
      insertServer: db.prepare(
        `INSERT OR IGNORE INTO external_mcp_server (id, name, url, registered_at, reach)
         VALUES (?, ?, ?, ?, ?)`,
      ),
      deleteServer: db.prepare(`DELETE FROM external_mcp_server WHERE id = ?`),
      /** Which servers one identity is granted, as ids — what a surface ticks its boxes from. */
      grantsOf: db.prepare(
        `SELECT server_id FROM external_mcp_server_grant WHERE identity_id = ? ORDER BY server_id`,
      ),
      serversUsableBy: db.prepare(
        `SELECT s.id, s.name, s.url, s.registered_at, s.reach
           FROM external_mcp_server s
          WHERE s.reach = 'everyone'
             OR EXISTS (SELECT 1 FROM external_mcp_server_grant g
                         WHERE g.server_id = s.id AND g.identity_id = ?)
          ORDER BY s.registered_at, s.name`,
      ),
      insertGrant: db.prepare(
        `INSERT OR IGNORE INTO external_mcp_server_grant (id, identity_id, server_id, granted_at)
         VALUES (?, ?, ?, ?)`,
      ),
      clearGrantsOf: db.prepare(`DELETE FROM external_mcp_server_grant WHERE identity_id = ?`),
    })

  return externalMcpSql
}
