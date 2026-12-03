import type { AppDatabase } from '../../../db/connection'

/** How many migrations the database has applied, or `null` when it cannot say. */
export function migrationsRecorded(db: AppDatabase): number | null {
  try {
    const row = db.prepare('SELECT count(*) AS c FROM __drizzle_migrations').get() as
      { c: number } | undefined
    return row?.c ?? null
  } catch {
    return null
  }
}

/** How many conversations the database holds. */
export function conversationsHeld(db: AppDatabase): number {
  return (db.prepare('SELECT count(*) AS c FROM provider_session').get() as { c: number }).c
}
