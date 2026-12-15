import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { AppDatabase } from './connection'
import { QUEUED_MESSAGE_INDEX } from './queued-message-rows'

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
    addOwnNoteVersions(sqlite)
    // Like ssh_host: an index older builds can ignore. Partial historical fixtures may lack events.
    if ((sqlite.pragma('table_info(events)') as unknown[]).length > 0)
      sqlite.exec(QUEUED_MESSAGE_INDEX)
  } finally {
    sqlite.pragma(foreignKeys ? 'foreign_keys = ON' : 'foreign_keys = OFF')
  }
}

/** Like ssh_host, tables older builds can ignore: they keep the whole notes pages. */
function addOwnNoteVersions(sqlite: AppDatabase): void {
  if ((sqlite.pragma('table_info(agent_identity)') as unknown[]).length === 0) return
  sqlite.exec(`CREATE TABLE IF NOT EXISTS identity_note_versions (
    id text PRIMARY KEY NOT NULL,
    identity_id text NOT NULL,
    version integer NOT NULL,
    note_order text NOT NULL,
    author text,
    actor text NOT NULL,
    reason text NOT NULL,
    restored_from_version integer,
    created_at integer NOT NULL,
    FOREIGN KEY (identity_id) REFERENCES agent_identity(id) ON UPDATE no action ON DELETE cascade
  );
  CREATE UNIQUE INDEX IF NOT EXISTS identity_note_versions_uq
    ON identity_note_versions (identity_id, version);
  CREATE TABLE IF NOT EXISTS identity_note_changes (
    id text PRIMARY KEY NOT NULL,
    identity_id text NOT NULL,
    version integer NOT NULL,
    note_id text NOT NULL,
    title text NOT NULL,
    text text,
    FOREIGN KEY (identity_id) REFERENCES agent_identity(id) ON UPDATE no action ON DELETE cascade
  );
  CREATE UNIQUE INDEX IF NOT EXISTS identity_note_changes_uq
    ON identity_note_changes (identity_id, version, note_id);`)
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
