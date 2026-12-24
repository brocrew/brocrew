import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { AgentToLaunch, AgentDoor } from '../src/main/agent-launch'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { aDoor, aSignInRecord } from './helpers/a-door'
import { anAgentElsewhere } from './lib/an-agent-elsewhere'
import { RuntimeHost } from './helpers/test-host'
import { neutralHostDeps, RecordingSink } from './lib/host-fixture'

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

/**
 * The host starts an agent with one call on its door and takes everything about the agent's folder
 * from the answer, so the folder may be on a machine the host cannot read.
 */

const FOLDER = '/elsewhere/work'
const HOME = '/elsewhere/home'
const OTHER_CONNECTION = 'test-codex-sign-in'

let userData: string
let db: AppDatabase
let host: RuntimeHost
let asked: AgentToLaunch[]
let started: StartOptions[]
let folderIsRight = true
/** What the host asked the door, in order. */
let order: string[]
/** The connection the host named when it asked about the folder. */
let folderAskedOn: (string | undefined)[]
/** …and the address a folder of its own would be named by. */
let folderAskedFor: (string | undefined)[]
let resumed: ResumeOptions[]

const native = new FakeProviderSessions()

class Recording extends FakeRuntime {
  override async start(options: StartOptions) {
    started.push(options)
    return super.start(options)
  }
  override async resume(ref: SessionRef, options: ResumeOptions) {
    resumed.push(options)
    return super.resume(ref, options)
  }
}

const notHere = (what: string) => (): never => {
  throw new Error(`the host asked this machine for ${what}`)
}

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'brobot2-one-call-'))
  db = openDatabase(join(userData, 'app.db'))
  applyMigrations(db, migrationsFolder)
  const other = { ...aSignInRecord('codex'), id: OTHER_CONNECTION }
  db.prepare(
    'INSERT INTO provider_connection(id,provider,name,auth_method,credential_source) VALUES(?,?,?,?,?)',
  ).run(other.id, other.provider, other.name, other.authMethod, other.credentialSource)
  asked = []
  folderIsRight = true
  order = []
  folderAskedOn = []
  folderAskedFor = []
  started = []
  resumed = []
  const base = aDoor(() => userData, [aSignInRecord('claude'), aSignInRecord('codex'), other])
  const door: AgentDoor = {
    ...base,
    chosen: (provider, recorded) => {
      order.push('connection')
      return base.chosen(provider, recorded)
    },
    launchAgent: async (agent) => {
      asked.push(agent)
      return anAgentElsewhere(agent, new Recording(agent.provider, { sessions: native }), HOME)
    },
    workingFolder: (_profile, _asked, connectionId, address) => {
      order.push('folder')
      folderAskedOn.push(connectionId)
      folderAskedFor.push(address)
      if (!folderIsRight) throw new Error('cwd does not exist: /not/there')
      return FOLDER
    },
  }
  host = new RuntimeHost({
    ...neutralHostDeps(() => userData),
    door,
    store: createSessionStore(db),
    providerHomePath: () => HOME,
    newSessionId: () => 'sess_one',
    resolveCwd: notHere('the working folder'),
    readInstructions: notHere('the instructions'),
    readProviderConfig: notHere('the configuration'),
  })
})

afterEach(async () => {
  await host.closeAll()
  db.close()
  rmSync(userData, { recursive: true, force: true })
})

it('starts and reopens an agent with what its one launch call answers', async () => {
  const sink = new RecordingSink()
  const created = await host.createSession({ provider: 'codex' }, sink)

  expect(asked).toHaveLength(1)
  // Named before it starts by the number its own work then gets.
  expect(asked[0]!.address).toBe('W1')
  expect(folderAskedFor).toEqual(['W1'])
  // The folder is asked about on the connection the start will run on.
  expect(folderAskedOn).toEqual(['codex:sign-in'])
  expect(created).toMatchObject({
    cwd: FOLDER,
    providerHome: HOME,
    config: { homeEnv: 'ELSEWHERE' },
    instructions: { note: 'read where the program runs' },
  })
  expect(started).toHaveLength(1)
  expect(started[0]).toMatchObject({
    cwd: FOLDER,
    providerHome: HOME,
    systemHint: 'Work carefully.',
  })

  await host.close(created.sessionId, sink)
  const reopened = await host.resumeSession(created.sessionId, sink)

  expect(asked).toHaveLength(2)
  expect(asked[1]!.folder).toBe(FOLDER)
  expect(asked[1]!.address).toBe('W1')
  expect(createSessionStore(db).rootOf(created.sessionId)?.label).toBe('W1')
  expect(reopened).toMatchObject({
    cwd: FOLDER,
    providerHome: HOME,
    config: { homeEnv: 'ELSEWHERE' },
  })
  expect(resumed).toHaveLength(1)
  expect(resumed[0]).toMatchObject({ providerHome: HOME })
})

it('refuses a wrong folder before it asks about the connection', async () => {
  folderIsRight = false
  await expect(
    host.createSession({ provider: 'codex', cwd: '/not/there' }, new RecordingSink()),
  ).rejects.toThrow('cwd does not exist: /not/there')
  // Nothing about the connection was asked after the folder, so no sign-in copy was waited for.
  expect(order.slice(order.indexOf('folder') + 1)).toEqual([])
  expect(asked).toEqual([])
  expect(started).toEqual([])
})

it.each([
  ['neither connection nor model', { provider: 'codex' }],
  ['no connection', { provider: 'codex', model: 'fake-codex-a' }],
  ['no model', { provider: 'codex', connectionId: 'codex:sign-in' }],
] as const)(
  'a start as written with %s is refused and makes no conversation',
  async (_left, input) => {
    host.theGiveIsAsWritten = true

    await expect(host.createSession(input, new RecordingSink())).rejects.toThrow(
      /names its connection and its model.*no conversation was made/i,
    )

    expect(asked).toEqual([])
    expect(started).toEqual([])
    expect(db.prepare('SELECT count(*) AS n FROM provider_session').get()).toEqual({ n: 0 })
  },
)

it('starts exactly once with the connection and model supplied by the caller', async () => {
  host.theGiveIsAsWritten = true
  const created = await host.createSession(
    { provider: 'codex', connectionId: OTHER_CONNECTION, model: 'fake-codex-b' },
    new RecordingSink(),
  )

  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ provider: 'codex', connectionId: OTHER_CONNECTION })
  expect(started).toHaveLength(1)
  expect(started[0]).toMatchObject({ model: 'fake-codex-b' })
  expect(created.connectionId).toBe(OTHER_CONNECTION)
  expect(db.prepare('SELECT connection_id, model FROM provider_session').all()).toEqual([
    { connection_id: OTHER_CONNECTION, model: 'fake-codex-b' },
  ])
})
