import { fixtureHostDeps } from './lib/host-fixture'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { ancestryHostDeps } from './lib/work-ancestry-fixture'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
let folder: string
let db: AppDatabase
let host: RuntimeHost
let database: ReturnType<typeof composeSqliteHostDatabase>

function barrier() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'fictional-notes-reader-'))
  db = openDatabase(':memory:')
  applyMigrations(db, migrations)
  const store = createSessionStore(db)
  store.create({
    id: 'notes-session',
    profileId: 'notes-agent',
    provider: 'codex',
    cwd: folder,
    approvalMode: 'ask',
  })
  let sequence = 0
  const newSessionId = () => 'fictional-notes-' + ++sequence
  database = composeSqliteHostDatabase(db, store, folder, Date.now, {
    startEventRetention() {
      throw new Error('this notes fixture does not start retention')
    },
    drainReaders: () => host.closeAll(),
  }, newSessionId)
  host = await RuntimeHost.create(fixtureHostDeps({
    ...database,
    databaseCompletions: database.completions,
    store,
    newSessionId,
    createRuntime: () => new FakeRuntime('codex'),
    ...ancestryHostDeps(folder),
  }))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await host.closeAll()
  await database.completions.seal()
  await database.lifecycle.close()
  rmSync(folder, { recursive: true, force: true })
})

it('does not invoke the UI notes read before an earlier committed save is acknowledged', async () => {
  const entered = barrier()
  const acknowledgement = barrier()
  const read = vi.spyOn(database.notes, 'ownNotesOf')
  const saving = database.completions.accept(
    async () => {
      const saved = await database.notes.writeOwnNotes(
        'notes-agent',
        { expectedVersion: 0, text: 'Kept exactly.', why: 'A fictional request.' },
        { who: 'an-agent', agent: 'notes-session' },
        100,
      )
      entered.release()
      await acknowledgement.promise
      return saved
    },
    () => undefined,
  )
  await entered.promise
  const reading = host.agentOwnNotes('NOTES-AGENT')
  try {
    expect(read).not.toHaveBeenCalled()
    acknowledgement.release()
    expect((await reading)?.versions[0]).toMatchObject({ version: 1, text: 'Kept exactly.' })
    expect(read).toHaveBeenCalledExactlyOnceWith('notes-agent')
    expect(await saving).toMatchObject({ version: 1 })
  } finally {
    acknowledgement.release()
    await Promise.allSettled([saving, reading])
  }
})

it('holds the later unread read behind the current page reply', async () => {
  const entered = barrier()
  const acknowledgement = barrier()
  const nativeRead = database.notes.ownNotesOf.bind(database.notes)
  vi.spyOn(database.notes, 'ownNotesOf').mockImplementation(async (profile) => {
    const result = await nativeRead(profile)
    entered.release()
    await acknowledgement.promise
    return result
  })
  const unread = vi.spyOn(database.notes, 'ownNotesUnread')
  const reading = host.agentOwnNotes('notes-agent')
  await entered.promise
  const next = host.agentOwnNotesUnread('NOTES-AGENT')
  try {
    expect(unread).not.toHaveBeenCalled()
    acknowledgement.release()
    await reading
    expect(await next).toEqual({ seenThrough: 0, newestAgentVersion: 0, unread: false })
    expect(unread).toHaveBeenCalledExactlyOnceWith('notes-agent')
  } finally {
    acknowledgement.release()
    await Promise.allSettled([reading, next])
  }
})

it('returns the original read error and still admits the next UI read', async () => {
  const cause = new Error('fictional notes read failed')
  vi.spyOn(database.notes, 'ownNotesOf').mockRejectedValueOnce(cause)
  await expect(host.agentOwnNotes('notes-agent')).rejects.toBe(cause)
  await expect(host.agentOwnNotesUnread('notes-agent')).resolves.toEqual({
    seenThrough: 0,
    newestAgentVersion: 0,
    unread: false,
  })
})
