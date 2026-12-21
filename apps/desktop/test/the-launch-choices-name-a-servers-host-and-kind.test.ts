import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Provider, ProviderConnection, ServerTarget } from '@brobot2/shared'
import type { ServerState } from '@brobot2/shared/remote-server'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import type { ServerLink } from '../src/main/connections/server-link'
import { doorOverModules } from '../src/main/providers/index'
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

const READY = { state: 'usable', login: 'account', expiresAt: null } as const

/** A host whose server check runs until the test ends it, with what the door last heard of it. */
async function aServerStillBeingChecked(held?: { offered: boolean; auth: typeof READY }) {
  let checkEnds: () => void = () => undefined
  const check = new Promise<{ offered: boolean; auth: typeof READY }>((resolve) => {
    checkEnds = () => {
      // As the door does: the answer is held before anything awaiting the check hears it.
      held = { offered: true, auth: READY }
      resolve(held)
    }
  })
  const moved: unknown[] = []
  await host.closeAll()
  const door = aDoor(() => userData, [aSignInRecord('codex'), server])
  host = new RuntimeHost({
    ...neutralHostDeps(() => userData),
    door: {
      ...door,
      ownStanding: (id) => (id === server.id ? check : door.ownStanding(id)),
      lastServerStanding: (id) => (id === server.id ? held : undefined),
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
  return { choices, mine, moved, checkEnds }
}

it('answers for this Mac’s connection on a fresh start, whose read is the server’s first check, and reads again once it ends', async () => {
  const { choices, mine, moved, checkEnds } = await aServerStillBeingChecked()
  expect(choices).not.toBe('still waiting')
  if (choices === 'still waiting') return
  expect(choices.connections?.map((one) => one.id)).toEqual([mine])
  expect(moved).toEqual([])
  checkEnds()
  await expect.poll(() => moved).toContainEqual({ what: 'models', provider: 'codex' })
})

it('lists a server as it last answered while its next check runs, without waiting on it', async () => {
  const { choices, mine } = await aServerStillBeingChecked({ offered: true, auth: READY })
  expect(choices).not.toBe('still waiting')
  if (choices === 'still waiting') return
  expect(choices.connections?.map((one) => one.id)).toEqual([mine, server.id])
  expect(choices.connections?.find((one) => one.id === server.id)?.auth?.state).toBe('usable')
})

/**
 * A host over the real door's server standing and a fake link to the server: what the server's
 * check answers is set by the test, and each check the link is asked for is counted.
 */
async function aHostOverTheRealDoor() {
  const records = [aSignInRecord('codex'), server]
  let answer: () => Promise<ServerState> = async () => ({ state: 'ready', reason: '' })
  const checks: ServerTarget[] = []
  const link: ServerLink = {
    runtime: (of) => new FakeRuntime(of.provider),
    check: (of) => {
      checks.push(of)
      return answer()
    },
    models: async () => [{ id: 'gpt-fictional', label: 'Fictional' }] as never,
  }
  const access = Object.fromEntries(
    (['claude', 'codex'] as const).map((provider: Provider) => [
      provider,
      {
        auth: {},
        connections: {
          list: () => records.filter((one) => one.provider === provider),
          resolve: (id?: string | null) => records.find((one) => one.id === id)!,
        },
      },
    ]),
  )
  const base = aDoor(() => userData, records)
  const real = doorOverModules(
    access as never,
    { ...base.connections, keys: base.keys },
    () => undefined,
    () => 0,
    { status: () => ({ provider: 'codex', set: false, setAt: null, inUse: false }) },
    link,
  )
  const moved: unknown[] = []
  await host.closeAll()
  host = new RuntimeHost({
    ...neutralHostDeps(() => userData),
    door: {
      ...base,
      ownStanding: real.ownStanding,
      lastServerStanding: real.lastServerStanding,
      launch: (id, profileId, owned) =>
        id === server.id ? real.launch(id, profileId, owned) : base.launch(id, profileId, owned),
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
  const listed = async (id: string) =>
    (await host.providerLaunchChoices('codex', 'brobot', id)).connections?.map((one) => one.id)
  return {
    checks,
    moved,
    mine,
    listed,
    answers: (next: () => Promise<ServerState>) => {
      answer = next
    },
  }
}

const READ_AGAIN = { what: 'models', provider: 'codex' }
/** Lets every check already answered settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

for (const [stopped, failing, reason] of [
  [
    'cannot connect',
    async (): Promise<ServerState> => ({
      state: 'cannot-connect',
      reason: 'An older version of the agent host is still running a turn.',
    }),
    'An older version of the agent host is still running a turn.',
  ],
  [
    'rejects',
    async (): Promise<ServerState> => {
      throw new Error('The agent host closed its answer.')
    },
    'The agent host closed its answer.',
  ],
] as const) {
  it(`stops listing a server whose check ${stopped} after it was ready, within one read of another connection's choices, and its own read says why`, async () => {
    const { mine, moved, listed, answers } = await aHostOverTheRealDoor()
    expect(await listed(server.id)).toEqual([mine, server.id])
    expect(await listed(mine)).toEqual([mine, server.id])
    await settled()

    answers(failing)
    // This read still offers the server as it last answered, and checks it again behind the read.
    expect(await listed(mine)).toEqual([mine, server.id])
    await expect.poll(() => moved).toContainEqual(READ_AGAIN)
    expect(await listed(mine)).toEqual([mine])

    const own = await host.providerLaunchChoices('codex', 'brobot', server.id)
    expect(own.auth).toMatchObject({ state: 'unknown', reason })
    expect(await host.checkProviderAuth('codex', 'brobot', false, server.id)).toMatchObject({
      state: 'unknown',
      reason,
    })
  })
}

it('has two asks share one running check, and an ask after it settles checks afresh without reading again', async () => {
  const { checks, moved, mine, listed, answers } = await aHostOverTheRealDoor()
  let checkEnds: () => void = () => undefined
  answers(
    () =>
      new Promise((resolve) => {
        checkEnds = () => resolve({ state: 'ready', reason: '' })
      }),
  )
  expect(await listed(mine)).toEqual([mine])
  expect(await listed(mine)).toEqual([mine])
  expect(checks).toHaveLength(1)

  checkEnds()
  await expect.poll(() => moved).toContainEqual(READ_AGAIN)
  await settled()
  const readsAgain = moved.length
  answers(async () => ({ state: 'ready', reason: '' }))
  expect(await listed(mine)).toEqual([mine, server.id])
  await expect.poll(() => checks).toHaveLength(2)
  // The same answer again moves nothing, so nothing reads again.
  await settled()
  expect(moved).toHaveLength(readsAgain)
})
