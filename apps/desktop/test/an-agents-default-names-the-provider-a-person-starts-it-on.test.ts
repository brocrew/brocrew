import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/test-host'
import { theProviderAStartRunsOn } from '../src/main/runtime/spawn-rails'
import { theProviderOfAnAgent } from '../src/shared/agent-roster'
import {
  fixtureDatabase,
  fixtureFolder,
  fixtureProviderConfig,
  neutralHostDeps,
} from './lib/host-fixture'

/**
 * An agent with no provider of its own may be given a default on either provider, and its sheet
 * says its new conversations start on that default, on that provider. A give to it starts on the
 * default's provider. The person's own start of it must resolve to the same provider.
 */
const levels = (...ids: string[]) => ids.map((id) => ({ id, label: id }))
const ROWS: Record<Provider, ModelChoice[]> = {
  claude: [
    {
      id: 'fern-quiet',
      label: 'Fern quiet',
      efforts: levels('low', 'high'),
      isDefault: true,
      defaultEffort: 'low',
    },
  ],
  codex: [
    {
      id: 'moss-loud',
      label: 'Moss loud',
      efforts: levels('low', 'high'),
      isDefault: true,
      defaultEffort: 'high',
    },
  ],
  opencode: [],
}

class ListedRuntime extends FakeRuntime {
  override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    await super.listModels(context)
    return ROWS[this.provider]
  }
}

describe('an agent with no provider of its own, and a default on one', () => {
  let userData: string
  let db: AppDatabase
  let sessions: SessionStore
  let host: RuntimeHost

  beforeEach(() => {
    userData = fixtureFolder('brobot2-default-provider-')
    db = fixtureDatabase(userData)
    sessions = createSessionStore(db)
    host = new RuntimeHost({
      store: sessions,
      ...neutralHostDeps(() => userData),
      newSessionId: () => 'sess_unused',
      createRuntime: (provider: Provider) => new ListedRuntime(provider),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = join(userData, 'provider-homes', profileId ?? 'brobot', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
      listProfiles: () => ['brobot'],
      readProviderConfig: fixtureProviderConfig,
    })
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  it.each(['claude', 'codex'] as const)(
    'starts it on %s, where its default is, as a give does',
    async (provider) => {
      expect(
        sessions.createAgentIdentity(
          { slug: 'fern', displayName: null, provider: null },
          { by: 'a-person' },
        ),
      ).not.toBeNull()
      const model = ROWS[provider][0]!.id
      const saved = await host.setAgentModelAndEffort('fern', { provider, model, effort: 'high' })
      expect(saved).toMatchObject({ ok: true, choice: { provider, model } })

      // A give that names no provider starts it on its default's provider.
      expect(
        theProviderAStartRunsOn(
          { profile: 'fern' },
          true,
          { provider: provider === 'claude' ? 'codex' : 'claude' },
          {
            modelChoiceOf: (slug) => sessions.modelChoiceOf(slug),
            itsProvider: (slug) =>
              theProviderOfAnAgent(sessions.providerOf(slug), sessions.startedOnOf(slug)),
          },
          null,
        ),
      ).toBe(provider)
      // The person's Start as agent resolves its provider here.
      expect(
        host.resolveProviderLaunch({ profileId: 'fern', askedProvider: null, providers: [] })
          .provider,
      ).toBe(provider)
    },
  )
})
