import type { AppDatabase } from '../../../db/connection'

export interface ConnectionRow {
  id: string
  provider: string
  name: string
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
      `SELECT id, provider, name, auth_method, credential_source, base_url, enabled, contract_version
     FROM provider_connection WHERE id = ?`,
    )
    .get(id) as ConnectionRow | undefined
}
