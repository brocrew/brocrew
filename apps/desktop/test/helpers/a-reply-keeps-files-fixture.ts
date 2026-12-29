import { personOpener } from './person-opens-session'
import { callOn } from './call-tool'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { AgentToolset } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import type { WorkSearchReader } from '../../src/main/database/work-search-reader'
import { RuntimeHost } from './test-host'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import { resourcesRoot } from '../../src/main/resources/resources'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import {
  RecordingSink,
  syntheticProviderHome,
  fixtureProviderConfig,
  neutralHostDeps,
} from '../lib/host-fixture'
import { theFirstFreeName } from '../lib/the-first-free-name'

const here = dirname(fileURLToPath(import.meta.url))
export const migrationsFolder = join(here, '../../src/main/db/migrations')

/** An INDEPENDENT hash: never the app's own, so a writer and its reader cannot agree on a mistake. */
export const shaOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/**
 * The one fixture the `a-reply-keeps-the-files-it-was-handed-exactly-as-they-were` files stand on, split
 * from one file of 1,592 lines. Each file calls `installReplyKeepsFilesFixture()` inside its describe and
 * reads these bindings as the single describe's lets once were; no test assigns them.
 */

export let userData: string
export let root: string
export let db: AppDatabase
export let store: SessionStore
export let host: RuntimeHost
let hosts: RuntimeHost[]
let issued: FakeProviderSessions
let counter: number
let clock: number
export let window: RecordingSink
let pairs: number
export const tick = (): number => clock++

export const buildHost = (workSearchReader?: WorkSearchReader): RuntimeHost => {
  const built = new RuntimeHost({
    store,
    workSearchReader,
    ...neutralHostDeps(() => userData),
    resourcesRoot: () => resourcesRoot(userData),
    createRuntime: (provider: Provider) => new FakeRuntime(provider, { sessions: issued }),
    prepareProviderHome: syntheticProviderHome(() => userData),
    providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
    resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
    newSessionId: () => `sess_${++counter}`,
    now: tick,
    readProviderConfig: fixtureProviderConfig,
  })
  hosts.push(built)
  return built
}

export const personOpens = personOpener(() => ({ host, root, window }), 'ask')

export const bringIdentityIntoBeing = async (profileId: string): Promise<void> => {
  const id = await personOpens(profileId)
  await host.close(id, window)
}

/** The toolset a session's calls are driven through, built the way the launch builds it. */
export const toolsOf = (sessionId: string): AgentToolset => agentToolsFor(host, sessionId)

export const ledger = (sessionId: string): TranscriptEvent[] =>
  store.events(sessionId).map((entry) => entry.event)

/** A PM that gave a piece of work to a worker, through the real door: the state every test starts from. */
export const workWasGiven = async (
  text = 'the work',
): Promise<{ pm: string; worker: string; pmTools: AgentToolset; task: string }> => {
  const nth = ++pairs
  const workerProfile = `worker-${String(nth)}`
  await bringIdentityIntoBeing(workerProfile)
  const pm = await personOpens(`pm-${String(nth)}`)
  const pmTools = toolsOf(pm)
  const given = await callOn(pmTools, 'give_work', {
    to: 'new',
    conversation_title: text,
    definition_of_done: 'The requested result and its checks are recorded.',
    profile: workerProfile,
    title: text,
    brief: text,
  })
  expect(given.outcome, JSON.stringify(given)).toBe('ok')
  return { pm, worker: given.agent as string, pmTools, task: given.piece as string }
}

export const taskOf = (sessionId: string, piece: string) =>
  store.piecesOwnedBy(sessionId).find((one) => one.piece === piece)

export const reply = async (
  sessionId: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> => callOn(toolsOf(sessionId), 'reply_to_parent', args)

/** A file in the working folder, from a string or from raw bytes. */
export const wrote = (name: string, content: Buffer | string): string => {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}

/** What is kept, by hash directory. Dot-names are temporary files, which are not kept anything. */
export const keptHashes = (): string[] => {
  try {
    return readdirSync(resourcesRoot(userData))
      .filter((name) => !name.startsWith('.'))
      .sort()
  } catch {
    return []
  }
}

export function installReplyKeepsFilesFixture(): void {
  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-keeps-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-keeps-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 7_000_000
    store = createSessionStore(db, tick, undefined, theFirstFreeName)
    counter = 0
    hosts = []
    issued = new FakeProviderSessions()
    host = buildHost()
    window = new RecordingSink('webContents:1')
    pairs = 0
  })

  afterEach(async () => {
    for (const built of hosts) await built.closeAll()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })
}
