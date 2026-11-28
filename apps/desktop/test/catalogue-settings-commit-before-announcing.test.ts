import { rmSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { CatalogueWrites } from '../src/main/database/catalogue-writes'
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
  waitFor,
} from './lib/host-fixture'

const pick = { model: 'fake-claude-a', effort: 'high' } as const
const choice = { provider: 'claude', ...pick } as const
const profileId = 'worker'
type Write = keyof CatalogueWrites

describe('catalogue settings publish the committed result (327 W1)', () => {
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let announcements: ReturnType<typeof settings>[]
  let announcedInsideTransaction: boolean
  let heldWrite: { command: Write; entered: boolean; release: Promise<void> } | undefined
  const window = new RecordingSink('webContents:1')

  function settings() {
    return {
      provider: store.providerOf(profileId),
      choice: store.modelChoiceOf(profileId),
      lastPick: store.lastPicked('claude'),
      handAdded: store.handAddedModels('claude'),
    }
  }

  function hold<Args extends unknown[], Result>(
    command: Write,
    write: (...args: Args) => Promise<Result>,
  ): (...args: Args) => Promise<Result> {
    return async (...args) => {
      if (heldWrite?.command === command) {
        heldWrite.entered = true
        await heldWrite.release
      }
      return write(...args)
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
    const catalogues = (host as unknown as { modelCatalogues: { writes: CatalogueWrites } })
      .modelCatalogues
    const { writes } = catalogues
    catalogues.writes = {
      setAgentProvider: hold('setAgentProvider', writes.setAgentProvider),
      saveModelChoice: hold('saveModelChoice', writes.saveModelChoice),
      recordLastPick: hold('recordLastPick', writes.recordLastPick),
      addHandAddedModel: hold('addHandAddedModel', writes.addHandAddedModel),
      deleteHandAddedModel: hold('deleteHandAddedModel', writes.deleteHandAddedModel),
    }
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(root, { recursive: true, force: true })
    expect(announcedInsideTransaction).toBe(false)
  })

  const run = (command: unknown) => executeRuntimeCommand(host, window, command)

  async function afterWrite<Result>(
    command: Write,
    action: () => Promise<Result>,
  ): Promise<Result> {
    let releaseWrite!: () => void
    const release = new Promise<void>((resolve) => {
      releaseWrite = resolve
    })
    const hold = { command, entered: false, release }
    heldWrite = hold
    const previousAnnouncements = announcements.length
    let replied = false
    const reply = Promise.resolve()
      .then(action)
      .finally(() => {
        replied = true
      })
    // Keep an early failure handled until it can be reported with the rest of the result.
    const cleanup = reply.catch(() => undefined)
    try {
      await waitFor(() => hold.entered || replied, `entry into ${command}`)
      expect(hold.entered, `${command} was reached`).toBe(true)
      await setImmediate()
      expect(announcements, `${command} announced before the write completed`).toHaveLength(
        previousAnnouncements,
      )
      expect(replied, `${command} replied before the write completed`).toBe(false)
    } finally {
      releaseWrite()
      await cleanup
      heldWrite = undefined
    }
    return reply
  }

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

    const result = await afterWrite('saveModelChoice', () =>
      run({ kind: 'setAgentModelAndEffort', profileId, ...choice }),
    )

    const seen = db.prepare('SELECT value FROM choice_seen_by_pick').get() as { value: string }
    expect(JSON.parse(seen.value)).toEqual(choice)
    expect(announcements).toEqual([{ provider: 'claude', choice, lastPick: pick, handAdded: [] }])
    expect(result).toEqual({ ok: true, choice })
  })

  it('clears the model default before announcing, leaving the last pick in place', async () => {
    store.setModelChoice(profileId, choice)
    store.aPersonPicked('claude', pick, 100)

    const result = await afterWrite('saveModelChoice', () =>
      run({
        kind: 'setAgentModelAndEffort',
        profileId,
        provider: null,
        model: null,
        effort: null,
      }),
    )

    expect(announcements).toEqual([
      { provider: 'claude', choice: null, lastPick: pick, handAdded: [] },
    ])
    expect(result).toEqual({ ok: true, choice: null })
  })

  it('keeps a later clear when an earlier save was delayed before its transaction', async () => {
    const release = Promise.withResolvers<void>()
    const held = { command: 'saveModelChoice' as const, entered: false, release: release.promise }
    heldWrite = held
    const earlier = run({ kind: 'setAgentModelAndEffort', profileId, ...choice })
    try {
      await waitFor(() => held.entered, 'the earlier model Save entered the write command')
      heldWrite = undefined
      expect(
        await run({
          kind: 'setAgentModelAndEffort',
          profileId,
          provider: null,
          model: null,
          effort: null,
        }),
      ).toEqual({ ok: true, choice: null })
    } finally {
      release.resolve()
      await earlier
    }

    expect(settings()).toEqual({
      provider: 'claude',
      choice: null,
      lastPick: null,
      handAdded: [],
    })
    expect(announcements).toEqual([settings()])
    expect(await earlier).toEqual({ ok: true, choice: null })
  })

  it('announces the new provider and the cleared choice together and reports what was cleared', async () => {
    store.setModelChoice(profileId, choice)

    const result = await afterWrite('setAgentProvider', () =>
      run({ kind: 'setAgentProvider', profileId, provider: 'codex' }),
    )

    expect(announcements).toEqual([
      { provider: 'codex', choice: null, lastPick: null, handAdded: [] },
    ])
    expect(result).toMatchObject({ slug: profileId, provider: 'codex', modelChoiceCleared: choice })
    expect(
      await run({
        kind: 'setAgentProvider',
        profileId: 'missing',
        provider: 'codex',
      }),
    ).toBeNull()
    expect(announcements).toHaveLength(1)
  })

  it('announces the listed spelling of the last pick before the recording call finishes', async () => {
    await afterWrite('recordLastPick', () =>
      host.aPersonPicked('claude', profileId, {
        ...pick,
        model: 'FAKE-CLAUDE-A',
      }),
    )

    expect(announcements).toEqual([
      { provider: 'claude', choice: null, lastPick: pick, handAdded: [] },
    ])
  })

  it('publishes the same hand-added list that each add and delete returns', async () => {
    const add = (model: string) => run({ kind: 'addHandAddedModel', provider: 'claude', model })
    expect(await afterWrite('addHandAddedModel', () => add(' by-hand '))).toEqual(['by-hand'])
    expect(await add('BY-HAND')).toEqual(['by-hand'])
    expect(await add('other')).toEqual(['by-hand', 'other'])

    expect(
      await afterWrite('deleteHandAddedModel', () =>
        run({
          kind: 'deleteHandAddedModel',
          provider: 'claude',
          model: 'by-hand',
        }),
      ),
    ).toEqual(['other'])
    expect(announcements.map(({ handAdded }) => handAdded)).toEqual([
      ['by-hand'],
      ['by-hand'],
      ['by-hand', 'other'],
      ['other'],
    ])
  })
})
