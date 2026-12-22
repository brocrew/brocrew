// Scratch only, never merged: what each events index adds to an insert and to a delete, per row.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'

const BASE_ROWS = Number(process.env.EC_BASE ?? '200000')
const MEASURED = Number(process.env.EC_MEASURED ?? '40000')
const SESSIONS = 400
const ROUNDS = Number(process.env.EC_ROUNDS ?? '6')

let seed = 4242
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}
const MIX: [string, number][] = [
  ['tool_call', 22], ['tool_result', 20], ['assistant_message', 12], ['assistant_delta', 8],
  ['thinking', 6], ['status', 8], ['activity', 6], ['file_change', 4], ['context_reading', 3],
  ['user_turn', 2], ['provider_turn', 1], ['turn', 2], ['sub_agent', 1], ['work_given', 0.5],
  ['work_replied', 0.5], ['request_routed', 0.3], ['request_resolved', 0.2], ['error', 0.3],
  ['launched', 0.3], ['message_queued', 0.3], ['message_unqueued', 0.3], ['tool_inventory', 0.2],
  ['permission_request', 0.2], ['service_registered', 0.1], ['instruction_proposed', 0.05],
  ['mcp_server_requested', 0.05], ['provider_limit_clear', 0.05],
]
const TOTAL = MIX.reduce((sum, [, weight]) => sum + weight, 0)
const pick = (): string => {
  let at = random() * TOTAL
  for (const [type, weight] of MIX) {
    at -= weight
    if (at <= 0) return type
  }
  return 'status'
}
const pad = 'x'.repeat(160)
const payloadOf = (type: string, n: number): string =>
  JSON.stringify({ type, id: `id${String(n)}`, agentId: `a${String(n % 50)}`, parent: `p${String(n % 30)}`, to: n % 7 === 0 ? 'a-person' : 'w1', requestId: `r${String(n % 90)}`, messageId: `m${String(n % 70)}`, label: `l${String(n)}`, state: 'working', text: pad })

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!

function build(directory: string, without: string[]) {
  const file = join(directory, `events-${String(Math.floor(random() * 1e9))}.sqlite`)
  const db = openDatabase(file)
  applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
  for (const name of without) db.exec(`DROP INDEX ${name}`)
  db.pragma('synchronous = OFF')
  const session = db.prepare(`INSERT INTO provider_session (id, provider, external_ref, cwd, status, created_at, updated_at) VALUES (?, 'claude', ?, '/w', 'ended', 1, ?)`)
  const turn = db.prepare(`INSERT INTO turn (id, session_id, ordinal, prompt, opened_at, generation) VALUES (?, ?, ?, 'p', 1, 0)`)
  const event = db.prepare(`INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at, turn_id) VALUES (?, ?, 0, ?, ?, ?, ?, ?)`)
  const next = new Map<string, number>()
  let row = 0
  const put = (id: string, at: number) => {
    const ordinal = (next.get(id) ?? 0) + 1
    next.set(id, ordinal)
    const type = pick()
    row += 1
    event.run(`e${String(row)}`, id, ordinal, type, payloadOf(type, row), at + row, `t_${id}_${String(Math.floor(ordinal / 40))}`)
  }
  const ids: string[] = []
  db.transaction(() => {
    for (let i = 0; i < SESSIONS; i += 1) {
      const id = `s${String(i)}`
      ids.push(id)
      session.run(id, '{}', 1000 + i)
      for (let t = 0; t < 400; t += 1) turn.run(`t_${id}_${String(t)}`, id, t)
    }
  })()
  for (let from = 0; from < BASE_ROWS; from += 50_000)
    db.transaction(() => {
      for (let k = from; k < Math.min(BASE_ROWS, from + 50_000); k += 1) put(ids[Math.floor(random() * SESSIONS)]!, 5 + k)
    })()
  // The measured part: a batch of new rows for a few conversations, then its deletion by conversation, as a tree delete does.
  const fresh = ['f1', 'f2', 'f3', 'f4']
  db.transaction(() => {
    for (const id of fresh) {
      session.run(id, '{}', 9)
      for (let t = 0; t < 400; t += 1) turn.run(`t_${id}_${String(t)}`, id, t)
    }
  })()
  const insertBegan = performance.now()
  db.transaction(() => {
    for (let k = 0; k < MEASURED; k += 1) put(fresh[k % fresh.length]!, 9_000_000 + k)
  })()
  const insertMs = performance.now() - insertBegan
  const deleteBegan = performance.now()
  db.transaction(() => {
    for (const id of fresh) db.prepare('DELETE FROM events WHERE session_id = ?').run(id)
  })()
  const deleteMs = performance.now() - deleteBegan
  db.close()
  return { insertUs: (insertMs * 1000) / MEASURED, deleteUs: (deleteMs * 1000) / MEASURED }
}

describe('what each events index costs a written and a deleted row', () => {
  it('drops one index at a time, interleaved, and says the difference per row', () => {
    const directory = mkdtempSync(join(tmpdir(), 'events-cost-'))
    try {
      const probe = openDatabase(join(directory, 'probe.sqlite'))
      applyMigrations(probe, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
      probe.close()
      const unused = ['events_instruction_ask_idx', 'events_mcp_request_idx']
      const heavy = ['events_fold_idx', 'events_pieces_keys_idx', 'events_routed_keys_idx']
      const variants: [string, string[]][] = [
        ['all', []],
        ['the two nobody reads', unused],
        ['the two nobody reads and events_session_idx', [...unused, 'events_session_idx']],
        ['the three payload-copy covering indexes', heavy],
      ]
      const results = new Map<string, { insert: number[]; delete: number[] }>()
      for (let round = 0; round < ROUNDS + 1; round += 1) {
        const order = round % 2 === 0 ? variants : [...variants].reverse()
        for (const [label, without] of order) {
          const r = build(directory, without)
          if (round === 0) continue
          const held = results.get(label) ?? { insert: [], delete: [] }
          held.insert.push(r.insertUs)
          held.delete.push(r.deleteUs)
          results.set(label, held)
        }
      }
      const all = results.get('all')!
      console.info(`ECX all indexes: insert ${median(all.insert).toFixed(1)} us/row (${all.insert.map((v) => v.toFixed(1)).join(' ')}), delete ${median(all.delete).toFixed(1)} us/row (${all.delete.map((v) => v.toFixed(1)).join(' ')})`)
      for (const [label, held] of results) {
        if (label === 'all') continue
        console.info(`ECX without ${label}: insert ${median(held.insert).toFixed(1)} us/row (saves ${(median(all.insert) - median(held.insert)).toFixed(2)}), delete ${median(held.delete).toFixed(1)} us/row (saves ${(median(all.delete) - median(held.delete)).toFixed(2)}) | insert ${held.insert.map((v) => v.toFixed(1)).join(' ')} | delete ${held.delete.map((v) => v.toFixed(1)).join(' ')}`)
      }
      expect(results.size).toBeGreaterThan(1)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }, 3_000_000)
})
