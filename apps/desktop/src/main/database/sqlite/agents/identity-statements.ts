import type { AppDatabase, AppStatement } from '../../../db/connection'
import { CAPABILITY_COLUMNS } from '../../../../shared/capabilities'


export type IdentityRow = {
  id: string
  slug: string
  display_name: string | null
  provider: string | null
  created_at: number
  created_by: string | null
  [column: string]: string | number | null
}

export function createSqliteIdentityStatements(db: AppDatabase) {
  const IDENTITY_COLUMNS = `id, slug, display_name, provider, created_at, created_by, ${CAPABILITY_COLUMNS.join(', ')}`
  let spawnStatements: {
    readCapabilities: AppStatement
    writeCapabilities: AppStatement
    listIdentities: AppStatement
    ensureIdentityRow: AppStatement
    identityNameById: AppStatement
    identityBySlug: AppStatement
    namesInUse: AppStatement
    writeProvider: AppStatement
    writeDisplayName: AppStatement
    readModelChoice: AppStatement
    writeModelChoice: AppStatement
    deleteIdentity: AppStatement
    conversationsPerIdentity: AppStatement
    startedOnOf: AppStatement
    identityOfSession: AppStatement
    writeIdentityOnSession: AppStatement
    readPolicy: AppStatement
    readApprovalDefault: AppStatement
    writeApprovalDefault: AppStatement
    writePolicy: AppStatement
    readParent: AppStatement
    writeParent: AppStatement
    ancestors: AppStatement
    spawnedBy: AppStatement
    conversationBinding: AppStatement
  } | null = null
  const spawnSql = (): NonNullable<typeof spawnStatements> =>
    (spawnStatements ??= {
      readCapabilities: db.prepare(
        `SELECT ${CAPABILITY_COLUMNS.join(', ')} FROM agent_identity WHERE id = ?`,
      ),
      writeCapabilities: db.prepare(
        `UPDATE agent_identity SET ${CAPABILITY_COLUMNS.map((column) => `${column} = ?`).join(', ')}
          WHERE id = ?`,
      ),
      listIdentities: db.prepare(`SELECT ${IDENTITY_COLUMNS} FROM agent_identity ORDER BY slug`),
      ensureIdentityRow: db.prepare(
        `INSERT OR IGNORE INTO agent_identity
           (id, slug, display_name, provider, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ),
      namesInUse: db.prepare(`SELECT slug, display_name AS displayName FROM agent_identity`),
      identityBySlug: db.prepare(`SELECT ${IDENTITY_COLUMNS} FROM agent_identity WHERE slug = ?`),
      identityNameById: db.prepare(
        'SELECT id, slug, display_name AS displayName FROM agent_identity WHERE id = ?',
      ),
      writeProvider: db.prepare(`UPDATE agent_identity SET provider = ? WHERE id = ?`),
      writeDisplayName: db.prepare(`UPDATE agent_identity SET display_name = ? WHERE id = ?`),
      readModelChoice: db.prepare(`SELECT model_choice FROM agent_identity WHERE slug = ?`),
      writeModelChoice: db.prepare(`UPDATE agent_identity SET model_choice = ? WHERE id = ?`),

      deleteIdentity: db.prepare(`DELETE FROM agent_identity WHERE id = ?`),
      conversationsPerIdentity: db.prepare(
        `SELECT agent_identity_id AS identity, provider, count(*) AS conversations,
                count(external_ref) AS started
           FROM provider_session
          WHERE agent_identity_id IS NOT NULL
          GROUP BY agent_identity_id, provider`,
      ),
      /** One identity's started conversations on each provider, through `provider_session_identity_idx`. */
      startedOnOf: db.prepare(
        `SELECT provider, count(*) AS started FROM provider_session
          WHERE agent_identity_id = ? AND external_ref IS NOT NULL
          GROUP BY provider`,
      ),
      identityOfSession: db.prepare(
        `SELECT identity.slug AS profile_slug
           FROM provider_session s
           JOIN agent_identity identity ON identity.id = s.agent_identity_id
          WHERE s.id = ?`,
      ),
      writeIdentityOnSession: db.prepare(
        `UPDATE provider_session SET agent_identity_id = ? WHERE id = ?`,
      ),
      readPolicy: db.prepare(`SELECT spawning_enabled FROM app_policy WHERE id = 'policy'`),
      writePolicy: db.prepare(
        `UPDATE app_policy SET spawning_enabled = ?, updated_at = ? WHERE id = 'policy'`,
      ),
      readApprovalDefault: db.prepare(
        `SELECT default_approval_mode FROM app_policy WHERE id = 'policy'`,
      ),
      writeApprovalDefault: db.prepare(
        `UPDATE app_policy SET default_approval_mode = ? WHERE id = 'policy'`,
      ),
      readParent: db.prepare(`SELECT parent_session_id FROM provider_session WHERE id = ?`),
      spawnedBy: db.prepare(
        `SELECT s.id AS id, s.provider AS provider, identity.slug AS identity
           FROM provider_session s
           LEFT JOIN agent_identity identity ON identity.id = s.agent_identity_id
          WHERE s.parent_session_id = ?
          ORDER BY s.created_at, s.id`,
      ),
      conversationBinding: db.prepare(
        `SELECT s.provider AS provider, identity.slug AS identity
           FROM provider_session s
           LEFT JOIN agent_identity identity ON identity.id = s.agent_identity_id
          WHERE s.id = ?`,
      ),
      writeParent: db.prepare(`UPDATE provider_session SET parent_session_id = ? WHERE id = ?`),
      ancestors: db.prepare(
        `WITH RECURSIVE ancestry(id, parent, depth) AS (
           SELECT id, parent_session_id, 0 FROM provider_session WHERE id = ?
           UNION ALL
           SELECT s.id, s.parent_session_id, a.depth + 1
             FROM provider_session s JOIN ancestry a ON s.id = a.parent
            WHERE a.depth < 64
         )
         SELECT id FROM ancestry WHERE depth > 0 AND id <> ? ORDER BY depth`,
      ),
    })

  return spawnSql
}
