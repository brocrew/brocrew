import Database from 'better-sqlite3'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createHistoryReader as createDatabaseHistory,
  type RecoveryHistory,
} from '../src/main/database/evidence'
import { createSqliteRecoveryHistory } from '../src/main/database/sqlite/evidence/history-reader'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { nodeFs, type RecoveryFs } from '../src/main/recovery/files'
import { theWorkThatNamesItSaid } from '../src/shared/piece-called'
import type { HistoryConversation } from '../src/shared/recovery'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'

const roots: string[] = []
const readers: RecoveryHistory[] = []
afterEach(async () => {
  await Promise.all(readers.splice(0).map((reader) => reader.close()))
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture(): { file: string; root: string; conversations: HistoryConversation[] } {
  const root = mkdtempSync(join(tmpdir(), 'brobot2-db-history-'))
  roots.push(root)
  const file = join(root, 'history.sqlite')
  const db = openDatabase(file)
  let conversations: HistoryConversation[]
  try {
    applyMigrations(db, fileURLToPath(new URL('../src/main/db/migrations', import.meta.url)))
    const store = createSessionStore(db, () => 1_000)
    store.create({
      id: 'conversation',
      provider: 'codex',
      cwd: root,
      approvalMode: 'ask',
      profileId: DEFAULT_PROFILE_ID,
    })
    store.append('conversation', 0, { type: 'user_turn', text: 'Keep the native identity.' }, 1_001)
    store.append('conversation', 1, { type: 'assistant_message', text: 'Recorded.' }, 1_002)
    conversations = store.recorded().map((row) => {
      const named = store.workThatNames(row.sessionId)
      return {
        id: row.sessionId,
        title: named === null ? null : theWorkThatNamesItSaid(named),
        agent: 'BroBot',
        provider: row.provider,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }
    })
  } finally {
    db.close()
  }
  const closed = new Database(file)
  closed.pragma('journal_mode = DELETE')
  closed.close()
  return { file, root, conversations }
}

function history(file: string, fs?: RecoveryFs): RecoveryHistory {
  const reader =
    fs === undefined ? createDatabaseHistory(file) : createSqliteRecoveryHistory(file, { fs })
  readers.push(reader)
  return reader
}

it('retains the existing history results, event order and missing-conversation meanings', async () => {
  const { file, root, conversations } = fixture()
  const reader = history(file)
  expect(await reader.conversations()).toEqual(conversations)
  expect(await reader.transcript('conversation')).toEqual([
    { event: { type: 'user_turn', text: 'Keep the native identity.' }, at: 1_001 },
    { event: { type: 'assistant_message', text: 'Recorded.' }, at: 1_002 },
  ])
  expect(await reader.workingFolder('conversation')).toBe(root)
  expect(await reader.workingFolder('missing')).toBeNull()
  expect(await reader.transcript('missing')).toEqual([])
})

it('keeps the copy bytes, time and sidecars unchanged through reads and acknowledged close', async () => {
  const { file, root } = fixture()
  const before = {
    bytes: readFileSync(file),
    time: statSync(file).mtimeMs,
    names: readdirSync(root),
  }
  const reader = history(file)
  await reader.conversations()
  await reader.transcript('conversation')
  await reader.close()
  expect({ bytes: readFileSync(file), time: statSync(file).mtimeMs, names: readdirSync(root) }).toEqual(
    before,
  )
  await expect(reader.conversations()).rejects.toThrow('the history reader is closed')
  await expect(reader.workingFolder('conversation')).rejects.toThrow('the history reader is closed')
})

it('shares one opening check when history requests arrive together', async () => {
  const { file } = fixture()
  const opened: string[] = []
  const fs: RecoveryFs = {
    ...nodeFs,
    open: (path, flags, mode) => {
      opened.push(path)
      return nodeFs.open(path, flags, mode)
    },
  }
  const reader = history(file, fs)
  const [conversations, transcript, folder] = await Promise.all([
    reader.conversations(),
    reader.transcript('conversation'),
    reader.workingFolder('conversation'),
  ])
  expect(conversations.map(({ id }) => id)).toEqual(['conversation'])
  expect(transcript).toHaveLength(2)
  expect(folder).not.toBeNull()
  expect(opened).toEqual([file])
})

it('acknowledges close only after a pending opening check ends, without admitting another read', async () => {
  const { file } = fixture()
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let entered!: () => void
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const fs: RecoveryFs = {
    ...nodeFs,
    async stat(path) {
      entered()
      await held
      return nodeFs.stat(path)
    },
  }
  const reader = history(file, fs)
  const read = expect(reader.conversations()).rejects.toThrow('the history reader is closed')
  await started
  let acknowledged = false
  const closing = reader.close().then(() => {
    acknowledged = true
  })
  try {
    await Promise.resolve()
    expect(acknowledged).toBe(false)
    await expect(reader.transcript('conversation')).rejects.toThrow('the history reader is closed')
  } finally {
    release()
  }
  await Promise.all([read, closing])
  expect(acknowledged).toBe(true)
  await reader.close()
})

it('retries an opening check that failed, then closes the successful connection once', async () => {
  const { file } = fixture()
  let checks = 0
  const fs: RecoveryFs = {
    ...nodeFs,
    async stat(path) {
      checks += 1
      if (checks === 1) throw new Error('cannot stat the copy')
      return nodeFs.stat(path)
    },
  }
  const closed = vi.spyOn(Database.prototype, 'close')
  const reader = history(file, fs)
  await expect(reader.conversations()).rejects.toThrow('cannot stat the copy')
  expect(await reader.conversations()).toHaveLength(1)
  await reader.close()
  await reader.close()
  expect(checks).toBe(2)
  expect(closed).toHaveBeenCalledTimes(1)
})

it('closes a native connection when statement preparation fails', async () => {
  const { root } = fixture()
  const file = join(root, 'partial.sqlite')
  const db = new Database(file)
  db.exec('CREATE TABLE partial (id TEXT)')
  db.close()
  const closed = vi.spyOn(Database.prototype, 'close')
  const reader = history(file)
  await expect(reader.conversations()).rejects.toThrow('no such table: provider_session')
  expect(closed).toHaveBeenCalledTimes(1)
  await reader.close()
  expect(closed).toHaveBeenCalledTimes(1)
})
