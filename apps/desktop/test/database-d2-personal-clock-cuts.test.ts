import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqlitePersonalWorkCommands } from '../src/main/database/sqlite/work/personal-work'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import type { RecordPersonalWorkInput } from '../src/main/database/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('personal root and give clocks stay inside their original transaction', () => {
  let database: AppDatabase
  let store: SessionStore
  let input: RecordPersonalWorkInput

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'giver', provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: 'giver' })
    store.create({ id: 'owner', provider: 'claude', cwd: '/fictional', approvalMode: 'ask',
      profileId: 'owner', parentSessionId: 'giver' })
    input = { conversation: 'owner', parent: null, messageId: 'msg_personal', minimumOrdinal: 5,
      work: { piece: 'work_personal', title: 'Fictional work', brief: 'Record fictional notes.',
        definitionOfDone: 'The fictional result is recorded.',
        inputs: [{ resource: 'res_notes', title: 'Notes', name: 'notes.md', sha256: 'a'.repeat(64), bytes: 0 }],
      },
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function noPersonalRows(): void {
    expect(store.rootOf('owner')).toBeNull()
    expect(store.workById(input.work.piece)).toBeNull()
    expect(store.resourcesOf(input.work.piece)).toEqual([])
    expect(store.events('owner')).toEqual([])
  }

  it('samples missing root then give after native numbering/ordinal, using the same composed clock', async () => {
    const numbers = vi.spyOn(store, 'numberUnder')
    const ordinals = vi.spyOn(store, 'nextOrdinal')
    let reads = 0
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      if (++reads === 1) {
        expect(store.rootOf('owner')).toBeNull()
        expect(numbers).not.toHaveBeenCalled()
        expect(ordinals).not.toHaveBeenCalled()
        return 20
      }
      expect(store.rootOf('owner')?.createdAt).toBe(20)
      expect(numbers).toHaveBeenCalledTimes(1)
      expect(ordinals).toHaveBeenCalledWith('owner')
      expect(store.workById(input.work.piece)).toBeNull()
      return 30
    })
    const result = await createSqliteWorkCommands(store, now).recordPersonalWork(input)
    expect(now).toHaveBeenCalledTimes(2)
    expect(result.entry.at).toBe(30)
    expect(store.rootOf('owner')?.createdAt).toBe(20)
    expect(store.workById(input.work.piece)?.createdAt).toBe(30)
    expect(store.resourcesOf(input.work.piece)[0]?.createdAt).toBe(30)
    expect(result.taking).toMatchObject({ piece: input.work.piece, label: 'W2.1', inputs: input.work.inputs })
    expect(result.entry.event).toMatchObject({ messageId: input.messageId })
  })

  it('does not sample a root clock or recreate an existing supplied parent', async () => {
    const parent = store.ensurePersonalRoot('owner', 15)
    const ensure = vi.spyOn(store, 'ensurePersonalRoot')
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      expect(store.rootOf('owner')?.piece).toBe(parent.piece)
      return 40
    })
    const result = await createSqlitePersonalWorkCommands(store, now).recordPersonalWork({ ...input,
      parent: { piece: parent.piece, label: parent.label },
    })
    expect(ensure).not.toHaveBeenCalled()
    expect(now).toHaveBeenCalledTimes(1)
    expect(store.rootOf('owner')?.createdAt).toBe(15)
    expect(result.entry.at).toBe(40)
  })

  it('retains a root clock failure before any root/number/give operation', async () => {
    const cause = new Error('fictional root clock failure')
    const ensure = vi.spyOn(store, 'ensurePersonalRoot')
    const number = vi.spyOn(store, 'numberUnder')
    const give = vi.spyOn(store, 'recordGive')
    const now = vi.fn(() => { throw cause })
    await expect(createSqlitePersonalWorkCommands(store, now).recordPersonalWork(input)).rejects.toBe(cause)
    expect(now).toHaveBeenCalledTimes(1)
    expect(ensure).not.toHaveBeenCalled()
    expect(number).not.toHaveBeenCalled()
    expect(give).not.toHaveBeenCalled()
    noPersonalRows()
  })

  it.each(['root', 'number', 'ordinal'] as const)('does not consume the give clock after an earlier %s failure', async (stage) => {
    const cause = new Error(`fictional ${stage} failure`)
    if (stage === 'root') vi.spyOn(store, 'ensurePersonalRoot').mockImplementationOnce(() => { throw cause })
    if (stage === 'number') vi.spyOn(store, 'numberUnder').mockImplementationOnce(() => { throw cause })
    if (stage === 'ordinal') vi.spyOn(store, 'nextOrdinal').mockImplementationOnce(() => { throw cause })
    const now = vi.fn(() => 20)
    await expect(createSqlitePersonalWorkCommands(store, now).recordPersonalWork(input)).rejects.toBe(cause)
    expect(now).toHaveBeenCalledTimes(1)
    noPersonalRows()
  })

  it('consumes no clock after native ordinal failure when the parent already exists', async () => {
    const parent = store.ensurePersonalRoot('owner', 15)
    const cause = new Error('fictional existing-parent ordinal failure')
    vi.spyOn(store, 'nextOrdinal').mockImplementationOnce(() => { throw cause })
    const now = vi.fn(() => 40)
    await expect(createSqlitePersonalWorkCommands(store, now).recordPersonalWork({ ...input,
      parent: { piece: parent.piece, label: parent.label },
    })).rejects.toBe(cause)
    expect(now).not.toHaveBeenCalled()
    expect(store.rootOf('owner')?.piece).toBe(parent.piece)
    expect(store.workById(input.work.piece)).toBeNull()
    expect(store.events('owner')).toEqual([])
  })

  it('rolls back the newly inserted root and numbering on give-clock failure, then admits W2.1', async () => {
    const cause = new Error('fictional give clock failure')
    let reads = 0
    const now = vi.fn(() => {
      if (++reads === 2) {
        expect(database.inTransaction).toBe(true)
        expect(store.rootOf('owner')?.createdAt).toBe(20)
        expect(store.workById(input.work.piece)).toBeNull()
        throw cause
      }
      return reads === 1 ? 20 : 30 + reads
    })
    const commands = createSqlitePersonalWorkCommands(store, now)
    const committed = vi.fn()
    const stop = store.onCommitted(committed)
    try {
      await expect(commands.recordPersonalWork(input)).rejects.toBe(cause)
      noPersonalRows()
      expect(committed).not.toHaveBeenCalled()
    } finally { stop() }
    const result = await commands.recordPersonalWork(input)
    expect(result.taking.label).toBe('W2.1')
    expect(result.taking.piece).toBe(input.work.piece)
    expect(result.entry.at).toBe(34)
  })

  it('keeps the native input-insert error and rolls back root, give and resource after both clock samples', async () => {
    database.exec(`CREATE TRIGGER fictional_personal_input_failure BEFORE INSERT ON work_resource
      WHEN NEW.name = 'notes.md'
      BEGIN SELECT RAISE(ABORT, 'fictional input failure'); END`)
    let at = 10
    const now = vi.fn(() => at += 10)
    const commands = createSqlitePersonalWorkCommands(store, now)
    await expect(commands.recordPersonalWork(input)).rejects.toMatchObject({
      message: 'fictional input failure', code: 'SQLITE_CONSTRAINT_TRIGGER',
    })
    expect(now).toHaveBeenCalledTimes(2)
    noPersonalRows()
    database.exec('DROP TRIGGER fictional_personal_input_failure')
    const result = await commands.recordPersonalWork(input)
    expect(result.taking.label).toBe('W2.1')
    expect(result.entry.at).toBe(50)
    expect(store.resourcesOf(input.work.piece)).toHaveLength(1)
  })
})
