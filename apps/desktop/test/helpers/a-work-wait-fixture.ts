import { ProviderDouble } from '../lib/provider-double'
import { RecordingSink, neutralHostDeps } from '../lib/host-fixture'
import { countSqlReads, settle } from './persisted-wait-revision-cases'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { limitsWriterSampler } from '../../src/main/db/fresh-limits-snapshot'
import { windowWriterSampler } from '../../src/main/database/window-writer-stamp'
import { WindowReadEngine } from '../../src/main/db/window-read-engine'
import type {
  WindowReadQuery,
  WindowStoreReader,
} from '../../src/main/database/window-read-protocol'
import { RuntimeHost } from './test-host'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import { resourcesRoot } from '../../src/main/resources/resources'
import { turnsTheAppCutIn } from '../../src/main/turns-the-app-cut-file'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { theFirstFreeName } from '../lib/the-first-free-name'

/**
 * The one fixture the `a-work-wait-is-reconciled` files stand on, split from one file of 2,655 lines. The
 * files call `installWorkWaitFixture()` in their describe and read these bindings as the single
 * describe's lets once were. ⚠️ The bindings are live; a test sets one through its setter, because an
 * imported binding cannot be assigned.
 */

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../../src/main/db/migrations')

export let userData: string
export let root: string
export let db: AppDatabase
export let store: SessionStore
export let host: RuntimeHost
export let handles: FakeSessionHandle[]
export let clock: number
let freezeClock: boolean
let counter: number
let keepTurnsOpen: boolean
let failResume: boolean
let startGap: number
let intervals: (() => void)[]
let firstLoad: Promise<void> | undefined
export let build: (reader?: WindowStoreReader) => RuntimeHost
export let sqlReads: string[] | null
let stampsAvailable: boolean
let shownChanges: string[]

/** Tests set these through the setters: an imported binding cannot be assigned. */
export const setStore = (value: typeof store): void => {
  store = value
}
export const setHost = (value: typeof host): void => {
  host = value
}
export const setClock = (value: typeof clock): void => {
  clock = value
}
export const setFreezeClock = (value: typeof freezeClock): void => {
  freezeClock = value
}
export const setKeepTurnsOpen = (value: typeof keepTurnsOpen): void => {
  keepTurnsOpen = value
}
export const setFailResume = (value: typeof failResume): void => {
  failResume = value
}
export const setStartGap = (value: typeof startGap): void => {
  startGap = value
}
export const setFirstLoad = (value: typeof firstLoad): void => {
  firstLoad = value
}
export const setSqlReads = (value: typeof sqlReads): void => {
  sqlReads = value
}
export const currentSqlReads = (): string[] => {
  if (sqlReads === null) throw new Error('sql reads are not being recorded')
  return sqlReads
}
export const setStampsAvailable = (value: typeof stampsAvailable): void => {
  stampsAvailable = value
}

export const tick = () => (freezeClock ? clock : clock++)
export const window = new RecordingSink('webContents:271')
export const record = (owner: string, event: TranscriptEvent) => {
  const delivery = host['ledgerWrites']
  delivery.writeIntoItsLedger(owner, event as Parameters<typeof delivery.writeIntoItsLedger>[1])
}
export const receipts = (owner: string, piece: string) => store.reconciliationReceipts(owner, piece)
export const captureLegacyCut = () => {
  db.exec('DROP TABLE work_legacy_stall_cut')
  db.exec(
    readFileSync(join(migrationsFolder, '0010_the_legacy_stall_cut.sql'), 'utf8').replaceAll(
      '--> statement-breakpoint',
      '',
    ),
  )
}

export const notices = (owner: string) =>
  store
    .events(owner)
    .filter(
      (one) =>
        one.event.type === 'message_queued' &&
        one.event.appNotice === 'a-work-wait-needs-attention',
    )
export const cycle = async () => {
  intervals.at(-1)!()
  await settle()
}
export const giveToNewWorker = async (
  owner: string,
  task: { profile: string; title: string; brief: string; definition_of_done: string },
) => {
  const { tools } = agentToolsFor(host, owner)
  const made = await tools
    .find((tool) => tool.name === 'create_agent')!
    .call({
      profile_slug: task.profile,
    })
  expect(made.structured).toMatchObject({ outcome: 'ok' })
  return tools
    .find((tool) => tool.name === 'give_work')!
    .call({
      ...task,
      to: 'new',
      conversation_title: task.title,
    })
}

export const create = async () => {
  const { sessionId } = await host.createSession(
    { provider: 'claude', profileId: DEFAULT_PROFILE_ID, approvalMode: 'auto', cwd: root },
    window,
  )
  return { owner: sessionId, work: store.rootOf(sessionId)! }
}
export const waiting = (owner: string, piece: string, on?: Record<string, unknown>) =>
  record(owner, {
    type: 'work_status_set',
    piece,
    line: 'waiting for the fictional target',
    by: owner,
    waiting: true,
    ...(on === undefined ? {} : { on }),
  } as TranscriptEvent)

export const waitContext = {
  host: () => host,
  window,
  handles: () => handles,
  giveToNewWorker,
  replaceHost: (value: RuntimeHost) => {
    host = value
  },
  freezeClock: () => {
    freezeClock = true
  },
  create,
  waiting,
  store: () => store,
  database: () => db,
  build: (reader?: WindowStoreReader) => build(reader),
  openReconciliationReader: () => new WindowReadEngine(join(userData, 'brobot2.sqlite')),
  holdStartup: () => {
    firstLoad = new Promise(() => {})
  },
  now: () => clock,
  advanceTo: (at: number) => {
    clock = at
  },
  cycle,
  notices,
  receipts,
  shownChanges: () => shownChanges,
  startGap: (ms: number) => {
    startGap = ms
  },
  keepTurnsOpen: () => {
    keepTurnsOpen = true
  },
}

/** Each file registers the same hooks, so every test starts from a fresh data folder, database and host. */
export function installWorkWaitFixture(): void {
  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot-reconcile-'))
    root = mkdtempSync(join(tmpdir(), 'brobot-reconcile-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    sqlReads = null
    db = countSqlReads(db, (sql) => sqlReads?.push(sql))
    clock = 1_800_000_000_000
    freezeClock = false
    store = createSessionStore(db, tick, undefined, theFirstFreeName)
    stampsAvailable = true
    shownChanges = []
    const contentStamp = limitsWriterSampler(
      db,
      () => store.canReadFreshSnapshot?.() === true,
      () => clock,
    )
    const windowStamp = windowWriterSampler(
      db,
      () => store.canReadFreshSnapshot?.() === true,
      () => clock,
    )
    firstLoad = undefined
    handles = []
    counter = 0
    keepTurnsOpen = false
    failResume = false
    startGap = 1
    intervals = []
    const actualInterval = globalThis.setInterval
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((
      fn: () => void,
      ms: number,
      ...args: unknown[]
    ) => {
      if (ms === 60_000) intervals.push(fn)
      return Reflect.apply(actualInterval, globalThis, [fn, ms, ...args]) as ReturnType<
        typeof setInterval
      >
    }) as typeof setInterval)
    const issued = new FakeProviderSessions()
    class Runtime extends ProviderDouble {
      private fit(handle: FakeSessionHandle) {
        if (keepTurnsOpen) {
          const machine = (
            handle as unknown as { machine: { beginTurn(): number | null; refusedTurn(): Error } }
          ).machine
          handle.send = async () => {
            if (machine.beginTurn() === null) throw machine.refusedTurn()
          }
        }
        return handle
      }
      override async start(options: StartOptions) {
        return this.fit(await super.start(options))
      }
      override async resume(ref: SessionRef, options: ResumeOptions) {
        if (failResume) throw new Error('fictional provider start failed')
        return this.fit(await super.resume(ref, options))
      }
    }
    build = (windowReader) =>
      new RuntimeHost({
        afterFirstWindowLoad: firstLoad,
        windowReader,
        turnsTheAppCut: turnsTheAppCutIn(db),
        store,
        limitsWriterStamp: () => (stampsAvailable ? contentStamp() : null),
        // What a write touched, for a reconciliation reply that writes overtook twice.
        windowWriterStamp: Object.assign(
          (query: WindowReadQuery) => (stampsAvailable ? windowStamp(query) : null),
          { touchedOwners: windowStamp.touchedOwners },
        ),
        ...neutralHostDeps(() => userData),
        announce: ({ what }) => shownChanges.push(what),
        resourcesRoot: () => resourcesRoot(userData),
        createRuntime: (provider: Provider) => new Runtime(provider, handles, issued),
        prepareProviderHome: (provider, profileId) => {
          const home = join(userData, 'provider-homes', profileId ?? 'default', provider)
          mkdirSync(home, { recursive: true })
          return home
        },
        providerHomePath: (provider) => join(userData, 'provider-homes', provider),
        resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
        newSessionId: () => `fictional-${++counter}`,
        now: tick,
        startGapMs: startGap,
        readProviderConfig: (_provider, home) => ({
          home,
          homeEnv: 'CLAUDE_CONFIG_DIR',
          model: 'm',
          authNote: null,
          files: [],
        }),
      })
    host = build()
  })
  afterEach(async () => {
    await host.closeAll()
    vi.restoreAllMocks()
    db.close()
    for (const folder of [userData, root]) rmSync(folder, { recursive: true, force: true })
  })
}
