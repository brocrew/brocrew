// Add only fictional rows to the workspace made by the public installer.
import { statSync } from 'node:fs'
import { dirname } from 'node:path'
import { it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'

const FILE = process.env.FS_FILE!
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
    db.prepare("UPDATE provider_session SET status = 'working' WHERE id = 'state-busy'").run()
    add('state-waiting')
    put('state-waiting', 0, { type: 'message_queued', messageId: 'wait-1', text: 'A made-up note that is still waiting.', kind: 'work' })
    add('state-question')
    put('state-question', 0, { type: 'question_asked', requestId: 'q-1', prompt: 'Which?', context: 'A made-up question.', questions: [{ id: 'choice', prompt: 'Which?', options: ['Keep', 'Change'] }] })
    put('state-question', 1, { type: 'request_routed', requestId: 'q-1', to: 'a-person', parent: null })
    add('state-reminder')
    db.prepare("INSERT INTO scheduled_work (id, kind, sender, recipient, parent, title, body, next_due_at, daily_at, every_hours) VALUES ('state-reminder-1', 'reminder', 'state-reminder', NULL, NULL, 'A made-up reminder', 'Due long ago.', 1000, NULL, NULL)").run()
  })()
}

it('fills the fictional workspace', () => {
    // Made-up conversations into the database an older build wrote: no migrations, nothing dropped.
    const db = openDatabase(FILE, { fileMustExist: true })
    seed(db, dirname(FILE))
    if (process.env.FS_STATES === '1') states(db, dirname(FILE))
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.close()
    line('filled with', CONVERSATIONS, 'conversations;', Math.round(statSync(FILE).size / 1e6), 'MB')
}, 7_200_000)
