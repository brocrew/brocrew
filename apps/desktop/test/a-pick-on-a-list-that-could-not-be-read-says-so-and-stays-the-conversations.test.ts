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

/**
 * # A person's pick in a conversation, while the provider's list could not be read
 *
 * The host's model door (`setSessionSetting`) answers what a person's pick became beyond the
 * conversation (`thePick`): the agent's default and the last pick, or the conversation's alone and
 * why. While the provider's rows could not be read, the list holds only the models a person added
 * by hand, and the answer is "the list could not be read" — the reason the window puts in words.
 *
 * - ⛔ **The list could not be read**: a pick of a model the person added by hand is the
 *   conversation's alone, the answer says the list could not be read, and neither the agent's
 *   default nor the last pick moves.
 * - ⚑ **Control, the list was read**: the same pick of the same hand-added model becomes the
 *   agent's default and the last pick.
 *
 * The existing tests reach `thePick` only through the window's words for an answer
 * (`whatAPickBecameSays`), never through the host door, so no test sees which reason the host
 * gives. While the list cannot be read, a hand-added model's row offers no effort, so without
 * its own rule the pick would still be kept from the default, but answered as "the list does not
 * hold it", which tells the person something false.
 */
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
  let beforeSavingDefault: (() => void) | undefined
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
    beforeSavingDefault = undefined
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
      const { saveModelChoice, recordLastPick } = writes
      vi.spyOn(writes, 'saveModelChoice').mockImplementation(async (...args) => {
        await setImmediate()
        beforeSavingDefault?.()
        return saveModelChoice(...args)
      })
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
   * that agent, running on what a start names when nothing else does.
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
      { provider: 'claude', profileId: 'worker', cwd: root },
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
      itsAgentsDefault: false,
      theLastPick: false,
      because: 'the-list-could-not-be-read',
    })
    // Neither the agent's default nor the provider's last pick moved.
    expect(sessions.modelChoiceOf('worker')).toBeNull()
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toBeNull()
  })

  it('⚑ CONTROL · the list was read: the same pick becomes the agent’s default and the last pick', async () => {
    const sessionId = await aConversationOfTheAgent()
    const list = await run<ModelList>('modelList', { provider: 'claude', profileId: 'worker' })
    expect(list.notAsked).toBeNull()
    expect(list.models.find((row) => row.id === MINE)?.addedBy).toBe('a-person')

    const changed = await pickMine(sessionId)

    expect(changed.settings.pendingModel).toEqual({ value: MINE })
    expect(changed.thePick).toEqual({ itsAgentsDefault: true, theLastPick: true })
    // The pick keeps the effort the conversation runs at, which the hand-added row offers.
    const effort = changed.settings.reasoningEffort
    expect(effort).toEqual(expect.any(String))
    expect(sessions.modelChoiceOf('worker')).toEqual({ provider: 'claude', model: MINE, effort })
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toEqual({ model: MINE, effort })
  })

  it.each([
    ['the default save is declined', 'it-names-no-agent'],
    ['the default is for another provider', 'its-agent-runs-on-another-provider'],
  ] as const)('keeps the last pick when %s', async (scenario, because) => {
    const sessionId = await aConversationOfTheAgent()
    if (scenario === 'the default save is declined') {
      db.exec(`
        CREATE TEMP TRIGGER decline_default BEFORE UPDATE OF model_choice ON agent_identity
        WHEN OLD.slug = 'worker'
        BEGIN
          SELECT RAISE(IGNORE);
        END;
      `)
    } else {
      expect(sessions.setAgentProvider('worker', 'codex')).toBe(true)
    }
    const defaultBefore = sessions.modelChoiceOf('worker')

    const changed = await pickMine(sessionId)

    expect(changed.thePick).toEqual({ itsAgentsDefault: false, theLastPick: true, because })
    expect(sessions.modelChoiceOf('worker')).toEqual(defaultBefore)
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toEqual({
      model: MINE,
      effort: changed.settings.reasoningEffort,
    })
  })

  if (timing === 'a turn later') {
    it('keeps the last pick and reports the provider change while saving the default', async () => {
      const sessionId = await aConversationOfTheAgent()
      beforeSavingDefault = () => {
        expect(sessions.setAgentProvider('worker', 'codex')).toBe(true)
      }

      const changed = await pickMine(sessionId)

      expect(changed.thePick).toEqual({
        itsAgentsDefault: false,
        theLastPick: true,
        because: 'its-agent-runs-on-another-provider',
      })
      expect(sessions.modelChoiceOf('worker')).toBeNull()
      expect(sessions.lastPicked('claude', 'claude:sign-in')).toEqual({
        model: MINE,
        effort: changed.settings.reasoningEffort,
      })
    })
  }

  it('keeps a resting conversation’s default and last pick before the door answers', async () => {
    const sessionId = await aConversationOfTheAgent()
    await host.closeAll()
    host = makeHost()

    const changed = await pickMine(sessionId)

    expect(changed.thePick).toEqual({ itsAgentsDefault: true, theLastPick: true })
    const pick = { model: MINE, effort: changed.settings.reasoningEffort }
    expect(sessions.modelChoiceOf('worker')).toEqual({ provider: 'claude', ...pick })
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toEqual(pick)
  })

  it('rolls back the default when recording the last pick throws', async () => {
    const sessionId = await aConversationOfTheAgent()
    db.exec(`
      CREATE TEMP TRIGGER fail_last_pick BEFORE INSERT ON provider_model_setting
      WHEN NEW.last_model IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'fictional last pick write failed');
      END;
    `)

    await expect(pickMine(sessionId)).rejects.toThrow('fictional last pick write failed')

    expect(sessions.modelChoiceOf('worker')).toBeNull()
    expect(sessions.lastPicked('claude', 'claude:sign-in')).toBeNull()
  })
}

describe('a person’s pick in a conversation, said against the list it was judged by', () => {
  theCases('immediate')
})

describe('a person’s pick when each catalogue write starts a turn later', () => {
  theCases('a turn later')
})
