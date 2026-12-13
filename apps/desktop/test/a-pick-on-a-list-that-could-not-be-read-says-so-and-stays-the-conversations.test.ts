import type { ModelList, SessionSettingChanged } from '../src/shared/model-choice-contracts'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { CatalogueWrites } from '../src/main/database/catalogue-writes'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, type RuntimeEventSink } from './helpers/test-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

/** The model a person added to Claude's list by hand. */
const MINE = 'claude-mine-1'

function levels(...ids: string[]): { id: string; label: string }[] {
  return ids.map((id) => ({ id, label: id }))
}

/** Claude's rows when its list is read: every effort a conversation can start at is offered. */
const CLAUDE_ROWS: ModelChoice[] = [
  {
    id: 'default',
    label: 'Default (recommended)',
    efforts: levels('low', 'medium', 'high'),
    isDefault: true,
    defaultEffort: 'medium',
  },
  {
    id: 'opus',
    label: 'Opus',
    efforts: levels('low', 'medium', 'high', 'max'),
    defaultEffort: 'high',
  },
]

/** A provider whose model list is the rows above, or a refusal while `refusing` says so. */
class CatalogueDouble extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly rows: () => ModelChoice[] | Error,
  ) {
    super(provider)
  }
  override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    await super.listModels(context)
    const answer = this.rows()
    if (answer instanceof Error) throw answer
    return answer
  }
}

function theCases(timing: 'immediate' | 'a turn later'): void {
  let userData: string
  let root: string
  let db: AppDatabase
  let sessions: SessionStore
  let host: RuntimeHost
  let refusing: boolean
  let counter: number
  const window: RuntimeEventSink = {
    ownerId: 'webContents:1',
    aPersonIsBehindIt: true,
    alive: true,
    send: () => {},
    sendLiveness: () => {},
  }
  const run = async <T>(kind: string, input: Record<string, unknown> = {}): Promise<T> =>
    (await executeRuntimeCommand(host, window, { kind, ...input } as Parameters<
      typeof executeRuntimeCommand
    >[2])) as T

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-pick-unread-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-pick-unread-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    sessions = createSessionStore(db)
    refusing = false
    counter = 0
    host = makeHost()
  })

  function makeHost(): RuntimeHost {
    const runtime = new RuntimeHost({
      store: sessions,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) =>
        new CatalogueDouble(provider, () =>
          refusing ? new Error('not signed in') : provider === 'claude' ? CLAUDE_ROWS : [],
        ),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = join(userData, 'provider-homes', profileId ?? 'brobot', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
      listProfiles: () => ['brobot', 'worker'],
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig: fixtureProviderConfig,
    })
    if (timing === 'a turn later') {
      const { writes } = (runtime as unknown as { modelCatalogues: { writes: CatalogueWrites } })
        .modelCatalogues
      const { recordLastPick } = writes
      vi.spyOn(writes, 'recordLastPick').mockImplementation(async (...args) => {
        await setImmediate()
        return recordLastPick(...args)
      })
    }
    return runtime
  }

  afterEach(async () => {
    await host.closeAll()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })

  /**
   * An agent on Claude, a model its person added by hand, and a conversation the person started as
   * that agent.
   */
  const aConversationOfTheAgent = async (): Promise<string> => {
    expect(
      sessions.createAgentIdentity(
        { slug: 'worker', displayName: null, provider: 'claude' },
        { by: 'a-person' },
      ),
    ).not.toBeNull()
    await run('addHandAddedModel', { provider: 'claude', model: MINE })
    const { sessionId } = await host.createSession(
      {
        provider: 'claude',
        profileId: 'worker',
        cwd: root,
        model: 'default',
        reasoningEffort: 'medium',
      },
      window,
    )
    return sessionId
  }

  /** The person picks the hand-added model in that conversation, at the window's door. */
  const pickMine = (sessionId: string): Promise<SessionSettingChanged> =>
    run<SessionSettingChanged>('setSessionSetting', {
      sessionId,
      body: { kind: 'model', value: MINE },
    })

  it('⛔ the list could not be read: the pick is the conversation’s alone, and the answer says the list could not be read', async () => {
    refusing = true
    const sessionId = await aConversationOfTheAgent()
    // The premise: the provider's rows were not read, and the list still holds the hand-added model.
    const list = await run<ModelList>('modelList', { provider: 'claude', profileId: 'worker' })
    expect(list.notAsked).not.toBeNull()
    expect(list.models.map((row) => row.id)).toEqual([MINE])

    const changed = await pickMine(sessionId)

    // The conversation took the model, from its next message.
    expect(changed.settings.pendingModel).toEqual({ value: MINE })
    expect(changed.thePick).toEqual({
      theLastPick: false,
      because: 'the-list-could-not-be-read',
    })
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toBeNull()
  })

  it('⚑ CONTROL · the list was read: the same pick becomes the last pick', async () => {
    const sessionId = await aConversationOfTheAgent()
    const list = await run<ModelList>('modelList', { provider: 'claude', profileId: 'worker' })
    expect(list.notAsked).toBeNull()
    expect(list.models.find((row) => row.id === MINE)?.addedBy).toBe('a-person')

    const changed = await pickMine(sessionId)

    expect(changed.settings.pendingModel).toEqual({ value: MINE })
    expect(changed.thePick).toEqual({ theLastPick: true })
    // The pick keeps the effort the conversation runs at, which the hand-added row offers.
    const effort = changed.settings.reasoningEffort
    expect(effort).toEqual(expect.any(String))
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toEqual({ model: MINE, effort })
  })

  it('keeps the conversation’s last pick after the agent changes provider', async () => {
    const sessionId = await aConversationOfTheAgent()
    expect(sessions.setAgentProvider('worker', 'codex')).toBe(true)

    const changed = await pickMine(sessionId)

    expect(changed.thePick).toEqual({ theLastPick: true })
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toEqual({
      model: MINE,
      effort: changed.settings.reasoningEffort,
    })
  })

  it('keeps a resting conversation’s last pick before the door answers', async () => {
    const sessionId = await aConversationOfTheAgent()
    await host.closeAll()
    host = makeHost()

    const changed = await pickMine(sessionId)

    expect(changed.thePick).toEqual({ theLastPick: true })
    const pick = { model: MINE, effort: changed.settings.reasoningEffort }
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toEqual(pick)
  })

  it('reports a failed last-pick write without recording the pick', async () => {
    const sessionId = await aConversationOfTheAgent()
    db.exec(`
      CREATE TEMP TRIGGER fail_last_pick BEFORE INSERT ON provider_model_setting
      WHEN NEW.last_model IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'fictional last pick write failed');
      END;
    `)

    await expect(pickMine(sessionId)).rejects.toThrow('fictional last pick write failed')

    expect(sessions.lastPicked('claude', 'claude:sign-in')).toBeNull()
  })
}

describe('a person’s pick in a conversation, said against the list it was judged by', () => {
  theCases('immediate')
})

describe('a person’s pick when each catalogue write starts a turn later', () => {
  theCases('a turn later')
})
