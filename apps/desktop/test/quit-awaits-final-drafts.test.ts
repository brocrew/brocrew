import { RecordingSink } from './lib/host-fixture'
import Database from 'better-sqlite3'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createAppLifetime } from '../src/main/app-lifetime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { createSqliteDraftStorage } from '../src/main/database/sqlite/workspace/drafts'
import { scheduleAttemptsIn } from '../src/main/schedule-attempts-file'
import { createDraftWriter, requestLastDraftSaves } from '../src/main/drafts-file'
import { LAUNCHER_SLOT } from '../src/shared/saved-drafts'
import { closeDatabase } from '../src/main/db/close-database'
import { WindowWorkerReader } from '../src/main/db/window-worker-reader'
import { createSessionStore } from '../src/main/db/session-store'
import { aLibraryHost } from './helpers/files-library-fixture'
import { fixtureDatabase } from './lib/host-fixture'
import { deferred } from './helpers/quit-open-list-cases'

let folder: string
let database: AppDatabase
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (database?.open) database.close()
  if (folder) rmSync(folder, { recursive: true, force: true })
})

function reader(token: string) {
  const frame = {
    frameToken: token,
    detached: false,
    isDestroyed: vi.fn(() => false),
    send: vi.fn(),
  }
  const contents = Object.assign(new EventEmitter(), { mainFrame: frame, isDestroyed: () => false })
  return { contents, token, frame }
}

function fixture(
  readers = [reader('main')],
  lifetimeDb?: (directory: string) => {
    db: AppDatabase
    closeAllSessions: () => Promise<void>
    closeWriter: () => void
  },
) {
  folder = mkdtempSync(join(tmpdir(), 'quit-drafts-'))
  const owned = lifetimeDb?.(folder)
  database = owned?.db ?? openDatabase(join(folder, 'drafts.sqlite'))
  const file = database.name
  if (!owned) database.exec('CREATE TABLE draft (slot TEXT PRIMARY KEY, entry TEXT NOT NULL)')
  const storage = createSqliteDraftStorage(database)
  const writer = createDraftWriter(storage)
  const quit = vi.fn()
  const exit = vi.fn()
  const lifetime = createAppLifetime({
    announceClosing: () => {},
    stopArchiveWork: () => {},
    closeAllSessions: owned?.closeAllSessions ?? (async () => {}),
    keepUnsentDrafts: async () => {
      const result = await requestLastDraftSaves(writer, readers, 'last-draft')
      if (result !== 'saved') throw new Error('Drafts were not saved')
    },
    drainArchiveWork: async () => {},
    closeDatabase: owned?.closeWriter ?? (() => database.close()),
    quit,
    exit,
    armLastResort: vi.fn(),
    now: () => Date.now(),
    log: vi.fn(),
  })
  return { file, storage, writer, quit, exit, lifetime }
}

const lastBook = {
  drafts: [{ slot: LAUNCHER_SLOT, text: 'the last words typed', attached: [] }],
  last: true,
}
const event = { preventDefault: () => {} }

it('keeps the database and window open past the old deadline, then saves before quitting', async () => {
  vi.useFakeTimers()
  const { file, writer, quit, lifetime } = fixture()
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(1500)
  expect(database.open).toBe(true)
  expect(quit).not.toHaveBeenCalled()
  await writer.write(lastBook, 'main')
  await vi.runAllTimersAsync()
  await lifetime.shuttingDown
  expect(quit).toHaveBeenCalledOnce()
  database = openDatabase(file)
  expect(createSqliteDraftStorage(database).read()).toEqual({ version: 1, drafts: lastBook.drafts })
})

it.each([
  ['a quit', 'beforeQuit'],
  ['an update', 'prepareForQuit'],
] as const)('ends %s without the last book of a window that never answers', async (_what, way) => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const frozen = reader('main')
  const { file, writer, lifetime } = fixture([frozen])
  await writer.write({ drafts: lastBook.drafts }, 'main')
  void lifetime[way](event)
  await vi.advanceTimersByTimeAsync(19_000)
  expect(frozen.frame.send).toHaveBeenCalledOnce()
  expect(database.open).toBe(true)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(database.open).toBe(false)
  database = openDatabase(file)
  expect(createSqliteDraftStorage(database).read()).toEqual({ version: 1, drafts: lastBook.drafts })
})

it.each([
  ['closes in order', 'slow sessions', 12_000, 0, false],
  ['closes in order', 'a slow read of the drafts', 2_000, 12_000, false],
  ['stays open over a failed save', 'slow sessions', 12_000, 0, true],
])('%s after a second quit, %s and a frozen window', async (_what, _slow, ms, reads, fails) => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { storage, writer, quit, exit, lifetime } = fixture(
    [reader('frozen'), reader('main')],
    (directory) => {
      const db = openDatabase(join(directory, 'drafts.sqlite'))
      db.exec('CREATE TABLE draft (slot TEXT PRIMARY KEY, entry TEXT NOT NULL)')
      return {
        db,
        closeAllSessions: () => new Promise((resolve) => setTimeout(resolve, ms)),
        closeWriter: () => db.close(),
      }
    },
  )
  if (fails)
    database.exec(
      "CREATE TRIGGER no_save BEFORE INSERT ON draft BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    )
  const read = storage.read
  vi.spyOn(storage, 'read').mockImplementationOnce(() => {
    vi.advanceTimersByTime(reads)
    return read()
  })
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(1_000)
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(ms)
  await writer.write(lastBook, 'main')
  const ended = () => quit.mock.calls.length + exit.mock.calls.length > 0
  for (let second = 0; second < 60 && !ended(); second += 1)
    await vi.advanceTimersByTimeAsync(1_000)
  expect(exit).not.toHaveBeenCalled()
  expect(database.open).toBe(fails)
  expect(quit).toHaveBeenCalledTimes(fails ? 0 : 1)
})

it('finishes a save already being written when the wait for a window ends', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { file, storage, writer, quit, lifetime } = fixture()
  const commit = deferred()
  const persist = storage.persist
  vi.spyOn(storage, 'persist').mockImplementation(async (packet) => {
    await commit.promise
    return persist(packet)
  })
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(0)
  const saving = writer.write({ drafts: lastBook.drafts }, 'main')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(database.open).toBe(true)
  expect(quit).not.toHaveBeenCalled()
  commit.resolve()
  await saving
  await vi.runAllTimersAsync()
  await lifetime.shuttingDown
  expect(quit).toHaveBeenCalledOnce()
  database = openDatabase(file)
  expect(createSqliteDraftStorage(database).read()).toEqual({ version: 1, drafts: lastBook.drafts })
})

it('holds a failed save and allows quit to retry after the write failure is fixed', async () => {
  const { writer, quit, lifetime } = fixture()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  database.exec(
    "CREATE TRIGGER no_save BEFORE INSERT ON draft BEGIN SELECT RAISE(ABORT, 'disk full'); END",
  )
  lifetime.beforeQuit(event)
  await Promise.resolve()
  await Promise.resolve()
  await writer.write(lastBook, 'main')
  await lifetime.shuttingDown
  expect(database.open).toBe(true)
  expect(quit).not.toHaveBeenCalled()
  database.exec('DROP TRIGGER no_save')
  lifetime.beforeQuit(event)
  await Promise.resolve()
  await Promise.resolve()
  await writer.write(lastBook, 'main')
  await lifetime.shuttingDown
  expect(quit).toHaveBeenCalledOnce()
  expect(warn).toHaveBeenCalled()
})

it('clears the second quit deadline after a final draft write fails', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { file, writer, quit, exit, lifetime } = fixture()
  database.exec(
    "CREATE TRIGGER no_save BEFORE INSERT ON draft BEGIN SELECT RAISE(ABORT, 'disk full'); END",
  )
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(0)
  lifetime.beforeQuit(event)
  await writer.write(lastBook, 'main')
  await lifetime.shuttingDown
  await vi.advanceTimersByTimeAsync(20_000)
  expect(database.open).toBe(true)
  expect(exit).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()

  database.exec('DROP TRIGGER no_save')
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(0)
  await writer.write(lastBook, 'main')
  await vi.runAllTimersAsync()
  await lifetime.shuttingDown
  expect(quit).toHaveBeenCalledOnce()
  expect(exit).not.toHaveBeenCalled()
  database = openDatabase(file)
  expect(createSqliteDraftStorage(database).read()).toEqual({ version: 1, drafts: lastBook.drafts })
})

it('skips a disposed main frame even while its WebContents exists', async () => {
  const gone = reader('gone')
  gone.frame.isDestroyed.mockReturnValue(true)
  const { quit, lifetime } = fixture([gone])
  lifetime.beforeQuit(event)
  await lifetime.shuttingDown
  expect(gone.frame.send).not.toHaveBeenCalled()
  expect(quit).toHaveBeenCalledOnce()
})

it('finishes when Electron handles a disposed send without throwing or answering', async () => {
  const gone = reader('gone')
  gone.frame.send.mockImplementation(() => {
    gone.frame.isDestroyed.mockReturnValue(true)
  })
  const { quit, lifetime } = fixture([gone])
  lifetime.beforeQuit(event)
  await lifetime.shuttingDown
  expect(gone.frame.send).toHaveBeenCalledExactlyOnceWith('last-draft')
  expect(quit).toHaveBeenCalledOnce()
  expect(gone.contents.listenerCount('render-process-gone')).toBe(0)
})

it('retires only the vanished frame and still waits for the other window', async () => {
  vi.useFakeTimers()
  const gone = reader('gone')
  const live = reader('main')
  const { file, storage, writer, quit, lifetime } = fixture([gone, live])
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(0)
  expect(gone.frame.send).toHaveBeenCalledOnce()
  expect(live.frame.send).toHaveBeenCalledOnce()
  gone.contents.emit('render-process-gone')
  gone.contents.emit('destroyed')
  await writer.write({ drafts: [], last: true }, 'gone')
  await vi.advanceTimersByTimeAsync(1500)
  expect(quit).not.toHaveBeenCalled()
  expect(database.open).toBe(true)
  const commit = deferred()
  const persist = storage.persist
  const held = vi.spyOn(storage, 'persist').mockImplementation(async (packet) => {
    await commit.promise
    return persist(packet)
  })
  const saving = writer.write(lastBook, 'main')
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(held).toHaveBeenCalledOnce()
    expect(storage.read()).toEqual({ version: 1, drafts: [] })
    live.contents.emit('did-navigate')
    await vi.advanceTimersByTimeAsync(1500)
    expect(database.open).toBe(true)
    expect(quit).not.toHaveBeenCalled()
  } finally {
    commit.resolve()
    await saving
  }
  await vi.runAllTimersAsync()
  await lifetime.shuttingDown
  expect(quit).toHaveBeenCalledOnce()
  expect(live.contents.listenerCount('render-process-gone')).toBe(0)
  database = openDatabase(file)
  expect(createSqliteDraftStorage(database).read()).toEqual({ version: 1, drafts: lastBook.drafts })
})

it('waits for reader exit and the final frame commit before checkpointing the same writer', async () => {
  const frame = reader('main')
  const stopping = deferred()
  const worker = Object.assign(new EventEmitter(), {
    postMessage: (message: unknown) => {
      if ((message as { type: string }).type === 'close') stopping.resolve()
    },
    terminate: vi.fn(async () => 0),
  })
  const checkedClose = vi.fn(closeDatabase)
  const workerReader = new WindowWorkerReader(worker)
  const allowDelete = deferred()
  const attemptWriting = deferred()
  const allowAttemptSave = deferred()
  let deletion: Promise<unknown> | undefined
  const { file, storage, writer, lifetime, quit } = fixture([frame], (directory) => {
    const db = fixtureDatabase(directory)
    const store = createSessionStore(db)
    store.create({
      id: 'to-delete',
      profileId: 'fictional-agent',
      provider: 'codex',
      cwd: directory,
      approvalMode: 'ask',
    })
    const attempts = scheduleAttemptsIn(db)
    attempts.write({
      conversations: {
        'to-delete': {
          attempts: [],
          admittedAt: null,
          told: [],
          runs: {},
          notStartedSaid: {},
          at: 1,
        },
      },
    })
    const host = aLibraryHost(directory, {
      store,
      windowReader: workerReader,
      scheduleAttempts: {
        read: attempts.read,
        async write(value) {
          attemptWriting.resolve()
          await allowAttemptSave.promise
          attempts.write(value)
        },
      },
    })
    vi.spyOn(host, 'close').mockImplementationOnce(() => allowDelete.promise)
    deletion = host.deleteConversation('to-delete', ['records'], new RecordingSink('webContents:1'))
    return { db, closeAllSessions: () => host.closeAll(), closeWriter: () => checkedClose(db) }
  })
  const connection = new Database(file, { readonly: true })
  const requested = deferred()
  frame.frame.send.mockImplementation(() => requested.resolve())
  const entered = deferred()
  const release = deferred()
  const persist = storage.persist
  vi.spyOn(storage, 'persist').mockImplementation(async (packet) => {
    entered.resolve()
    await release.promise
    return persist(packet)
  })
  try {
    connection.exec('BEGIN')
    connection.prepare('SELECT count(*) FROM draft').get()
    worker.emit('message', { type: 'ready' })
    lifetime.beforeQuit(event)
    await stopping.promise
    const firstQuit = lifetime.shuttingDown
    lifetime.beforeQuit(event)
    expect(lifetime.shuttingDown).toBe(firstQuit)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(checkedClose).not.toHaveBeenCalled()
    expect(frame.frame.send).not.toHaveBeenCalled()
    expect(database.open).toBe(true)
    connection.close()
    worker.emit('exit', 0)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(frame.frame.send).not.toHaveBeenCalled()
    allowDelete.resolve()
    await attemptWriting.promise
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(checkedClose).not.toHaveBeenCalled()
    expect(frame.frame.send).not.toHaveBeenCalled()
    expect(database.open).toBe(true)
    allowAttemptSave.resolve()
    expect(await deletion).toMatchObject({ done: true, removed: ['records'] })
    await requested.promise
    const saved = writer.write(lastBook, 'main')
    await entered.promise
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(checkedClose).not.toHaveBeenCalled()
    expect(storage.read()).toEqual({ version: 1, drafts: [] })
    expect(database.open).toBe(true)
    expect(quit).not.toHaveBeenCalled()
    release.resolve()
    await saved
    await firstQuit
    expect(quit).toHaveBeenCalledOnce()
    expect(checkedClose).toHaveBeenCalledExactlyOnceWith(database)
    expect(database.open).toBe(false)
    database = openDatabase(file)
    expect(scheduleAttemptsIn(database).read().conversations).toEqual({})
    expect(createSqliteDraftStorage(database).read()).toEqual({
      version: 1,
      drafts: lastBook.drafts,
    })
  } finally {
    allowDelete.resolve()
    allowAttemptSave.resolve()
    if (connection.open) connection.close()
    worker.emit('exit', 0)
    release.resolve()
    frame.frame.isDestroyed.mockReturnValue(true)
    frame.contents.emit('destroyed')
    await lifetime.shuttingDown
  }
})

it('retires the old document only when its replacement commits', async () => {
  vi.useFakeTimers()
  const old = reader('old')
  const { quit, lifetime } = fixture([old])
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(0)
  expect(old.frame.send).toHaveBeenCalledOnce()

  old.contents.emit('did-start-navigation')
  old.contents.emit('did-navigate-in-page')
  await vi.advanceTimersByTimeAsync(1500)
  expect(quit).not.toHaveBeenCalled()
  expect(database.open).toBe(true)

  // Electron can reuse the same wrapper. A committed replacement still ends this document.
  old.contents.emit('did-navigate')
  await vi.runAllTimersAsync()
  await lifetime.shuttingDown
  expect(quit).toHaveBeenCalledOnce()
  expect(old.contents.listenerCount('destroyed')).toBe(0)
})

it('keeps a failed book when another requested renderer disappears', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const gone = reader('gone')
  const live = reader('main')
  const { file, writer, quit, lifetime } = fixture([gone, live])
  database.exec(
    "CREATE TRIGGER no_save BEFORE INSERT ON draft BEGIN SELECT RAISE(ABORT, 'disk full'); END",
  )
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(0)
  expect(gone.frame.send).toHaveBeenCalledOnce()
  await writer.write(lastBook, 'main')
  gone.frame.isDestroyed.mockReturnValue(true)
  gone.contents.emit('render-process-gone')
  await lifetime.shuttingDown
  expect(database.open).toBe(true)
  expect(quit).not.toHaveBeenCalled()

  database.exec('DROP TRIGGER no_save')
  lifetime.beforeQuit(event)
  await vi.advanceTimersByTimeAsync(0)
  await writer.write({ drafts: [], last: true }, 'main')
  await vi.runAllTimersAsync()
  await lifetime.shuttingDown
  expect(quit).toHaveBeenCalledOnce()
  database = openDatabase(file)
  expect(createSqliteDraftStorage(database).read()).toEqual({ version: 1, drafts: lastBook.drafts })
})

it('wires the last-draft request into the shutdown sequence', () => {
  const index = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
  // ⚑ the quit's last-book step: its own lifetime step, asking the windows that read drafts
  expect(index).toMatch(/keepUnsentDrafts: appDrafts\.theLastDraftSaves,/)
  const appDrafts = readFileSync(new URL('../src/main/app-drafts.ts', import.meta.url), 'utf8')
  expect(appDrafts).toContain('const token = draftReaders.get(contents.id)')
  expect(appDrafts).toContain(
    'await requestLastDraftSaves(writer, readers, LAST_DRAFT_SAVE_CHANNEL)',
  )
  const drafts = readFileSync(new URL('../src/main/drafts-file.ts', import.meta.url), 'utf8')
  expect(drafts).toContain('writer.expectQuitSaves(readers.map(({ token }) => token))')
  expect(drafts).toContain('frame.send(channel)')
  expect(drafts).toContain('return await writer.quitSaves()')
})
