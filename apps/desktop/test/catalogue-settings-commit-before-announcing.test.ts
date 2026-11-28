import { rmSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import {
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  RecordingSink,
} from './lib/host-fixture'

const pick = { model: 'fake-claude-a', effort: 'high' } as const
const choice = { provider: 'claude', ...pick } as const
const profileId = 'worker'

describe('catalogue settings publish the committed result (327 W1)', () => {
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let announcements: ReturnType<typeof settings>[]
  let announcedInsideTransaction: boolean
  const window = new RecordingSink('webContents:1')

  function settings() {
    return {
      provider: store.providerOf(profileId),
      choice: store.modelChoiceOf(profileId),
      lastPick: store.lastPicked('claude'),
      handAdded: store.handAddedModels('claude'),
    }
  }

  beforeEach(() => {
    root = fixtureFolder('c327-w1-')
    db = fixtureDatabase(root)
    store = createSessionStore(db, () => 100)
    store.createAgentIdentity(
      { slug: profileId, displayName: null, provider: 'claude' },
      {
        by: 'a-person',
      },
    )
    announcements = []
    announcedInsideTransaction = false
    host = new RuntimeHost({
      ...numberedFixtureHostPaths(
        () => root,
        () => 100,
      ),
      store,
      createRuntime: (provider) => new FakeRuntime(provider),
      listProfiles: () => [DEFAULT_PROFILE_ID, profileId],
      announce: ({ what }) => {
        if (what !== 'agents') return
        announcedInsideTransaction ||= db.inTransaction
        announcements.push(settings())
      },
    })
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(root, { recursive: true, force: true })
    expect(announcedInsideTransaction).toBe(false)
  })

  const run = (command: unknown) => executeRuntimeCommand(host, window, command)

  it('writes the model default before the last pick, then announces and returns the choice', async () => {
    // A SQLite trigger sees exactly what the last-pick write saw, even inside a transaction.
    db.exec(`
      CREATE TEMP TABLE choice_seen_by_pick (value TEXT);
      CREATE TEMP TRIGGER see_choice_at_pick AFTER INSERT ON provider_model_setting
      WHEN NEW.provider = 'claude' AND NEW.last_model IS NOT NULL
      BEGIN
        INSERT INTO choice_seen_by_pick
        SELECT model_choice FROM agent_identity WHERE slug = 'worker';
      END;
    `)

    const result = await run({ kind: 'setAgentModelAndEffort', profileId, ...choice })

    const seen = db.prepare('SELECT value FROM choice_seen_by_pick').get() as { value: string }
    expect(JSON.parse(seen.value)).toEqual(choice)
    expect(announcements).toEqual([{ provider: 'claude', choice, lastPick: pick, handAdded: [] }])
    expect(result).toEqual({ ok: true, choice })
  })

  it('clears the model default before announcing, leaving the last pick in place', async () => {
    store.setModelChoice(profileId, choice)
    store.aPersonPicked('claude', pick, 100)

    const result = await run({
      kind: 'setAgentModelAndEffort',
      profileId,
      provider: null,
      model: null,
      effort: null,
    })

    expect(announcements).toEqual([
      { provider: 'claude', choice: null, lastPick: pick, handAdded: [] },
    ])
    expect(result).toEqual({ ok: true, choice: null })
  })

  it('announces the new provider and the cleared choice together and reports what was cleared', async () => {
    store.setModelChoice(profileId, choice)

    const result = await run({ kind: 'setAgentProvider', profileId, provider: 'codex' })

    expect(announcements).toEqual([
      { provider: 'codex', choice: null, lastPick: null, handAdded: [] },
    ])
    expect(result).toMatchObject({ slug: profileId, provider: 'codex', modelChoiceCleared: choice })
    expect(
      await run({ kind: 'setAgentProvider', profileId: 'missing', provider: 'codex' }),
    ).toBeNull()
    expect(announcements).toHaveLength(1)
  })

  it('announces the listed spelling of the last pick before the recording call finishes', async () => {
    await host.aPersonPicked('claude', profileId, { ...pick, model: 'FAKE-CLAUDE-A' })

    expect(announcements).toEqual([
      { provider: 'claude', choice: null, lastPick: pick, handAdded: [] },
    ])
  })

  it('publishes the same hand-added list that each add and delete returns', async () => {
    const add = (model: string) => run({ kind: 'addHandAddedModel', provider: 'claude', model })
    expect(await add(' by-hand ')).toEqual(['by-hand'])
    expect(await add('BY-HAND')).toEqual(['by-hand'])
    expect(await add('other')).toEqual(['by-hand', 'other'])

    expect(
      await run({ kind: 'deleteHandAddedModel', provider: 'claude', model: 'by-hand' }),
    ).toEqual(['other'])
    expect(announcements.map(({ handAdded }) => handAdded)).toEqual([
      ['by-hand'],
      ['by-hand'],
      ['by-hand', 'other'],
      ['other'],
    ])
  })
})
