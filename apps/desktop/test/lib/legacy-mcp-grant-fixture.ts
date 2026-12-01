import type { AppDatabase } from '../../src/main/db/connection'
import { agentIdentityRowId } from '../../src/main/db/identity'

/** Seed one row as it was stored before every profile used the full registry. */
export function seedLegacyMcpGrant(db: AppDatabase, profile: string, serverId: string): void {
  db.prepare(
    'INSERT INTO external_mcp_server_grant (id, identity_id, server_id, granted_at) VALUES (?, ?, ?, ?)',
  ).run(`emg:${profile}:${serverId.slice('ems:'.length)}`, agentIdentityRowId(profile), serverId, 1)
}
