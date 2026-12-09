import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { openWorkspaceDatabase } from '../src/main/db/open-workspace-database'
import { createSessionStore } from '../src/main/db/session-store'
import { buildLineage } from '../src/main/recovery/database-facts'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
/** Main's one migration the Connections build did not carry; it comes after both of its own. */
const MAINS_OWN = '0038_drop_question_copies'

/** Each made-up conversation and the connection it ran on; `echo` is from before connections. */
const CONVERSATIONS = [
  { id: 'alpha', provider: 'claude', connectionId: 'claude:sign-in' },
  { id: 'bravo', provider: 'claude', connectionId: 'claude:api-key' },
  { id: 'charlie', provider: 'codex', connectionId: 'codex:sign-in' },
  { id: 'delta', provider: 'codex', connectionId: 'codex:api-key' },
  { id: 'echo', provider: 'codex', connectionId: undefined },
] as const

type Row = Record<string, unknown>

describe('a database the Connections build made opens with each conversation’s connection', () => {
  let folder: string
  const opened: AppDatabase[] = []
  const open = async (file: string, from: string, existing: boolean): Promise<AppDatabase> => {
    const db = openWorkspaceDatabase({
      file,
      folder,
      existing,
      migrationsFolder: from,
      build: await buildLineage(from),
    })
    opened.push(db)
    return db
  }
  const schema = (db: AppDatabase): Row[] =>
    db
      .prepare(
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
      )
      .all() as Row[]
  const all = (db: AppDatabase, sql: string): Row[] => db.prepare(sql).all() as Row[]

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'fictional-connections-upgrade-'))
  })
  afterEach(() => {
    for (const db of opened.splice(0)) if (db.open) db.close()
    rmSync(folder, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('opens without a refusal, ends with a fresh schema, and keeps every connection', async () => {
    // The migrations as the Connections build carried them: all but main's own.
    const before = join(folder, 'migrations-connections-build')
    cpSync(migrations, before, { recursive: true })
    rmSync(join(before, `${MAINS_OWN}.sql`))
    const journal = JSON.parse(readFileSync(join(before, 'meta/_journal.json'), 'utf8')) as {
      entries: { tag: string }[]
    }
    // …and none after it, which that build never carried either.
    journal.entries = journal.entries.slice(
      0,
      journal.entries.findIndex((one) => one.tag === MAINS_OWN),
    )
    expect(journal.entries.at(-1)?.tag).toBe('0037_pretty_queen_noir')
    writeFileSync(join(before, 'meta/_journal.json'), JSON.stringify(journal))

    const file = join(folder, 'fictional.sqlite')
    const old = await open(file, before, false)
    const store = createSessionStore(old)
    for (const one of CONVERSATIONS)
      store.create({ ...one, cwd: folder, approvalMode: 'ask', profileId: 'fictional' })
    old
      .prepare('UPDATE provider_connection SET name = ?, description = ? WHERE id = ?')
      .run('Fictional key', 'A made-up key for the upgrade', 'claude:api-key')
    const reading = old.prepare(
      'INSERT INTO provider_usage_reading (provider, connection_id, window, position, used_percent, resets_at, at, account) VALUES (?, ?, ?, 0, ?, 2000, 1000, NULL)',
    )
    reading.run('claude', 'claude:sign-in', 'five-hour', 40)
    reading.run('codex', null, 'weekly', 12)
    const connectionsBefore = CONVERSATIONS.map((one) => store.connectionOf(one.id))
    const keptConnections = all(old, 'SELECT * FROM provider_connection ORDER BY id')
    const keptReadings = all(old, 'SELECT * FROM provider_usage_reading ORDER BY provider')
    old.close()

    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const upgraded = await open(file, migrations, true)
    const fresh = await open(join(folder, 'fresh.sqlite'), migrations, false)
    const reopened = createSessionStore(upgraded)
    createSessionStore(fresh)

    expect(schema(upgraded)).toEqual(schema(fresh))
    expect(all(upgraded, 'SELECT count(*) AS n FROM __drizzle_migrations')).toEqual([
      { n: (await buildLineage(migrations)).length },
    ])
    expect(warned).not.toHaveBeenCalled()
    expect(CONVERSATIONS.map((one) => reopened.connectionOf(one.id))).toEqual(connectionsBefore)
    expect(connectionsBefore).toEqual(CONVERSATIONS.map((one) => one.connectionId ?? null))
    // Each recorded connection is still a row of its own provider.
    expect(
      all(
        upgraded,
        `SELECT s.id FROM provider_session s LEFT JOIN provider_connection c ON c.id = s.connection_id
         WHERE s.connection_id IS NOT NULL AND (c.id IS NULL OR c.provider <> s.provider)`,
      ),
    ).toEqual([])
    // The same rows, with an empty host for every local connection.
    expect(all(upgraded, 'SELECT * FROM provider_connection ORDER BY id')).toEqual(
      keptConnections.map((row) => ({ ...(row as object), ssh_host: null })),
    )
    expect(all(upgraded, 'SELECT * FROM provider_usage_reading ORDER BY provider')).toEqual(
      keptReadings,
    )
    expect(all(upgraded, 'PRAGMA foreign_key_check')).toEqual([])
    expect(all(upgraded, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
  })
})
