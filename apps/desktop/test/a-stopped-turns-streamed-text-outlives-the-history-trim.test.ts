import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { trimOldEvents } from '../src/main/db/event-retention'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const folder = mkdtempSync(join(tmpdir(), 'fictional-stopped-stream-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 17)
const OLD = NOW - 10 * DAY

/**
 * A made-up conversation, ten days old. Its first turn was stopped while the answer streamed, so the
 * streamed text is all the conversation holds of that answer: no authoritative message followed.
 * Later turns streamed and completed, each confirmed by its message.
 */
function aConversation(file: string) {
  const db = openDatabase(file)
  applyMigrations(db, migrations)
  db.prepare(
    `INSERT INTO provider_session (id, provider, cwd, status, created_at, updated_at)
     VALUES ('fictional', 'claude', '/', 'idle', 0, 0)`,
  ).run()
  const event = db.prepare(`INSERT INTO events (id, session_id, ordinal, type, payload, created_at)
    VALUES (?, 'fictional', ?, ?, ?, ?)`)
  let ordinal = 0
  const put = (id: string, payload: { type: string } & Record<string, unknown>) =>
    event.run(id, ordinal++, payload.type, JSON.stringify(payload), OLD + ordinal)
  db.transaction(() => {
    put('stopped-ask', { type: 'user_turn', text: 'What colour is the square?' })
    put('stopped-stream', { type: 'assistant_delta', text: 'The square is blue, and the circle' })
    put('stopped-end', { type: 'turn', state: 'interrupted' })
    for (let turn = 0; turn < 110; turn++) {
      put(`ask-${turn}`, { type: 'user_turn', text: `Fictional question ${turn}` })
      for (let piece = 0; piece < 10; piece++)
        put(`stream-${turn}-${piece}`, { type: 'assistant_delta', text: `part ${piece} ` })
      put(`answer-${turn}`, { type: 'assistant_message', text: `Fictional answer ${turn}` })
      put(`end-${turn}`, { type: 'turn', state: 'completed' })
    }
  })()
  db.close()
}

async function selectedByTheTrim(file: string): Promise<Set<string>> {
  const selected = new Set<string>()
  await trimOldEvents(
    file,
    () => false,
    async (batch) => {
      for (const id of batch.ids) selected.add(id)
      return { changed: batch.ids.length, durationMs: 0 }
    },
    NOW,
  )
  return selected
}

it('trims streamed pieces a completed turn confirmed with its message (control)', async () => {
  const file = join(folder, 'control.sqlite')
  aConversation(file)
  const selected = await selectedByTheTrim(file)
  expect(selected.has('stream-0-0')).toBe(true)
  expect(selected.has('answer-0')).toBe(false)
})

it("keeps a stopped turn's streamed text, the only record of the answer the person saw", async () => {
  const file = join(folder, 'stopped.sqlite')
  aConversation(file)
  const selected = await selectedByTheTrim(file)
  expect(selected.has('stopped-ask')).toBe(false)
  expect(selected.has('stopped-stream')).toBe(false)
})
