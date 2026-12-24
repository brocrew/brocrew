import { afterEach, beforeAll, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AppDatabase } from '../src/main/db/connection'
import { openWorkspaceDatabase } from '../src/main/db/open-workspace-database'
import { buildLineage, type BuildMigration } from '../src/main/recovery/database-facts'
import {
  QUEUED_ROWS_OF_A_MESSAGE,
  QUEUED_ROWS_OF_MESSAGES,
} from '../src/main/db/queued-message-rows'
import { createSessionStore } from '../src/main/db/session-store'

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
let build: readonly BuildMigration[]
let root: string | undefined
let db: AppDatabase | undefined
beforeAll(async () => {
  build = await buildLineage(migrations)
})
afterEach(() => {
  if (db?.open) db.close()
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  root = undefined
})

function aWorkspaceWithQueuedMessages(count: number): AppDatabase {
  root = mkdtempSync(join(tmpdir(), 'queued-lookup-'))
  db = openWorkspaceDatabase({
    file: join(root, 'brobot2.sqlite'),
    folder: root,
    existing: false,
    migrationsFolder: migrations,
    build,
  })
  db.prepare(
    `INSERT INTO provider_session (id, provider, cwd, status, created_at, updated_at)
       VALUES ('S', 'claude', '/', 'idle', 1, 1)`,
  ).run()
  db.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
     INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     SELECT 'q' || i, 'S', 0, i * 2, 'message_queued',
            json_object('type', 'message_queued', 'messageId', 'm' || i, 'text', 'hello'), 1
       FROM n
     UNION ALL
     SELECT 'u' || i, 'S', 0, i * 2 + 1, 'message_unqueued',
            json_object('type', 'message_unqueued', 'messageId', 'm' || i, 'reason', 'sent'), 1
       FROM n`,
  ).run(count - 1)
  return db
}

it('looks a queued message up by its id through the one index on queue rows, whatever the history', () => {
  const found = aWorkspaceWithQueuedMessages(2_000)
  const lookup = found.prepare(
    `SELECT generation, ordinal, payload ${QUEUED_ROWS_OF_A_MESSAGE}
      ORDER BY generation DESC, ordinal DESC LIMIT 1`,
  )
  const plan = (
    found
      .prepare(
        `EXPLAIN QUERY PLAN SELECT generation, ordinal, payload ${QUEUED_ROWS_OF_A_MESSAGE}
          ORDER BY generation DESC, ordinal DESC LIMIT 1`,
      )
      .all({ target: 'S', messageId: 'm5' }) as { detail: string }[]
  ).map((row) => row.detail)
  // Searched by the conversation and by the message id, not walked: both keys are equalities.
  expect(plan.join('\n')).toMatch(
    /SEARCH .* USING INDEX events_queued_message_idx \(session_id=\? AND .+=\?/,
  )
  expect(plan.join('\n')).not.toMatch(/SCAN/)
  expect(lookup.get({ target: 'S', messageId: 'm5' })).toMatchObject({ ordinal: 11 })
  expect(lookup.get({ target: 'S', messageId: 'nothing' })).toBeUndefined()
})

it('looks several messages up through the same index, and by a walk only while it is not built', () => {
  const found = aWorkspaceWithQueuedMessages(2_000)
  const plan = found
    .prepare(`EXPLAIN QUERY PLAN ${QUEUED_ROWS_OF_MESSAGES}`)
    .all({ target: 'S', messageIds: '["m5"]' })
    .map((row) => (row as { detail: string }).detail)
  expect(plan.join('\n')).toMatch(
    /SEARCH events USING INDEX events_queued_message_idx \(session_id=\? AND .+=\?/,
  )
  const ask = [
    { to: 'S', messageId: 'm5' },
    { to: 'S', messageId: 'nothing' },
    { to: 'elsewhere', messageId: 'm5' },
  ]
  const answer = ['sent', 'not-found', 'not-found']
  expect(createSessionStore(found, () => 1).whatBecameOfHeldMessages(ask)).toEqual(answer)
  found.exec('DROP INDEX events_queued_message_idx')
  expect(createSessionStore(found, () => 1).whatBecameOfHeldMessages(ask)).toEqual(answer)
})

it('does not take a queue row whose message id is not text for the message with that id as text', () => {
  const found = aWorkspaceWithQueuedMessages(3)
  found
    .prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
         VALUES ('odd', 'S', 0, 100, 'message_queued', '{"type":"message_queued","messageId":[],"text":"hello"}', 1)`,
    )
    .run()
  const store = createSessionStore(found, () => 1)
  expect(store.queuedPromptProgress('S', '[]', 'an-answer-is-still-owed')).toBe('missing')
  expect(store.queuedPromptProgress('S', 'm1', 'an-answer-is-still-owed')).not.toBe('missing')
})

it('still finds a queued message while the index on queue rows is not built', () => {
  const found = aWorkspaceWithQueuedMessages(3)
  found.exec('DROP INDEX events_queued_message_idx')
  const store = createSessionStore(found, () => 1)
  expect(store.queuedPromptProgress('S', 'm1', 'an-answer-is-still-owed')).not.toBe('missing')
  expect(store.queuedPromptProgress('S', 'nothing', 'an-answer-is-still-owed')).toBe('missing')
})
