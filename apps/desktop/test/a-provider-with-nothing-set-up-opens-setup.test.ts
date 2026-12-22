import { numberedFixtureHostPaths } from './lib/host-fixture'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { ProviderConnectionUnavailable } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost, doorOver } from './helpers/test-host'

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const nothing = { state: 'absent', reason: 'Add a connection in Providers.' }

let userData: string
let db: AppDatabase
let host: RuntimeHost

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'brobot2-nothing-set-up-'))
  db = openDatabase(join(userData, 'brobot2.sqlite'))
  applyMigrations(db, migrationsFolder)
  const deps = {
    store: createSessionStore(db),
    ...numberedFixtureHostPaths(
      () => userData,
      () => 1_000_000,
    ),
    createRuntime: () => new FakeRuntime('claude'),
    providersMoved: () => undefined,
  }
  const built = doorOver(deps)
  host = new RuntimeHost({
    ...deps,
    // No OpenCode connection was added: it has none built in.
    door: {
      ...built,
      chosen: (provider, recorded) => {
        if (provider === 'opencode') throw new ProviderConnectionUnavailable()
        return built.chosen(provider, recorded)
      },
    },
  })
})

afterEach(async () => {
  await host.closeAll()
  db.close()
  rmSync(userData, { recursive: true, force: true })
})

it('answers its setup reads as absent or empty instead of failing them', async () => {
  await expect(host.checkProviderAuth('opencode', 'default')).resolves.toEqual(nothing)

  const choices = await host.providerLaunchChoices('opencode')
  expect(choices).toMatchObject({
    auth: nothing,
    ready: false,
    connections: [],
    conversationConnections: [],
    list: { models: [], notAsked: { reason: 'refused', setupRequired: true } },
  })
  expect(choices.defaultConnectionId).toBeUndefined()

  const resolved = await host.resolveProviderLaunch({ askedProvider: 'opencode', providers: [] })
  expect(resolved.provider).toBe('opencode')
  expect(resolved.connectionId).toBeUndefined()
})
