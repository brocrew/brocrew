// Scratch only, not for merge: builds a Default-scale shaped database and times the main-thread
// conversation catalogue read, in variants, cold and warm, in alternating order.
import { execSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionCatalogueRead } from '../src/main/db/session-catalogue-read'

const SESSIONS = Number(process.env.CAT_SESSIONS ?? '3800')
const EVENTS = Number(process.env.CAT_EVENTS ?? '2500000')
const NOTURN = (process.env.CAT_NOTURN ?? '0,0.15,0.4').split(',').map(Number)
const PROMPT_MEDIAN = 3000
const REPS = Number(process.env.CAT_REPS ?? '3')

const SESSION_COLUMNS = `provider_session.id AS id, provider, external_ref, cwd, status, approval_mode, profile_id, reasoning_effort, model, plan_mode, plan_ended_at, model_or_effort_set_by_a_person_at, reported_model, reported_effort, adopted_at, restored_at, child_descent, provider_session.created_at AS created_at, provider_session.updated_at AS updated_at`
const HAS_EVENTS = `EXISTS (SELECT 1 FROM events
                                       WHERE events.session_id = provider_session.id
                                         AND events.generation = coalesce(g.active, 0)
                                         AND events.ordinal NOT IN (
                                           SELECT registered.ordinal FROM events AS registered
                                            WHERE registered.type = 'service_registered'
                                              AND registered.session_id = provider_session.id
                                              AND registered.generation = coalesce(g.active, 0))) AS has_events`
const REST = `g.normalizer_version AS normalizer_version, g.building AS building, g.failure AS failure`
const endingOver = (index: string) => `(SELECT t.end_reason FROM turn t INDEXED BY ${index}
                                WHERE t.session_id = provider_session.id
                                  AND t.generation = coalesce(g.active, 0)
                                  AND t.closed_at IS NOT NULL
                                ORDER BY t.ordinal DESC LIMIT 1) AS last_end_reason`
const ENDING = endingOver('turn_session_ordinal_uq')
const ENDING_COVERED = endingOver('turn_ending_idx')
const ENDING_FULL = endingOver('turn_full_idx')
const sqlOf = (has: string, ending: string) =>
  `SELECT ${SESSION_COLUMNS}, ${has}, ${REST}, ${ending}
     FROM provider_session LEFT JOIN derived_generation g ON g.session_id = provider_session.id
    ORDER BY provider_session.updated_at DESC`
const HYBRID = `(EXISTS (SELECT 1 FROM turn WHERE turn.session_id = provider_session.id
                                  AND turn.generation = coalesce(g.active, 0))
        OR ${HAS_EVENTS.replace(' AS has_events', '')}) AS has_events`
const VARIANTS: Record<string, string> = {
  current: sqlOf(HAS_EVENTS, ENDING_COVERED),
  hybrid: sqlOf(HYBRID, ENDING_COVERED),
}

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

describe('catalogue timing on a Default-scale shaped database', () => {
  it.each(NOTURN)('times each variant, cold and warm, in alternating order (%f of conversations without turns)', (noTurnShare) => {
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
      const indexBegan = performance.now()
      db.exec(`CREATE INDEX turn_ending_idx ON turn(session_id, generation, ordinal, closed_at, end_reason)`)
      console.info(`CATX built the covering turn index in ${(performance.now() - indexBegan).toFixed(0)} ms`)
      db.pragma('wal_checkpoint(TRUNCATE)')
      db.close()
      const bytes = statSync(file).size
      console.info(`CATX [no-turn share ${String(noTurnShare)}] built ${String(SESSIONS)} sessions, ${String(written)} events, ${(bytes / 1e9).toFixed(2)} GB`)
      const canDrop = dropCaches()
      console.info(`CATX can drop the page cache: ${String(canDrop)}`)
      const names = Object.keys(VARIANTS)
      const digests = new Map<string, string>()
      const kept = new Map<string, Record<string, unknown>[]>()
      const results = new Map<string, number[]>()
      let mapping = 0
      for (const mode of canDrop ? ['cold', 'warm'] : ['warm']) {
        for (let rep = 0; rep < REPS; rep += 1) {
          const order2 = rep % 2 === 0 ? names : [...names].reverse()
          for (const name of order2) {
            if (mode === 'cold') dropCaches()
            const run = openDatabase(file, { fileMustExist: true })
            try {
              const statement = run.prepare(VARIANTS[name]!)
              const began = performance.now()
              const rows = statement.all()
              const ms = performance.now() - began
              results.set(`${mode} ${name}`, [...(results.get(`${mode} ${name}`) ?? []), ms])
              expect(rows.length).toBe(SESSIONS)
              digests.set(name, JSON.stringify(rows))
              kept.set(name, rows as Record<string, unknown>[])
              if (mode === 'warm' && name === 'current') {
                const read = createSessionCatalogueRead(statement as never, statement as never, statement as never)
                const mapped = performance.now()
                read.catalogue()
                mapping = performance.now() - mapped
              }
            } finally {
              run.close()
            }
          }
        }
      }
      {
        const x = kept.get('current')!
        const y = kept.get('hybrid')!
        const differing = x.filter((row, i) => JSON.stringify(row) !== JSON.stringify(y[i]))
        console.info(`CATX [no-turn share ${String(noTurnShare)}] differing rows: ${String(differing.length)} ${JSON.stringify(differing.slice(0, 2))}`)
      }
      console.info(`CATX [no-turn share ${String(noTurnShare)}] rows identical: ${String(digests.get('current') === digests.get('hybrid'))}`)
      for (const [key, values] of results)
        console.info(`CATX [no-turn share ${String(noTurnShare)}] ${key}: median ${median(values).toFixed(0)} ms, all ${values.map((v) => v.toFixed(0)).join(' ')}`)
      console.info(`CATX warm catalogue() whole (query plus mapping, second read): ${mapping.toFixed(0)} ms`)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }, 3_000_000)
})
