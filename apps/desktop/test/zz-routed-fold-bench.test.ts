import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { rowsUnreadOnce } from '../src/shared/rows-unread'

/** A scratch bench, not committed: one whole routed-requests fold on a made-up long conversation. */
const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const STATUS = Number(process.env.BENCH_STATUS ?? 150_000)
const OTHER = Number(process.env.BENCH_OTHER ?? 300_000)
const ROUTED = Number(process.env.BENCH_ROUTED ?? 300)

describe('bench', () => {
  it('times a whole fold', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zz-routed-'))
    const file = join(dir, 'db.sqlite')
    const db = openDatabase(file)
    applyMigrations(db, migrations)
    const store = createSessionStore(db)
    store.create({ id: 'S1', provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
    const insert = db.prepare(
      `INSERT INTO events (id, session_id, ordinal, type, payload, created_at, turn_id, generation)
       VALUES (?, 'S1', ?, ?, ?, ?, NULL, 0)`,
    )
    let ordinal = 0
    db.transaction(() => {
      const add = (type: string, payload: object): void => {
        insert.run(`e${ordinal}`, ordinal, type, JSON.stringify({ type, ...payload }), ordinal)
        ordinal += 1
      }
      const every = Math.max(1, Math.floor((STATUS + OTHER) / ROUTED))
      let routed = 0
      for (let i = 0; i < STATUS + OTHER; i += 1) {
        if (i % every === 0 && routed < ROUTED) {
          add('request_routed', { requestId: `r${routed}`, to: 'the-parent', parent: 'P' })
          add('request_resolved', { requestId: `r${routed}` })
          routed += 1
        }
        if (i % 3 === 0 && i / 3 < STATUS)
          add('status', { state: i % 2 === 0 ? 'working' : 'idle' })
        else add('assistant_text', { text: 'x'.repeat(200) })
      }
    })()
    db.close()
    const ro = new Database(file, { readonly: true })
    ro.pragma('cache_size = -4096')
    const times: number[] = []
    for (let i = 0; i < 5; i += 1) {
      const fresh = createSessionStore(ro)
      const t = performance.now()
      const answer = fresh.routedRequestsOf('S1', rowsUnreadOnce())
      times.push(Math.round(performance.now() - t))
      if (i === 0) console.log('answer rows', answer.length, 'events', ordinal)
    }
    console.log('whole fold ms', times.join(' '))
    ro.close()
    if (process.env.BENCH_KEEP) console.log('kept', file)
    else rmSync(dir, { recursive: true, force: true })
  }, 600_000)
})
