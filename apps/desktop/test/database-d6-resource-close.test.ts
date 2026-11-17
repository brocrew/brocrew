import { afterEach, expect, it } from 'vitest'
import { createAppLifetime } from '../src/main/app-lifetime'
import type { EventRetention } from '../src/main/database/lifecycle'
import { openDatabase, type AppDatabase } from '../src/main/database/sqlite/lifecycle/connection'
import {
  createSqliteWorkspaceLifecycle,
} from '../src/main/database/sqlite/lifecycle/workspace-lifecycle'

const connections: AppDatabase[] = []
afterEach(() => {
  for (const db of connections.splice(0)) if (db.open) db.close()
})

function barrier() {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  return { pending, release }
}

it('joins retained maintenance and readers before checkpointing and closing its writer', async () => {
  const db = openDatabase(':memory:')
  connections.push(db)
  const trim = barrier(),
    readers = barrier(),
    readerStarted = barrier(),
    events: string[] = []
  let starts = 0
  const retention: EventRetention = {
    firstListAccepted: async () => {},
    async stop() {
      events.push('stop trim')
      await trim.pending
    },
  }
  const lifecycle = createSqliteWorkspaceLifecycle(db, {
    startEventRetention: () => {
      starts++
      return retention
    },
    async drainReaders() {
      events.push('drain readers')
      readerStarted.release()
      await readers.pending
    },
  })
  expect(await lifecycle.startEventRetention()).toBe(retention)
  expect(await lifecycle.startEventRetention()).toBe(retention)
  expect(starts).toBe(1)
  let closed = false
  const closing = lifecycle.close().then(() => {
    closed = true
  })
  expect(events).toEqual(['stop trim'])
  expect(db.open).toBe(true)
  expect(closed).toBe(false)
  trim.release()
  await readerStarted.pending
  expect(events).toEqual(['stop trim', 'drain readers'])
  expect(db.open).toBe(true)
  readers.release()
  await closing
  expect(db.open).toBe(false)
  expect(closed).toBe(true)
})

it('keeps the writer open when reader shutdown cannot confirm completion', async () => {
  const db = openDatabase(':memory:')
  connections.push(db)
  const failure = new Error('fictional reader exit is unconfirmed')
  const lifecycle = createSqliteWorkspaceLifecycle(db, {
    startEventRetention: () => {
      throw new Error('No retention sweep in this fixture')
    },
    drainReaders: async () => {
      throw failure
    },
  })
  await expect(lifecycle.close()).rejects.toBe(failure)
  expect(db.open).toBe(true)
})

it('keeps the writer open when maintenance shutdown cannot confirm completion', async () => {
  const db = openDatabase(':memory:')
  connections.push(db)
  const failure = new Error('fictional trim exit is unconfirmed')
  const events: string[] = []
  const lifecycle = createSqliteWorkspaceLifecycle(db, {
    startEventRetention: () => ({
      firstListAccepted: async () => {},
      stop: async () => {
        throw failure
      },
    }),
    drainReaders: async () => {
      events.push('readers drained')
    },
  })
  await lifecycle.startEventRetention()
  await expect(lifecycle.close()).rejects.toBe(failure)
  expect(events).toEqual([])
  expect(db.open).toBe(true)
})

it('waits for the accepted final book and async database close before completing an app quit', async () => {
  const db = openDatabase(':memory:')
  connections.push(db)
  const book = barrier(),
    bookStarted = barrier(),
    readers = barrier(),
    readersStarted = barrier(),
    events: string[] = []
  const lifecycle = createSqliteWorkspaceLifecycle(db, {
    startEventRetention: () => {
      throw new Error('No retention sweep in this fixture')
    },
    async drainReaders() {
      events.push('drain readers')
      readersStarted.release()
      await readers.pending
    },
  })
  const app = createAppLifetime({
    announceClosing: () => {},
    stopArchiveWork: () => {},
    closeAllSessions: async () => {
      events.push('sessions closed')
    },
    keepUnsentDrafts: async () => {
      events.push('save book')
      bookStarted.release()
      await book.pending
      events.push('book saved')
    },
    drainArchiveWork: async () => {},
    closeDatabase: async () => {
      await lifecycle.close()
      events.push('database closed')
    },
    quit: () => {
      events.push('quit')
    },
    exit: () => {
      throw new Error('No forced exit in this fixture')
    },
    armLastResort: () => {},
    log: () => {},
    now: () => 0,
  })
  app.beforeQuit({ preventDefault: () => {} })
  await bookStarted.pending
  expect(events).toEqual(['sessions closed', 'save book'])
  expect(db.open).toBe(true)
  book.release()
  await readersStarted.pending
  expect(events).toEqual(['sessions closed', 'save book', 'book saved', 'drain readers'])
  expect(db.open).toBe(true)
  readers.release()
  await app.shuttingDown
  expect(db.open).toBe(false)
  expect(events).toEqual([
    'sessions closed',
    'save book',
    'book saved',
    'drain readers',
    'database closed',
    'quit',
  ])
})
