import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const scratch = hostsOverAScratchDatabase('fictional-model-save-')

it.each([
  { title: 'keeps the last complete model and effort after a failed save and quit', retry: false },
  { title: 'saves the complete model and effort when the failed save is retried', retry: true },
])('$title', async ({ retry }) => {
  const host = scratch.host()
  const window = new RecordingSink('webContents:1')
  const before = { model: 'fake-claude-a', reasoningEffort: 'high' }
  const after = { model: 'fake-claude-b', reasoningEffort: null }
  const { sessionId } = await host.createSession({ provider: 'claude', ...before }, window)
  expect(scratch.store.whatItRunsOn(sessionId)).toMatchObject(before)

  scratch.db.exec(`
    CREATE TEMP TRIGGER stop_model_save BEFORE UPDATE OF model ON provider_session
    WHEN NEW.model = 'fake-claude-b'
    BEGIN SELECT RAISE(ABORT, 'fictional model write was interrupted'); END
  `)
  try {
    await expect(
      host.setSessionSetting(sessionId, { kind: 'model', model: 'fake-claude-b' }, window),
    ).rejects.toThrow('fictional model write was interrupted')
  } finally {
    scratch.db.exec('DROP TRIGGER stop_model_save')
  }

  if (retry) await host.setSessionSetting(sessionId, { kind: 'model', model: after.model }, window)

  await host.closeAll()
  scratch.db.close()
  const db = scratch.alsoClose(openDatabase(join(scratch.dir, 'brobot2.sqlite')))
  const store = createSessionStore(db)
  expect(store.whatItRunsOn(sessionId)).toMatchObject(retry ? after : before)
})
