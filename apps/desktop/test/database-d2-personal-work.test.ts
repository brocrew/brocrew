import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { RecordPersonalWorkInput } from '../src/main/database/work'
import { createSqlitePersonalWorkCommands } from '../src/main/database/sqlite/work/personal-work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('personal work through one async database command', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqlitePersonalWorkCommands>

  function input(more: Partial<RecordPersonalWorkInput> = {}): RecordPersonalWorkInput {
    return {
      conversation: 'owner', parent: null,
      work: {
        piece: 'work_personal', title: 'Check the notes', brief: 'Read the fictional notes.',
        definitionOfDone: 'The notes have been checked.',
        inputs: [{ resource: 'res_input', title: 'Notes', name: 'notes.md', sha256: 'a'.repeat(64), bytes: 0 }],
      },
      messageId: null, minimumOrdinal: 5,
      ...more,
    }
  }

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'giver', provider: 'claude', profileId: 'giver', cwd: '/fictional', approvalMode: 'ask' })
    store.create({
      id: 'owner', provider: 'claude', profileId: 'owner', cwd: '/fictional', approvalMode: 'ask',
      parentSessionId: 'giver',
    })
    let nextAt = 20
    commands = createSqlitePersonalWorkCommands(store, () => { const at = nextAt; nextAt += 10; return at })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  it('acknowledges the root, next number, piece, inputs and give row together', async () => {
    expect(store.rootOf('owner')).toBeNull()
    const recorded = await commands.recordPersonalWork(input())
    expect(recorded.parent.label).toBe('W2')
    expect(recorded.taking).toMatchObject({ label: 'W2.1', parent: recorded.parent.piece, giver: null })
    expect(recorded.entry).toMatchObject({ sessionId: 'owner', ordinal: 5, at: 30 })
    expect(recorded.entry.event).not.toHaveProperty('messageId')
    expect(store.workById(recorded.taking.piece)).toMatchObject({
      owner: 'owner', givenBy: null, parent: recorded.parent.piece, number: 1,
    })
    expect(store.resourcesOf(recorded.taking.piece)).toMatchObject([{
      resource: 'res_input', role: 'input', name: 'notes.md', bytes: 0,
    }])
    expect(store.piecesOwnedBy('owner').find((row) => row.piece === recorded.taking.piece))
      .toMatchObject({ definitionOfDone: 'The notes have been checked.' })
    expect(structuredClone(recorded)).toEqual(recorded)
  })

  it('rolls back root and numbering on failed give, then accepts the same request as W2.1', async () => {
    const failure = vi.spyOn(store, 'recordGive').mockImplementationOnce(() => {
      throw new Error('fictional personal give failure')
    })
    await expect(commands.recordPersonalWork(input())).rejects.toThrow('fictional personal give failure')
    expect(store.rootOf('owner')).toBeNull()
    expect(store.workById('work_personal')).toBeNull()
    expect(store.events('owner')).toEqual([])
    failure.mockRestore()
    const recorded = await commands.recordPersonalWork(input())
    expect(recorded.taking.label).toBe('W2.1')
    expect(store.resourcesOf('work_personal')).toHaveLength(1)
  })

  it('uses the supplied parent and a current ordinal, with service queue identity preserved', async () => {
    const root = store.ensurePersonalRoot('owner', 15)
    store.append('owner', 12, { type: 'assistant_message', text: 'A later row.' }, 15)
    const recorded = await commands.recordPersonalWork(input({
      parent: { piece: root.piece, label: root.label }, messageId: 'msg_personal', minimumOrdinal: 0,
    }))
    expect(recorded.taking.label).toBe('W2.1')
    expect(recorded.entry.ordinal).toBe(13)
    expect(recorded.entry.event).toMatchObject({ messageId: 'msg_personal' })
    expect(store.rootOf('owner')?.piece).toBe(root.piece)
  })

  it('rolls back the root, sequence and piece when an actual input insert fails', async () => {
    database.exec(`CREATE TRIGGER fictional_personal_input_failure BEFORE INSERT ON work_resource
      WHEN NEW.name = 'notes.md'
      BEGIN SELECT RAISE(ABORT, 'fictional personal input failure'); END`)
    await expect(commands.recordPersonalWork(input())).rejects.toThrow('fictional personal input failure')
    expect(store.rootOf('owner')).toBeNull()
    expect(store.workById('work_personal')).toBeNull()
    expect(store.events('owner')).toEqual([])
    database.exec('DROP TRIGGER fictional_personal_input_failure')
    const recorded = await commands.recordPersonalWork(input())
    expect(recorded.taking.label).toBe('W2.1')
    expect(store.resourcesOf('work_personal')).toHaveLength(1)
  })
})
