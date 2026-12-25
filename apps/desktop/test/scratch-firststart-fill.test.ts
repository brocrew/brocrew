// Scratch (never merged): made-up conversations into the database a released build wrote, with the app closed.
// FS_FILE = the database, FS_CONV = how many conversations. No migration is run and nothing is dropped.
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { applyMigrations } from '../src/main/db/migrate'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

const FILE = process.env.FS_FILE ?? '/tmp/fs/brobot2.sqlite'
const CONVERSATIONS = Number(process.env.FS_CONV ?? 20)
const TURNS = Number(process.env.FS_TURNS ?? 59)
const line = (...parts: unknown[]) => console.log('FS', ...parts)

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


it('fills the database with made-up conversations', () => {
  const began = performance.now()
  if (process.env.FS_CREATE === '1' && !existsSync(FILE)) {
    mkdirSync(dirname(FILE), { recursive: true })
    const fresh = openDatabase(FILE)
    applyMigrations(fresh, migrations)
    fresh.close()
  }
  const db = openDatabase(FILE, { fileMustExist: true })
  seed(db, dirname(FILE))
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
  line('filled with', CONVERSATIONS, 'conversations in', Math.round(performance.now() - began), 'ms;', Math.round(statSync(FILE).size / 1e6), 'MB')
}, 7_200_000)
