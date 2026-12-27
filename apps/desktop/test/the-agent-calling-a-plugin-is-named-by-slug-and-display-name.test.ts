import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { agentCalling } from '../src/main/plugins/agent-calling'
import { CallContextSchema } from '../src/main/plugins/conversation-message-contract'
import { withoutAgent } from '../src/main/plugins/supervisor/client'
import { PLUGIN_FRAMEWORK_FEATURES } from '../src/main/plugins/hooks/definitions'
import { callerAgent, conversationContext } from '../../../plugins/shared/conversation-messages'

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

let dir: string
let db: AppDatabase
let store: SessionStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-agent-calling-'))
  db = openDatabase(join(dir, 'db.sqlite'))
  applyMigrations(db, migrationsDir)
  store = createSessionStore(db)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('the agent a plugin call comes from', () => {
  it('is the folded profile slug with the agent’s display name', () => {
    store.createAgentIdentity({ slug: 'fictional-reader', provider: 'claude' }, null)
    store.setAgentDisplayName('fictional-reader', 'Fictional Reader')
    expect(agentCalling(store, 'Fictional-Reader')).toEqual({
      slug: 'fictional-reader',
      name: 'Fictional Reader',
    })
  })

  it('falls back to the slug when the name is empty or the agent is unknown', () => {
    const named = (displayName: string | null) =>
      ({ agentIdentityOf: () => ({ displayName }) }) as unknown as Pick<
        SessionStore,
        'agentIdentityOf'
      >
    expect(agentCalling(named(null), 'nameless')).toEqual({ slug: 'nameless', name: 'nameless' })
    expect(agentCalling(named('   '), 'nameless')).toEqual({ slug: 'nameless', name: 'nameless' })
    expect(agentCalling(store, 'never-recorded')).toEqual({
      slug: 'never-recorded',
      name: 'never-recorded',
    })
  })

  it('maps a missing or empty profile to the default one', () => {
    for (const none of [null, undefined, '']) {
      expect(agentCalling(store, none).slug).toBe('brobot')
    }
  })

  it('keeps the slug and changes the name when the agent is renamed', () => {
    store.createAgentIdentity({ slug: 'fictional-reader', provider: 'claude' }, null)
    store.setAgentDisplayName('fictional-reader', 'First')
    expect(store.setAgentDisplayName('fictional-reader', 'Second')).toBe(true)
    expect(agentCalling(store, 'fictional-reader')).toEqual({
      slug: 'fictional-reader',
      name: 'Second',
    })
  })
})

describe('the caller context on the wire and in the plugin', () => {
  const base = { conversation: 'sess_1', label: 'A conversation' }
  it('accepts a context with or without an agent, and refuses a malformed agent', () => {
    expect(CallContextSchema.omit({ workspace: true }).safeParse(base).success).toBe(true)
    expect(
      CallContextSchema.omit({ workspace: true }).safeParse({
        ...base,
        agent: { slug: 'a', name: 'A' },
      }).success,
    ).toBe(true)
    expect(
      CallContextSchema.omit({ workspace: true }).safeParse({ ...base, agent: { slug: '' } })
        .success,
    ).toBe(false)
  })

  it('accepts a very long display name rather than refusing every route', () => {
    expect(
      CallContextSchema.omit({ workspace: true }).safeParse({
        ...base,
        agent: { slug: 'a', name: 'N'.repeat(5000) },
      }).success,
    ).toBe(true)
  })

  it('shows the agent only to a plugin that asks, and leaves the conversation reader as it was', () => {
    const meta = {
      'brocrew/conversation': { workspace: 'w', ...base },
      'brocrew/caller-agent': { slug: 'fictional-reader', name: 'Fictional Reader' },
    }
    expect(conversationContext(meta)).toEqual({ workspace: 'w', ...base })
    expect(callerAgent(meta)).toEqual({ slug: 'fictional-reader', name: 'Fictional Reader' })
    const without = { 'brocrew/conversation': { workspace: 'w', ...base } }
    expect(conversationContext(without)).toEqual({ workspace: 'w', ...base })
    expect(callerAgent(without)).toBeUndefined()
    expect(callerAgent(undefined)).toBeUndefined()
  })

  it('is dropped before an owner that does not offer it sees the context', () => {
    expect(withoutAgent({ ...base, agent: { slug: 'a', name: 'A' } })).toEqual(base)
  })

  it('is offered to plugins as a named host feature', () => {
    expect(PLUGIN_FRAMEWORK_FEATURES).toContain('caller-identity-v1')
  })
})
