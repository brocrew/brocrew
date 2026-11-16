import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentKnowledge } from '../src/main/database'
import { createSqliteAgentKnowledge } from '../src/main/database/sqlite/agents/knowledge'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { OwnInstructionsWrite } from '../src/shared/own-instructions'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const person = { who: 'a-person' } as const
const instruction = (expectedVersion: number, text: string): OwnInstructionsWrite => ({
  profileSlug: 'knowledge-agent',
  expectedVersion,
  text,
  whoWroteIt: 'a-person',
  by: person,
  conversation: null,
  said: null,
  broughtBack: null,
})

describe('agent knowledge through the async database interface', () => {
  let database: AppDatabase
  let store: SessionStore
  let knowledge: AgentKnowledge

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 200)
    store.createAgentIdentity(
      { slug: 'knowledge-agent', displayName: null, provider: 'codex' },
      { by: 'a-person' },
    )
    knowledge = createSqliteAgentKnowledge(store)
  })

  afterEach(() => {
    if (database.open) database.close()
  })

  it('keeps baseline allocation atomic and makes undo an attributable new version', async () => {
    const other = createSqliteAgentKnowledge(store)
    const [first, stale] = await Promise.all([
      knowledge.writeOwnInstructions(instruction(0, ' First.\r\nSecond. '), 100),
      other.writeOwnInstructions(instruction(0, 'Stale version'), 101),
    ])
    expect(first).toMatchObject({ version: 1, text: ' First.\r\nSecond. ', by: person })
    expect(stale).toBeNull()
    expect(await knowledge.writeOwnInstructions(instruction(1, 'Replacement'), 102)).toMatchObject({
      version: 2,
      text: 'Replacement',
    })
    expect(await other.undoOwnInstructions('knowledge-agent', 1, person, 103)).toBeNull()
    const restored = await other.undoOwnInstructions('knowledge-agent', 2, person, 104)
    expect(restored).toMatchObject({
      version: 3,
      text: first?.text,
      broughtBack: 1,
      by: person,
    })
    const read = await knowledge.ownInstructionsOf('KNOWLEDGE-AGENT')
    expect(read.versions.map((version) => version.version)).toEqual([3, 2, 1])
    expect(store.ownInstructionsOf('knowledge-agent')).toEqual(read)
    expect(database.open).toBe(true)
  })

  it('retains pending memory ownership until the exact observation settles once', async () => {
    const said = {
      profileSlug: 'knowledge-agent',
      provider: 'codex' as const,
      entry: '/fictional/knowledge/note.md',
      act: 'removed' as const,
      by: person,
      textBefore: 'Saved.\r\nCafé.',
      textAfter: null,
    }
    const started = await knowledge.beginMemoryAmendment(said, 100)
    expect(started).toMatchObject({ outcome: 'pending', textBefore: said.textBefore })
    if (started === null) throw new Error('missing memory intent')
    expect(await knowledge.beginMemoryAmendment(said, 101)).toBeNull()
    expect(await knowledge.hasPendingMemoryAmendment('knowledge-agent')).toBe(true)
    expect(
      await knowledge.settleMemoryAmendment('knowledge-agent', started.id, { text: null }, person),
    ).toBe(true)
    expect(
      await knowledge.settleMemoryAmendment('knowledge-agent', started.id, { text: null }, person),
    ).toBe(false)
    expect(await knowledge.hasPendingMemoryAmendment('knowledge-agent')).toBe(false)
    expect(await knowledge.memoryAmendment('knowledge-agent', started.id)).toMatchObject({
      outcome: 'done',
      textBefore: said.textBefore,
      actual: { text: null },
      settlement: { by: person, at: 200 },
    })
  })

  it('keeps missing identities absent and reports native read and write failures', async () => {
    expect(await knowledge.ownInstructionsOf('missing')).toEqual({ identity: 'missing', versions: [] })
    expect(
      await knowledge.writeOwnInstructions({ ...instruction(0, 'Unknown'), profileSlug: 'missing' }, 100),
    ).toBeNull()
    database.close()
    await expect(knowledge.ownInstructionsOf('knowledge-agent')).rejects.toThrow()
    await expect(knowledge.writeOwnInstructions(instruction(0, 'Closed'), 101)).rejects.toThrow()
  })
})
