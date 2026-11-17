import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { CodexDiscoveryRecords, CodexThreadRow } from '../../contracts'

const DESCRIPTION_COLUMNS = [
  'title',
  'first_user_message',
  'thread_source',
  'source',
  'agent_nickname',
  'agent_role',
  'agent_path',
] as const

export async function readCodexDiscovery(state: string): Promise<CodexDiscoveryRecords | null> {
  return throughProviderCopy(state, (db) => {
    const present = new Set(
      (db.pragma('table_info(threads)') as { name: string }[]).map((column) => column.name),
    )
    const described = DESCRIPTION_COLUMNS.filter((column) => present.has(column))
    const rows = db
      .prepare(
        `SELECT id, cwd, rollout_path, archived, created_at, created_at_ms, updated_at, updated_at_ms
                ${described.map((column) => `, ${column}`).join('')}
           FROM threads ORDER BY updated_at DESC`,
      )
      .all() as CodexThreadRow[]
    let edges: CodexDiscoveryRecords['edges'] = []
    try {
      edges = db
        .prepare('SELECT child_thread_id, parent_thread_id FROM thread_spawn_edges')
        .all() as typeof edges
    } catch {
      edges = []
    }
    return { rows, edges }
  })
}

export async function codexRolloutPath(state: string, threadId: string): Promise<string | null> {
  return throughProviderCopy(state, (db) => {
    const row = db.prepare('SELECT rollout_path FROM threads WHERE id = ?').get(threadId) as
      { rollout_path: unknown } | undefined
    return typeof row?.rollout_path === 'string' ? row.rollout_path : null
  })
}

export async function codexRolloutsOf(
  state: string,
  ids: readonly string[],
): Promise<Map<string, string> | null> {
  if (ids.length === 0) return new Map()
  return throughProviderCopy(state, (db) => {
    const select = db.prepare('SELECT rollout_path FROM threads WHERE id = ?')
    const found = new Map<string, string>()
    for (const id of ids) {
      const row = select.get(id) as { rollout_path: unknown } | undefined
      if (typeof row?.rollout_path === 'string') found.set(id, row.rollout_path)
    }
    return found
  })
}

// Even a readonly WAL opener can create -shm beside the source. Open only our own copy,
// including uncheckpointed WAL data; a torn or unreadable copy has no usable evidence.
function throughProviderCopy<T>(path: string, read: (db: Database.Database) => T): T | null {
  let scratch: string | null = null
  try {
    scratch = mkdtempSync(join(tmpdir(), 'brobot2-provider-db-'))
    const copy = join(scratch, 'state.sqlite')
    copyFileSync(path, copy)
    if (existsSync(`${path}-wal`)) copyFileSync(`${path}-wal`, `${copy}-wal`)
    const db = new Database(copy, { readonly: true, fileMustExist: true })
    try {
      return read(db)
    } finally {
      db.close()
    }
  } catch {
    return null
  } finally {
    if (scratch !== null) rmSync(scratch, { recursive: true, force: true })
  }
}
