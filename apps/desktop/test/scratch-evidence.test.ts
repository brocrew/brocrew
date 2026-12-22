// Scratch only, not for merge: times a conversation's scheduling-evidence read on main against the
// window worker, cold and warm, alone and beside a list read, on a Default-scale shaped database.
import { execSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { startAWindowReader } from './helpers/start-a-window-reader'
import { aJobMade } from './lib/scheduling-calls-fixture'

const SESSIONS = 3800
const FILLER = Number(process.env.EV_FILLER ?? '1800000')

let seed = 987
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}
function dropCaches(): boolean {
  try {
    execSync('sync && echo 3 | sudo tee /proc/sys/vm/drop_caches > /dev/null', { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const ms = (from: number) => (performance.now() - from).toFixed(0)

describe('scheduling evidence timing on a Default-scale shaped database', () => {
  it('main against the worker, alone and beside a list read', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'ev-timing-'))
    const file = join(directory, 'scale.sqlite')
    try {
      const db = openDatabase(file)
      applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
      db.pragma('synchronous = OFF')
      const insertSession = db.prepare(
        `INSERT INTO provider_session (id, provider, external_ref, cwd, status, created_at, updated_at)
         VALUES (?, 'claude', ?, ?, 'ended', 1, ?)`,
      )
      const insertGeneration = db.prepare(
        `INSERT INTO derived_generation (session_id, active, normalizer_version, derived_through, highest, updated_at)
         VALUES (?, 0, 1, 0, 0, 1)`,
      )
      const insertEvent = db.prepare(
        `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
         VALUES (?, ?, 0, ?, ?, ?, ?)`,
      )
      const heavy = ['sess_0', 'sess_1', 'sess_2', 'sess_3', 'sess_4', 'sess_5']
      const ordinary = ['sess_100', 'sess_200', 'sess_300', 'sess_400', 'sess_500', 'sess_600']
      const next = new Map<string, number>()
      let rowId = 0
      const put = (session: string, type: string, payload: string, at: number) => {
        const ordinal = (next.get(session) ?? 0) + 1
        next.set(session, ordinal)
        insertEvent.run(`e${String(++rowId)}`, session, ordinal, type, payload, at)
      }
      db.transaction(() => {
        for (let i = 0; i < SESSIONS; i += 1) {
          const ref = JSON.stringify({ provider: 'claude', sessionId: `p${String(i)}`, cwd: '/w', rotation: 0 })
          insertSession.run(`sess_${String(i)}`, ref, '/w', 1000 + i)
          insertGeneration.run(`sess_${String(i)}`)
        }
      })()
      const prompt = 'job prompt '.repeat(280)
      // The same time-ordered mix across conversations as the real file: filler first, interleaved.
      for (let from = 0; from < FILLER; from += 50_000) {
        db.transaction(() => {
          for (let k = from; k < Math.min(FILLER, from + 50_000); k += 1) {
            const s = `sess_${String(Math.floor(random() * SESSIONS))}`
            put(s, 'tool_call', '{"t":"x"}', 5 + k)
          }
        })()
      }
      db.transaction(() => {
        for (const id of heavy) {
          for (let n = 0; n < 5800; n += 1) {
            const made = aJobMade({ id: `job-${String(n)}`, schedule: '0 * * * *', recurring: true }, `toolu_${id}_${String(n)}`, 100 + n)
            const withPrompt = { ...made.receipt, input: { ...(made.receipt as { input?: object }).input, prompt } }
            put(id, 'scheduled_work', JSON.stringify({ type: 'scheduled_work', receipt: withPrompt, source: 'hook/PostToolUse' }), 100 + n)
            if (n % 20 === 0) put(id, 'launched', '{"type":"launched"}', 100 + n)
            if (n % 4 === 0) put(id, 'status', '{"type":"status","state":"working"}', 100 + n)
          }
        }
        for (const id of ordinary) {
          for (let n = 0; n < 300; n += 1) {
            put(id, n % 30 === 0 ? 'launched' : n % 3 === 0 ? 'status' : 'assistant_message', n % 30 === 0 ? '{"type":"launched"}' : '{"type":"status","state":"working"}', 100 + n)
          }
        }
      })()
      db.pragma('wal_checkpoint(TRUNCATE)')
      db.close()
      console.info(`EVX built ${String(rowId)} events, ${(statSync(file).size / 1e9).toFixed(2)} GB`)
      const canDrop = dropCaches()
      console.info(`EVX can drop the page cache: ${String(canDrop)}`)
      const reader = await startAWindowReader(file, directory, 'evidence-scratch.cjs')
      try {
        for (const [label, ids] of [['heavy', heavy], ['ordinary', ordinary]] as const) {
          for (const id of ids) {
            dropCaches()
            const mainDb = openDatabase(file, { fileMustExist: true })
            const store = createSessionStore(mainDb)
            let began = performance.now()
            const onMain = store.scheduleEvidenceRows(id)
            const mainMs = ms(began)
            mainDb.close()
            dropCaches()
            began = performance.now()
            const alone = await reader.read({ kind: 'schedule-evidence', sessionId: id })
            const aloneMs = ms(began)
            dropCaches()
            began = performance.now()
            const listing = reader.read({ kind: 'listing' })
            const evidence = reader.read({ kind: 'schedule-evidence', sessionId: id })
            await listing
            const listMs = ms(began)
            await evidence
            const besideMs = ms(began)
            dropCaches()
            began = performance.now()
            const listingFirst = reader.read({ kind: 'listing' })
            await listingFirst
            const listAloneMs = ms(began)
            began = performance.now()
            await reader.read({ kind: 'schedule-evidence', sessionId: id })
            const warmMs = ms(began)
            expect(alone.kind).toBe('schedule-evidence')
            const same =
              alone.kind === 'schedule-evidence' &&
              JSON.stringify({ rows: alone.rows, cut: alone.cut }) === JSON.stringify(onMain)
            console.info(
              `EVX ${label} ${id}: rows ${String(onMain.rows.length)} cut ${String(onMain.cut)} | main cold ${mainMs} ms | worker cold ${aloneMs} ms | beside a list read: list ${listMs} ms (alone ${listAloneMs} ms), evidence ${besideMs} ms | worker warm ${warmMs} ms | same rows ${String(same)}`,
            )
          }
        }
      } finally {
        await reader.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }, 3_000_000)
})
