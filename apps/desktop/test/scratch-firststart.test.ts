// Scratch (never merged): the first start of the 0.2.82 code over a database as 0.2.71 leaves it, on
// made-up data. Modes (FS_MODE): seed (build the workspace, then drop the six indexes 0.2.71 lacks),
// reset (drop them again), start (what the storage worker does at open, timed per index, then the
// window's first listing), check (integrity and the indexes present).
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { createSessionStore } from '../src/main/db/session-store'
import { PIECES_COVER_INDEX, QUESTIONS_COVER_INDEX, ROUTED_COVER_INDEX } from '../src/main/db/fold-cover-indexes'
import { LAST_ENDING_INDEX } from '../src/main/db/last-ending-index'
import { ROUTED_STATUS_INDEX } from '../src/main/db/routed-status-index'
import { TURN_FOLD_INDEX } from '../src/main/db/turn-fold-index'
import { startAWindowReader } from './helpers/start-a-window-reader'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const MODE = process.env.FS_MODE ?? 'start'
const FILE = process.env.FS_FILE ?? '/tmp/fs/brobot2.sqlite'
const CONVERSATIONS = Number(process.env.FS_CONV ?? 20)
const TURNS = Number(process.env.FS_TURNS ?? 59)
const line = (...parts: unknown[]) => console.log('FS', ...parts)
const NEW_SINCE_0271 = [
  TURN_FOLD_INDEX.name,
  ROUTED_STATUS_INDEX.name,
  PIECES_COVER_INDEX.name,
  ROUTED_COVER_INDEX.name,
  QUESTIONS_COVER_INDEX.name,
  LAST_ENDING_INDEX.name,
]

function seed(db: AppDatabase, directory: string): void {
  const store = createSessionStore(db, () => 1000)
  const insert = db.prepare(
    'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, ?)',
  )
  const turn = db.prepare(
    "INSERT INTO turn (id, session_id, generation, ordinal, prompt, opened_at, closed_at, end_reason) VALUES (?, ?, 0, ?, ?, ?, ?, 'completed')",
  )
  const words = 'This fictional conversation checks a recorded implementation and explains the next change. '.repeat(20)
  const delta = JSON.stringify({ type: 'assistant_delta', text: words })
  const roots = Math.min(8, CONVERSATIONS)
  const owner = db.transaction((n: number) => {
    const id = `fictional-scale-${n}`
    store.create({ id, provider: 'codex', profileId: 'brobot', cwd: directory, approvalMode: 'ask', ...(n < roots ? {} : { parentSessionId: `fictional-scale-${n % roots}` }) })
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
  for (let n = 0; n < CONVERSATIONS; n++) owner(n)
}

/** What an app quit in the middle of work leaves: a turn open, a message waiting, a question open, a reminder due. */
function states(db: AppDatabase, directory: string): void {
  const store = createSessionStore(db, () => 1000)
  const add = (id: string) => store.create({ id, provider: 'codex', profileId: 'brobot', cwd: directory, approvalMode: 'ask' })
  const row = db.prepare('INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, 1000)')
  const put = (id: string, ordinal: number, payload: Record<string, unknown>) => row.run(`${id}-${ordinal}`, id, ordinal, payload.type, JSON.stringify(payload))
  db.transaction(() => {
    add('state-busy')
    put('state-busy', 0, { type: 'launched' })
    put('state-busy', 1, { type: 'user_turn', text: 'A made-up request.', sent: 'A made-up request.' })
    for (let n = 2; n < 7; n++) put('state-busy', n, { type: 'assistant_delta', text: 'Working on it' })
    db.prepare("INSERT INTO turn (id, session_id, generation, ordinal, prompt, opened_at, closed_at, end_reason) VALUES ('state-busy-turn', 'state-busy', 0, 0, 'A made-up request.', 1000, NULL, NULL)").run()
    db.prepare("UPDATE provider_session SET status = 'running' WHERE id = 'state-busy'").run()
    add('state-waiting')
    put('state-waiting', 0, { type: 'message_queued', messageId: 'wait-1', text: 'A made-up note that is still waiting.', kind: 'work' })
    add('state-question')
    put('state-question', 0, { type: 'question_asked', requestId: 'q-1', prompt: 'Which?', context: 'A made-up question.', questions: [{ id: 'choice', prompt: 'Which?', options: ['Keep', 'Change'] }] })
    put('state-question', 1, { type: 'request_routed', requestId: 'q-1', to: 'a-person', parent: null })
    add('state-reminder')
    db.prepare("INSERT INTO scheduled_work (id, kind, sender, recipient, parent, title, body, next_due_at, daily_at, every_hours) VALUES ('state-reminder-1', 'reminder', 'state-reminder', NULL, NULL, 'A made-up reminder', 'Due long ago.', 1000, NULL, NULL)").run()
  })()
}

function drop(db: AppDatabase): void {
  for (const name of NEW_SINCE_0271) db.exec(`DROP INDEX IF EXISTS ${name}`)
  db.pragma('wal_checkpoint(TRUNCATE)')
}

it(`first start, mode ${MODE}`, async () => {
  mkdirSync(dirname(FILE), { recursive: true })
  if (MODE === 'seed') {
    const began = performance.now()
    const db = openDatabase(FILE)
    applyMigrations(db, migrations)
    seed(db, dirname(FILE))
    line('seeded', CONVERSATIONS, 'conversations in', Math.round(performance.now() - began), 'ms')
    createRoutingParentIndex(db, console.warn, (said) => line('(as built when seeding)', said))
    drop(db)
    db.close()
    line('file', Math.round(statSync(FILE).size / 1e6), 'MB, 0.2.71 state')
    return
  }
  if (MODE === 'fill') {
    // Made-up conversations into the database an older build wrote: no migrations, nothing dropped.
    const db = openDatabase(FILE, { fileMustExist: true })
    seed(db, dirname(FILE))
    if (process.env.FS_STATES === '1') states(db, dirname(FILE))
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.close()
    line('filled with', CONVERSATIONS, 'conversations;', Math.round(statSync(FILE).size / 1e6), 'MB')
    return
  }
  if (MODE === 'reset') {
    const db = openDatabase(FILE, { fileMustExist: true })
    drop(db)
    db.close()
    line('reset to the 0.2.71 state')
    return
  }
  if (MODE === 'check') {
    const db = openDatabase(FILE, { fileMustExist: true })
    const began = performance.now()
    const quick = db.pragma('quick_check', { simple: true })
    line('quick_check', quick, 'in', Math.round(performance.now() - began), 'ms')
    const names = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (${NEW_SINCE_0271.map((n) => `'${n}'`).join(',')})`).all() as { name: string }[]).map(({ name }) => name)
    line('new indexes present', names.length, 'of', NEW_SINCE_0271.length, names.join(','))
    db.close()
    return
  }
  // start: what the storage worker does at open, and then the window's first listing
  const began = performance.now()
  const db = openDatabase(FILE, { fileMustExist: true })
  applyMigrations(db, migrations)
  line('migrations done at', Math.round(performance.now() - began), 'ms')
  if (process.env.FS_MARK !== undefined) writeFileSync(process.env.FS_MARK, 'building')
  for (const one of (process.env.FS_PRAGMAS ?? '').split(';').filter(Boolean)) db.pragma(one)
  createRoutingParentIndex(db, console.warn, (said) => line(said, `(at ${Math.round(performance.now() - began)} ms)`))
  const opened = performance.now() - began
  line('open done in', Math.round(opened), 'ms')
  db.close()
  if (process.env.FS_LIST === '1') {
    const reader = await startAWindowReader(FILE, join(dirname(FILE), 'bundle'), 'window-reader.worker.cjs')
    const listed = performance.now()
    await reader.read({ kind: 'listing' })
    line('first listing took', Math.round(performance.now() - listed), 'ms; usable at', Math.round(opened + performance.now() - listed), 'ms')
    await reader.close()
  }
}, 7_200_000)
