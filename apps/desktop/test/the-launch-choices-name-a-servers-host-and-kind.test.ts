import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { aDoor, aSignInRecord } from './helpers/a-door'
import { RuntimeHost } from './helpers/test-host'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

/**
 * What a person picks a connection from says which of them run on a server: the host it is on, and
 * the kind it is of, as the connections list says them. The page reads the host to ask for a folder
 * there instead of one on this Mac.
 */

const server: ProviderConnection = {
  id: 'server-1',
  provider: 'codex',
  name: 'Build box',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  sshHost: 'build-box',
  enabled: true,
}

let userData: string
let db: AppDatabase
let host: RuntimeHost

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'brobot2-launch-choices-'))
  db = openDatabase(join(userData, 'app.db'))
  applyMigrations(db, migrationsFolder)
  host = new RuntimeHost({
    ...neutralHostDeps(() => userData),
    door: aDoor(() => userData, [aSignInRecord('codex'), server]),
    store: createSessionStore(db),
    providerHomePath: () => userData,
    newSessionId: () => 'sess_one',
    resolveCwd: () => userData,
    readInstructions: () => ({ instructions: { injected: [] } as never, systemHint: undefined }),
    readProviderConfig: fixtureProviderConfig,
  })
})

afterEach(async () => {
  await host.closeAll()
  db.close()
  rmSync(userData, { recursive: true, force: true })
})

it('names the host and the kind of a server connection, and of no other', async () => {
  const choices = await host.providerLaunchChoices('codex', 'brobot', server.id)
  const row = (id: string) => choices.connections?.find((one) => one.id === id)
  expect(row(server.id)).toMatchObject({ sshHost: 'build-box', kind: 'codex-server' })
  const mine = row(aSignInRecord('codex').id)
  expect(mine).toMatchObject({ kind: 'codex-subscription' })
  expect(mine?.sshHost).toBeUndefined()
})

it('answers for this Mac’s connection while a server’s first setup runs, and reads again once it ends', async () => {
  let setupEnds: () => void = () => undefined
  const setup = new Promise<{
    offered: boolean
    auth: { state: 'usable'; login: 'account'; expiresAt: null }
  }>((resolve) => {
    setupEnds = () =>
      resolve({ offered: true, auth: { state: 'usable', login: 'account', expiresAt: null } })
  })
  const moved: unknown[] = []
  await host.closeAll()
  const door = aDoor(() => userData, [aSignInRecord('codex'), server])
  host = new RuntimeHost({
    ...neutralHostDeps(() => userData),
    door: {
      ...door,
      ownStanding: (id) => (id === server.id ? setup : door.ownStanding(id)),
      settingUp: (id) => id === server.id,
    },
    store: createSessionStore(db),
    providerHomePath: () => userData,
    newSessionId: () => 'sess_one',
    resolveCwd: () => userData,
    readInstructions: () => ({ instructions: { injected: [] } as never, systemHint: undefined }),
    readProviderConfig: fixtureProviderConfig,
    providersMoved: (message) => moved.push(message),
  })
  const mine = aSignInRecord('codex').id
  const choices = await Promise.race([
    host.providerLaunchChoices('codex', 'brobot', mine),
    new Promise<'still waiting'>((resolve) => setTimeout(() => resolve('still waiting'), 2_000)),
  ])
  expect(choices).not.toBe('still waiting')
  if (choices === 'still waiting') return
  expect(choices.connections?.map((one) => one.id)).toEqual([mine])
  expect(moved).toEqual([])
  setupEnds()
  await expect.poll(() => moved).toContainEqual({ what: 'models', provider: 'codex' })
})
