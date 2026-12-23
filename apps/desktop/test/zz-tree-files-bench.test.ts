// Scratch bench (not committed): where the time of a tree delete goes when a piece of the tree carries a file.
// One tree of 245 conversations, copied per variant; the batches and the one transaction are timed as main sees them.
import { copyFileSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { createSessionStore } from '../src/main/db/session-store'
import { watchProviderWalls } from '../src/main/db/provider-wall-watch'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { pastWorkSource } from '../src/main/db/past-work-search'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const N = Number(process.env.BENCH_TREE ?? 245)
const TURNS = Number(process.env.BENCH_TURNS ?? 59)
const line = (...parts: unknown[]) => console.log('BENCH', ...parts)
const SHA = 'b'.repeat(64)

function seedTree(db: AppDatabase, directory: string): void {
  const store = createSessionStore(db, () => 1000)
  const insert = db.prepare('INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, ?)')
  const turn = db.prepare("INSERT INTO turn (id, session_id, generation, ordinal, prompt, opened_at, closed_at, end_reason) VALUES (?, ?, 0, ?, ?, ?, ?, 'completed')")
  const words = 'This fictional conversation checks a recorded implementation and explains the next change. '.repeat(20)
  const delta = JSON.stringify({ type: 'assistant_delta', text: words })
  const one = db.transaction((n: number) => {
    const id = `tree-${n}`
    store.create({ id, provider: 'codex', profileId: 'brobot', cwd: directory, approvalMode: 'ask', ...(n === 0 ? {} : { parentSessionId: 'tree-0' }) })
    let ordinal = 0
    const row = (type: string, payload: object | string) => {
      insert.run(`${id}-${ordinal}`, id, ordinal, type, typeof payload === 'string' ? payload : JSON.stringify(payload), 1000 + ordinal)
      ordinal++
    }
    for (let k = 0; k < TURNS; k++) {
      const requestId = `question-${k}`
      const messageId = `message-${k}`
      turn.run(`${id}-turn-${k}`, id, k, words, 1000 + ordinal, 1000 + ordinal + 88)
      row('launched', { type: 'launched' })
      row('message_queued', { type: 'message_queued', messageId, text: words, kind: 'work' })
      row('message_unqueued', { type: 'message_unqueued', messageId, reason: 'sent' })
      row('user_turn', { type: 'user_turn', text: words, sent: words })
      for (let j = 0; j < 80; j++) row('assistant_delta', delta)
      row('question_asked', { type: 'question_asked', requestId, prompt: words, context: words, questions: [{ id: 'choice', prompt: 'Which?', options: ['Keep', 'Change'] }] })
      row('request_routed', { type: 'request_routed', requestId, to: 'a-person', parent: null })
      row('request_resolved', { type: 'request_resolved', id: requestId })
      row('turn', { type: 'turn', state: 'completed' })
      row('thinking', { type: 'thinking', phase: 'complete', text: 'Fictional turn complete.' })
    }
  })
  for (let n = 0; n < N; n++) {
    one(n)
    if (n % 50 === 49) line('seeded', n + 1)
  }
  store.create({ id: 'outside', provider: 'codex', profileId: 'brobot', cwd: directory, approvalMode: 'ask' })
}

/** A piece with a file in `share` of the conversations; the tree's messages to an outside receiver in `sentShare` of them. */
function addFiles(db: AppDatabase, share: number, sentShare: number, messagesEach: number): { files: number; sent: number } {
  let files = 0
  let sent = 0
  const work = db.prepare('INSERT INTO work (id, parent_id, number, owner_session_id, title, created_at) VALUES (?, NULL, ?, ?, ?, 1000)')
  const resource = db.prepare("INSERT INTO work_resource (id, work_id, role, name, sha256, bytes, created_at) VALUES (?, ?, 'input', ?, ?, 1, 1000)")
  const ev = db.prepare('INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, 1000)')
  const next = db.prepare('SELECT coalesce(max(ordinal), -1) + 1 AS n FROM events WHERE session_id = ?')
  db.transaction(() => {
    const root = db.prepare('SELECT id FROM work WHERE owner_session_id = ? AND parent_id IS NULL')
    const pieceOf = (owner: string, number: number): string => {
      const found = root.get(owner) as { id: string } | undefined
      if (found !== undefined) return found.id
      work.run(`work-${owner}`, number, owner, `piece of ${owner}`)
      return `work-${owner}`
    }
    pieceOf('outside', 1_999_999)
    for (let n = 0; n < N; n++) {
      if (n >= Math.ceil(N * share)) break
      const id = `tree-${n}`
      const piece = pieceOf(id, 2_000_000 + n)
      resource.run(`res_${String(n).padStart(32, '0')}`, piece, `file-${n}.md`, SHA.slice(0, 63) + String(n % 10))
      files++
      if (n < Math.ceil(N * sentShare)) {
        let ordinal = (next.get(id) as { n: number }).n
        for (let m = 0; m < messagesEach; m++) {
          ev.run(`${id}-sent-${m}`, id, ordinal++, 'message_sent', JSON.stringify({ type: 'message_sent', to: 'outside', text: 'here is the file', messageId: `m-${m}` }))
          sent++
        }
      }
    }
  })()
  return { files, sent }
}

it('times a tree delete with files, by variant', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'tree-files-'))
  const seedFile = join(folder, 'seed.sqlite')
  try {
    const seed = openDatabase(seedFile)
    applyMigrations(seed, migrations)
    let t = performance.now()
    seedTree(seed, folder)
    createRoutingParentIndex(seed, () => undefined)
    seed.pragma('wal_checkpoint(TRUNCATE)')
    const rows = (seed.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n
    line('seeded', N, 'conversations,', rows, 'events,', Math.round(statSync(seedFile).size / 1e6), 'MB in', Math.round(performance.now() - t), 'ms')
    seed.close()

    const variants: { name: string; share: number; sentShare: number; messages: number }[] = [
      { name: 'no files', share: 0, sentShare: 0, messages: 0 },
      { name: 'one file in the tree', share: 1 / N, sentShare: 0, messages: 0 },
      { name: 'a file in every conversation, none sent on', share: 1, sentShare: 0, messages: 0 },
      { name: 'a file in every conversation, 10% sent on (20 messages each)', share: 1, sentShare: 0.1, messages: 20 },
    ]
    for (const variant of variants.filter((v) => process.env.BENCH_SKIP_NOFILES !== '1' || v.share > 0)) {
      const file = join(folder, `v.sqlite`)
      rmSync(file, { force: true })
      rmSync(`${file}-wal`, { force: true })
      rmSync(`${file}-shm`, { force: true })
      copyFileSync(seedFile, file)
      const db = openDatabase(file)
      const added = variant.share > 0 ? addFiles(db, variant.share, variant.sentShare, variant.messages) : { files: 0, sent: 0 }
      const store = createSessionStore(db, () => 1000)
      store.routedRequestsOf('tree-0')
      watchProviderWalls(db)
      windowWriterSampler(db, () => true)({ kind: 'listing' } as never)
      pastWorkSource(db, 'tree-0')
      const tree = store.conversationTree('tree-0')
      const batch: Record<string, number[]> = { 'what-the-window-does-not-show': [], 'the-rest': [] }
      const wholeBegan = performance.now()
      let handOver = 0
      if (process.env.BENCH_HANDOVER === '1') {
        t = performance.now()
        ;(store as unknown as { handFilesOver(tree: string[]): void }).handFilesOver(tree)
        handOver = performance.now() - t
      }
      for (const stage of ['what-the-window-does-not-show', 'the-rest'] as const)
        for (const id of tree) for (;;) {
          t = performance.now()
          const n = store.removeRowsBeforeTheDelete(id, tree, stage)
          if (n === 0) break
          batch[stage]!.push(performance.now() - t)
          await nextTurn()
        }
      const left = (db.prepare(`SELECT count(*) AS n FROM events WHERE session_id IN (SELECT value FROM json_each(?))`).get(JSON.stringify(tree)) as { n: number }).n
      // The statements of the one transaction, timed by their text.
      const spent = new Map<string, { ms: number; calls: number }>()
      const prepare = db.prepare.bind(db)
      ;(db as unknown as { prepare: unknown }).prepare = (sql: string) => {
        const statement = prepare(sql) as unknown as Record<string, (...args: unknown[]) => unknown>
        const key = sql.replace(/\s+/g, ' ').trim().slice(0, 90)
        for (const method of ['run', 'all', 'get']) {
          const original = statement[method]!.bind(statement)
          statement[method] = (...args: unknown[]) => {
            const began = performance.now()
            const out = original(...args)
            const row = spent.get(key) ?? { ms: 0, calls: 0 }
            row.ms += performance.now() - began
            row.calls++
            spent.set(key, row)
            return out
          }
        }
        return statement
      }
      for (const owner of tree) store.openPiecesOf(owner)
      t = performance.now()
      store.deleteTheTree(tree)
      const transaction = performance.now() - t
      ;(db as unknown as { prepare: unknown }).prepare = prepare
      const sum = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0))
      const longest = (a: number[]) => Math.round(Math.max(0, ...a))
      line('VARIANT', variant.name, JSON.stringify(added))
      line('  hand-over:', Math.round(handOver), 'ms')
      line('  stage 1:', batch['what-the-window-does-not-show']!.length, 'batches, longest', longest(batch['what-the-window-does-not-show']!), 'ms, sum', sum(batch['what-the-window-does-not-show']!), 'ms')
      line('  stage 2:', batch['the-rest']!.length, 'batches, longest', longest(batch['the-rest']!), 'ms, sum', sum(batch['the-rest']!), 'ms')
      line('  rows left for the transaction:', left)
      line('  THE TRANSACTION (main blocked):', Math.round(transaction), 'ms; whole delete', Math.round(performance.now() - wholeBegan), 'ms')
      for (const [key, row] of [...spent.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 6))
        line('    ', Math.round(row.ms), 'ms /', row.calls, 'calls:', key)
      db.close()
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}, 7_200_000)
