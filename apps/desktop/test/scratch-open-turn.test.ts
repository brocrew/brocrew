// Scratch only, not for merge: times the open-turn read of every conversation, cold and repeatedly
// cold, as 0.2.79 ran it (hinted to the unique index), as 0.2.84 runs it (the planner's choice with
// the new covering turn index present) and as the candidate runs it (closed_at from the index first).
import { execSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { LAST_ENDING_INDEX } from '../src/main/db/last-ending-index'

const SESSIONS = Number(process.env.CAT_SESSIONS ?? '3800')
const EVENTS = Number(process.env.CAT_EVENTS ?? '2500000')
const PROMPT_MEDIAN = 3000
const COLD = Number(process.env.OT_COLD ?? '5')
const WARM = Number(process.env.OT_WARM ?? '3')
const noTurnShare = 0
const OPEN = `SELECT id, blocked_at, opened_at FROM (
  SELECT id, blocked_at, opened_at, closed_at FROM turn%HINT% WHERE session_id = ? AND generation = ?
   ORDER BY ordinal DESC LIMIT 1) WHERE closed_at IS NULL`
const CLOSED_AT = `SELECT closed_at FROM turn INDEXED BY ${LAST_ENDING_INDEX.name}
  WHERE session_id = ? AND generation = ? ORDER BY ordinal DESC LIMIT 1`
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
let seed = 12345
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}
const normal = () =>
  Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random())

function dropCaches(): boolean {
  try {
    execSync('sync && echo 3 | sudo tee /proc/sys/vm/drop_caches > /dev/null', { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!

describe('open-turn read timing on a Default-scale shaped database', () => {
  it('times each variant over every conversation, cold repeatedly and warm', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cat-timing-'))
    const file = join(directory, 'scale.sqlite')
    try {
      const db = openDatabase(file)
      applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
      db.pragma('synchronous = OFF')
      const weights = Array.from({ length: SESSIONS }, () => Math.exp(normal() * 1.6))
      const total = weights.reduce((a, b) => a + b, 0)
      const counts = weights.map((w) => (random() < 0.05 ? 0 : Math.max(1, Math.round((w / total) * EVENTS))))
      const insertSession = db.prepare(
        `INSERT INTO provider_session (id, provider, external_ref, cwd, status, created_at, updated_at)
         VALUES (?, 'claude', ?, ?, 'ended', ?, ?)`,
      )
      const insertGeneration = db.prepare(
        `INSERT INTO derived_generation (session_id, active, normalizer_version, derived_through, highest, updated_at)
         VALUES (?, 0, 1, 0, 0, 1)`,
      )
      const insertEvent = db.prepare(
        `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
         VALUES (?, ?, 0, ?, ?, ?, ?)`,
      )
      const insertTurn = db.prepare(
        `INSERT INTO turn (id, session_id, ordinal, prompt, opened_at, closed_at, end_reason, generation)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      const now = Date.now()
      db.transaction(() => {
        for (let i = 0; i < SESSIONS; i += 1) {
          const id = `sess_${String(i)}`
          const ref = JSON.stringify({ provider: 'claude', sessionId: `provider-${String(i)}`, cwd: `/work/${String(i)}`, rotation: 0 })
          const at = now - Math.floor(random() * 30 * 86_400_000)
          insertSession.run(id, ref, `/work/${String(i)}`, at - 1000, at)
          insertGeneration.run(id)
        }
      })()
      // Events are written in time order across conversations, as in the real file.
      const order: number[] = []
      counts.forEach((n, i) => {
        for (let k = 0; k < n; k += 1) order.push(i)
      })
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1))
        const held = order[i]!
        order[i] = order[j]!
        order[j] = held
      }
      const next = new Array<number>(SESSIONS).fill(0)
      const turns = new Array<number>(SESSIONS).fill(0)
      const registered = Array.from({ length: SESSIONS }, () => (random() < 0.25 ? 1 + Math.floor(random() * 3) : 0))
      const leftOpen = Array.from({ length: SESSIONS }, () => random() < 0.1)
      const hasNoTurns = Array.from({ length: SESSIONS }, () => random() < noTurnShare)
      const filler = 'x'.repeat(130)
      let written = 0
      for (let from = 0; from < order.length; from += 50_000) {
        db.transaction(() => {
          for (let at = from; at < Math.min(order.length, from + 50_000); at += 1) {
            const s = order[at]!
            const ordinal = (next[s] = next[s]! + 1)
            written += 1
            const type = ordinal <= registered[s]! ? 'service_registered' : ordinal % 3 === 0 ? 'tool_call' : ordinal % 3 === 1 ? 'assistant_message' : 'status'
            insertEvent.run(`e${String(written)}`, `sess_${String(s)}`, ordinal, type, `{"t":"${filler}"}`, now - (order.length - at) * 50)
            if (ordinal > registered[s]! && (ordinal - registered[s]! - 1) % 40 === 0 && !hasNoTurns[s]) {
              const turnNo = turns[s]!
              turns[s] = turnNo + 1
              const size = Math.min(60_000, Math.max(200, Math.round(PROMPT_MEDIAN * Math.exp(normal() * 1.2))))
              const last = ordinal + 40 > counts[s]!
              const open = last && leftOpen[s]!
              insertTurn.run(
                `t${String(written)}`, `sess_${String(s)}`, turnNo, 'p'.repeat(size), now - 1000,
                open ? null : now, open ? null : 'completed',
              )
            }
          }
        })()
      }
      db.exec(`CREATE INDEX ${LAST_ENDING_INDEX.name} ON ${LAST_ENDING_INDEX.on}`)
      db.pragma('wal_checkpoint(TRUNCATE)')
      const ids = (db.prepare('SELECT id FROM provider_session ORDER BY updated_at DESC').all() as { id: string }[]).map((r) => r.id)
      db.close()
      console.info(`OTX built ${String(SESSIONS)} sessions, ${String(written)} events, ${(statSync(file).size / 1e9).toFixed(2)} GB`)
      const canDrop = dropCaches()
      console.info(`OTX can drop the page cache: ${String(canDrop)}`)
      type Run = ReturnType<typeof openDatabase>
      const idOf = (row: unknown) => (row as { id: string } | undefined)?.id ?? null
      const variants: Record<string, (run: Run) => (id: string) => string | null> = {
        v079: (run) => {
          const s = run.prepare(OPEN.replace('%HINT%', ' INDEXED BY turn_session_ordinal_uq'))
          return (id) => idOf(s.get(id, 0))
        },
        v084: (run) => {
          const s = run.prepare(OPEN.replace('%HINT%', ''))
          return (id) => idOf(s.get(id, 0))
        },
        cand: (run) => {
          const closed = run.prepare(CLOSED_AT)
          const s = run.prepare(OPEN.replace('%HINT%', ''))
          return (id) => {
            const newest = closed.get(id, 0) as { closed_at: number | null } | undefined
            if (newest === undefined || newest.closed_at !== null) return null
            return idOf(s.get(id, 0))
          }
        },
      }
      const plans = openDatabase(file, { fileMustExist: true })
      for (const [name, sql] of [['v084', OPEN.replace('%HINT%', '')], ['cand', CLOSED_AT]] as const)
        console.info(`OTX plan ${name}: ${(plans.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('x', 0) as { detail: string }[]).map((r) => r.detail).join(' | ')}`)
      plans.close()
      const names = Object.keys(variants)
      const answers = new Map<string, string>()
      const results = new Map<string, number[]>()
      for (let rep = 0; rep < COLD + WARM; rep += 1) {
        const cold = rep < COLD
        const rotated = [...names.slice(rep % names.length), ...names.slice(0, rep % names.length)]
        for (const name of rotated) {
          if (cold) dropCaches()
          const run = openDatabase(file, { fileMustExist: true })
          try {
            const read = variants[name]!(run)
            const began = performance.now()
            const found = ids.map((id) => read(id))
            const ms = performance.now() - began
            const key = `${cold ? 'cold' : 'warm'} ${name}`
            results.set(key, [...(results.get(key) ?? []), ms])
            answers.set(name, JSON.stringify(found))
          } finally {
            run.close()
          }
        }
      }
      const opens = (JSON.parse(answers.get('v084')!) as (string | null)[]).filter((x) => x !== null).length
      console.info(`OTX rows identical: v079 v084 ${String(answers.get('v079') === answers.get('v084'))}, v084 cand ${String(answers.get('v084') === answers.get('cand'))}, open turns ${String(opens)}`)
      for (const [key, values] of results)
        console.info(`OTX ${key}: median ${median(values).toFixed(0)} ms, all ${values.map((v) => v.toFixed(0)).join(' ')}`)
      expect(answers.size).toBe(3)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }, 3_000_000)
})
