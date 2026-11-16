import type { AppDatabase } from '../../../db/connection'
import type { SessionStore } from '../../../db/session-store'
import {
  externalMcpGrantRowId,
  externalMcpServerRowId,
  foldExternalMcpReach,
  type ExternalMcpServerRow,
} from '../../../../shared/external-mcp'
import { agentIdentityRowId, foldProfileName } from './identity'
import type { createSqliteIdentityStatements } from './identity-statements'
import { createSqliteMcpStatements } from './mcp-statements'

export function createSqliteMcpServers(
  db: AppDatabase,
  spawnSql: ReturnType<typeof createSqliteIdentityStatements>,
  now: () => number,
) {
  const externalMcpSql = createSqliteMcpStatements(db)
  /** One `external_mcp_server` row as `better-sqlite3` hands it back. */
  type ExternalMcpRow = {
    id: string
    name: string
    url: string
    registered_at: number
    reach: unknown
  }

  const externalMcpFrom = (row: ExternalMcpRow): ExternalMcpServerRow => ({
    id: row.id,
    name: row.name,
    url: row.url,
    registeredAt: row.registered_at,
    reach: foldExternalMcpReach(row.reach),
  })

  /** The server ids one identity holds, by row id — used by the reader and by the save. */
  const grantedServerIds = (identityRowId: string): string[] =>
    (externalMcpSql().grantsOf.all(identityRowId) as { server_id: string }[]).map(
      (row) => row.server_id,
    )

  const operations: Pick<
    SessionStore,
    | 'externalMcpServers'
    | 'registerExternalMcpServer'
    | 'removeExternalMcpServer'
    | 'externalMcpServersFor'
    | 'grantExternalMcpServer'
  > = {
    externalMcpServers() {
      return (externalMcpSql().listServers.all() as ExternalMcpRow[]).map(externalMcpFrom)
    },

    registerExternalMcpServer(said) {
      const name = foldProfileName(said.name)
      const id = externalMcpServerRowId(name)
      const wrote =
        externalMcpSql().insertServer.run(
          id,
          name,
          said.url,
          now(),
          foldExternalMcpReach(said.reach),
        ).changes > 0
      if (!wrote) return null
      const row = externalMcpSql().serverByName.get(name) as ExternalMcpRow | undefined
      return row === undefined ? null : externalMcpFrom(row)
    },

    removeExternalMcpServer(serverId) {
      return externalMcpSql().deleteServer.run(serverId).changes > 0
    },

    externalMcpServersFor(profileSlug) {
      return (
        externalMcpSql().serversUsableBy.all(agentIdentityRowId(profileSlug)) as ExternalMcpRow[]
      ).map(externalMcpFrom)
    },

    grantExternalMcpServer(serverName, profileSlugs) {
      return db.transaction(() => {
        const server = externalMcpSql().serverByName.get(foldProfileName(serverName)) as
          ExternalMcpRow | undefined
        if (server === undefined) return null
        const granted: string[] = []
        const missing: string[] = []
        const at = now()
        for (const slug of new Set(profileSlugs.map((one) => foldProfileName(one)))) {
          if (spawnSql().identityBySlug.get(slug) === undefined) {
            missing.push(slug)
            continue
          }
          externalMcpSql().insertGrant.run(
            externalMcpGrantRowId(slug, server.name),
            agentIdentityRowId(slug),
            server.id,
            at,
          )
          granted.push(slug)
        }
        return { granted, missing }
      })()
    },
  }
  return {
    operations,
    grantedServerIds,
    replaceGrants(profileSlug: string, externalMcpServerIds: readonly string[]): void {
      const rowId = agentIdentityRowId(profileSlug)
      externalMcpSql().clearGrantsOf.run(rowId)
      const at = now()
      for (const serverId of new Set(externalMcpServerIds)) {
        const row = externalMcpSql().serverById.get(serverId) as ExternalMcpRow | undefined
        if (row === undefined) continue
        externalMcpSql().insertGrant.run(
          externalMcpGrantRowId(profileSlug, row.name),
          rowId,
          row.id,
          at,
        )
      }
    },
  }
}
