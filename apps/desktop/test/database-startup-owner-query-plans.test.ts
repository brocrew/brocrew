import Database from 'better-sqlite3'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

function candidateReads(trace: readonly string[]): string[] {
  return trace.filter((sql) => {
    const line = sql.replace(/\s+/g, ' ')
    return (
      /FROM events\b.*type\s*=\s*'request_routed'/i.test(line) ||
      /FROM work\b.*parent_id IS NOT NULL/i.test(line) ||
      /FROM provider_session AS s\b.*NOT EXISTS/i.test(line)
    )
  })
}

it('uses indexed candidates per named repair owner and keeps unsliced reads once per pass', () => {
  const trace: string[] = []
  const db = new Database(':memory:', { verbose: (sql) => { if (typeof sql === 'string') trace.push(sql) } })
  try {
    db.pragma('foreign_keys = ON')
    applyMigrations(db, migrations)
    const store = createSessionStore(db)
    const owners = Array.from({ length: 8 }, (_, index) => `fictional-owner-${index}`)
    const running = new Set(owners)
    for (const owner of owners) {
      store.create({
        id: owner,
        profileId: owner,
        provider: 'codex',
        cwd: '/fictional/startup-plan',
        approvalMode: 'ask',
      })
      const root = store.ensurePersonalRoot(owner, 1)
      db.prepare(
        `INSERT INTO work
         (id, parent_id, number, owner_session_id, title, brief, created_at)
         VALUES (?, ?, 1, ?, 'Fictional work', 'Keep the active owner untouched.', 1)`,
      ).run(`piece-${owner}`, root.piece, owner)
      store.append(
        owner,
        store.nextOrdinal(owner),
        { type: 'request_routed', requestId: `request-${owner}`, to: 'a-person' },
        1,
      )
    }
    const counts = () =>
      ['provider_session', 'work', 'events'].map(
        (table) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n,
      )
    const before = counts()
    trace.length = 0
    for (const owner of owners) {
      expect(store.settleStrandedRequests(100, running, undefined, new Set([owner]))).toBe(0)
      expect(
        store.settleRestartedWork(
          100,
          running,
          undefined,
          undefined,
          undefined,
          undefined,
          new Set([owner]),
        ),
      ).toBe(0)
    }
    const sliced = candidateReads(trace)
    expect(sliced).toHaveLength(3 * owners.length)
    for (const sql of sliced) {
      const plan = db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...(sql.includes('?') ? [owners[0]] : [])) as { detail: string }[]
      expect(plan.some(({ detail }) => /\bSEARCH\b/.test(detail)), sql).toBe(true)
      expect(
        plan.some(({ detail }) =>
          /\bSCAN (?:events|work|provider_session|s|w)(?:\s|$)/i.test(detail),
        ),
        sql,
      ).toBe(false)
    }
    expect(counts()).toEqual(before)
    trace.length = 0
    expect(store.settleStrandedRequests(100, running)).toBe(0)
    expect(store.settleRestartedWork(100, running)).toBe(0)
    expect(candidateReads(trace)).toHaveLength(3)
    expect(counts()).toEqual(before)
  } finally {
    db.close()
  }
})
