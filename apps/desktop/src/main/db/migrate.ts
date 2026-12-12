import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { AppDatabase } from './connection'

export function applyMigrations(sqlite: AppDatabase, migrationsFolder: string): void {
  const db = drizzle(sqlite)
  const foreignKeys = sqlite.pragma('foreign_keys', { simple: true }) === 1
  // Rebuild parent tables without invoking their cascade or SET NULL actions.
  sqlite.pragma('foreign_keys = OFF')
  try {
    migrate(db, { migrationsFolder })
    // Keep older builds opening this nullable addition without a migration or recovery copy.
    // Partial historical fixtures may not have the table yet; table rebuilds must retain the column.
    const columns = sqlite.pragma('table_info(provider_connection)') as { name: string }[]
    if (columns.length > 0 && !columns.some((column) => column.name === 'ssh_host'))
      sqlite.exec('ALTER TABLE provider_connection ADD COLUMN ssh_host text')
    addHourlyColumns(sqlite)
  } finally {
    sqlite.pragma(foreignKeys ? 'foreign_keys = ON' : 'foreign_keys = OFF')
  }
}

/** Like ssh_host, these nullable fields do not change the numbered lineage. */
export function addHourlyColumns(sqlite: AppDatabase): void {
  const columns = sqlite.pragma('table_info(scheduled_work)') as { name: string }[]
  if (columns.length === 0) return
  if (!columns.some((column) => column.name === 'every_hours'))
    sqlite.exec('ALTER TABLE scheduled_work ADD COLUMN every_hours real')
  if (!columns.some((column) => column.name === 'hourly_due_at'))
    sqlite.exec('ALTER TABLE scheduled_work ADD COLUMN hourly_due_at integer')
  sqlite.exec(`UPDATE scheduled_work SET hourly_due_at = next_due_at
    WHERE every_hours IS NOT NULL AND next_due_at IS NOT NULL AND hourly_due_at IS NULL`)
}
