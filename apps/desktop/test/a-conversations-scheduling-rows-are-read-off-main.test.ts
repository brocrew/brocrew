import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { WindowStoreReader } from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { ScheduleEvidence } from '../src/main/runtime/schedule-evidence'
import { RuntimeHost, THE_APP_ITSELF } from './helpers/test-host'
import { startAWindowReader } from './helpers/start-a-window-reader'
import { RecordingSink, numberedFixtureHostPaths } from './lib/host-fixture'
import { aJobCancelled, aJobMade } from './lib/scheduling-calls-fixture'
import { pollUntil, settle } from './helpers/test-timing'
import { HandleKeepingRuntime } from './helpers/handle-keeping-runtime'

/**
 * # A conversation's scheduling rows are read off main when its start begins (card 1512)
 *
 * The first time a conversation's jobs are planned, its scheduling evidence is read from its
 * ledger, and a conversation with a long scheduling history made main wait over a second for it.
 * Now the window worker reads those rows while the provider starts. When a conversation with
 * scheduling calls in its ledger starts, its evidence is built by the time its first job arrives
 * and main reads nothing; what was kept while the worker read is added after the rows it read.
 * The host still treats the conversation as one that has not used scheduling until that first
 * job: a reset or a stop before it does what it did when nothing had been read.
 *
 * Every case runs the REAL HOST over a real store (temp SQLite, the migrations) and the real
 * window worker, with a provider double that reports each scheduling call as its tool hooks do.
 */

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')
const ONE_SHOT = { id: 'job-a', schedule: '45 14 28 9 *', recurring: false }
const LATER = { id: 'job-b', schedule: '15 16 28 9 *', recurring: false }
const IDLE = 7_654_321

const waitFor = (predicate: () => boolean, what: string) =>
  pollUntil(predicate, what, { attempts: 1000, intervalMs: 10 })

let userData: string
let root: string
let db: AppDatabase
let store: SessionStore
let hosts: RuntimeHost[]
let handles: FakeSessionHandle[]
let issued: FakeProviderSessions
let readers: WindowStoreReader[]
let clock: number
let window: RecordingSink
const tick = (): number => clock++

const buildHost = (windowReader?: WindowStoreReader): RuntimeHost => {
  const built = new RuntimeHost({
    store,
    ...numberedFixtureHostPaths(() => userData, tick),
    createRuntime: (provider: Provider) => new HandleKeepingRuntime(provider, handles, issued),
    interruptWaitMs: 40,
    statesMoved: () => {},
    idleStopAfterMs: IDLE,
    ...(windowReader === undefined
      ? {}
      : { windowReader, windowWriterStamp: windowWriterSampler(db, () => true) }),
  })
  hosts.push(built)
  return built
}

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'brobot2-evidence-read-'))
  root = mkdtempSync(join(tmpdir(), 'brobot2-evidence-read-root-'))
  db = openDatabase(join(userData, 'brobot2.sqlite'))
  applyMigrations(db, migrationsFolder)
  clock = new Date(2026, 8, 28, 12, 0).getTime()
  store = createSessionStore(db, tick)
  hosts = []
  handles = []
  readers = []
  issued = new FakeProviderSessions()
  window = new RecordingSink('webContents:1')
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  for (const built of hosts) await built.closeAll()
  for (const reader of readers) await reader.close()
  vi.restoreAllMocks()
  db.close()
  for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
})

const providerIdOf = (id: string): string => {
  const found = store.find(id)
  if (found === null) throw new Error(`${id} has no provider ref`)
  return found.ref.sessionId
}
const doubleOf = (id: string): FakeSessionHandle => {
  const found = handles.filter((handle) => handle.ref.sessionId === providerIdOf(id)).at(-1)
  if (found === undefined) throw new Error(`no provider double carries ${id}'s ref`)
  return found
}
const handlesOf = (id: string) =>
  handles.filter((handle) => handle.ref.sessionId === providerIdOf(id))
const heldEvidence = (host: RuntimeHost): Map<string, ScheduleEvidence> =>
  (host as unknown as { scheduleEvidence: Map<string, ScheduleEvidence> }).scheduleEvidence

/** The levels this app wrote into the ledger from the receipts, as the jobs each names. */
const levelsTold = (id: string): string[][] =>
  store
    .events(id)
    .flatMap(({ event }) =>
      event.type === 'scheduled_work' && event.jobs !== undefined && event.source === 'app/receipts'
        ? [event.jobs.map((job) => job.id)]
        : [],
    )

type ReadAhead = Map<string, { evidence: ScheduleEvidence }>
const readAheadOf = (host: RuntimeHost): ReadAhead =>
  (host as unknown as { serviceStarts: { readAhead: ReadAhead } }).serviceStarts.readAhead

/** The rows this app wrote to mark a reset of the provider's conversation. */
const resetRows = (id: string) =>
  store.events(id).filter(({ event }) => event.type === 'scheduled_work' && event.reset === true)

let call = 0
const makes = (id: string, job: typeof ONE_SHOT) =>
  doubleOf(id).simulateScheduledWork(aJobMade(job, `toolu_make_${String(++call)}`, clock))
const cancels = (id: string, job: typeof ONE_SHOT) =>
  doubleOf(id).simulateScheduledWork(
    aJobCancelled(job.id, job.id, `toolu_cancel_${String(++call)}`, clock),
  )

/** A conversation with a scheduling call in its ledger and nothing scheduled, after the app quit. */
async function aConversationWithAScheduleBehindIt(): Promise<string> {
  const first = buildHost()
  const { sessionId } = await first.createSession(
    { provider: 'claude', profileId: 'agent-a', approvalMode: 'ask', cwd: root },
    window,
  )
  makes(sessionId, ONE_SHOT)
  await waitFor(() => heldEvidence(first).has(sessionId), 'its first job to be planned')
  cancels(sessionId, ONE_SHOT)
  await settle()
  await first.closeAll()
  clock += 60_000
  return sessionId
}

async function aWorkerOver(file: string): Promise<WindowStoreReader> {
  const reader = await startAWindowReader(file, userData, `evidence-${String(readers.length)}.cjs`)
  readers.push(reader)
  return reader
}

it('🔴 the evidence is read by the worker while the provider starts, and the first job finds it built', async () => {
  const a = await aConversationWithAScheduleBehindIt()
  const reader = await aWorkerOver(join(userData, 'brobot2.sqlite'))
  const host = buildHost(reader)
  expect(heldEvidence(host).has(a)).toBe(false)
  const mainReads = vi.spyOn(store, 'scheduleEvidenceRows')

  await host.startAndSend(a, 'hello', window)
  await waitFor(() => handlesOf(a).length === 2, 'its provider to start again')
  await waitFor(() => readAheadOf(host).has(a), 'the worker’s rows to be built')
  expect(readAheadOf(host).get(a)?.evidence.itsLifeIsOpen).toBe(true)
  // Not yet a conversation that used scheduling: what the host asks of that is as it was.
  expect(heldEvidence(host).has(a)).toBe(false)

  makes(a, LATER)
  await waitFor(() => levelsTold(a).at(-1)?.join() === 'job-b', 'the job to be planned')
  expect(heldEvidence(host).has(a)).toBe(true)
  expect(readAheadOf(host).has(a)).toBe(false)
  expect(mainReads).not.toHaveBeenCalled()
})

it('⛔ rows kept while the worker is still answering are added after the rows it read', async () => {
  const a = await aConversationWithAScheduleBehindIt()
  const real = await aWorkerOver(join(userData, 'brobot2.sqlite'))
  // What the worker read before this start wrote its row: the new life is not in it.
  const stale = await real.read({ kind: 'schedule-evidence', sessionId: a })
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const held: WindowStoreReader = {
    read: async (query, signal) =>
      query.kind === 'schedule-evidence' ? (await gate, stale) : real.read(query, signal),
    close: () => Promise.resolve(),
  }
  const host = buildHost(held)
  const mainReads = vi.spyOn(store, 'scheduleEvidenceRows')

  await host.startAndSend(a, 'hello', window)
  await waitFor(() => handlesOf(a).length === 2, 'its provider to start again')
  await settle()
  expect(heldEvidence(host).has(a)).toBe(false)
  release()
  await waitFor(() => readAheadOf(host).has(a), 'the worker’s rows to be built')

  // The life this start began was kept while the worker read, and is there after the old ones:
  // what is built is what main's own read of the ledger gives.
  expect(mainReads).not.toHaveBeenCalled()
  const reference = new ScheduleEvidence(a, () => 'wall')
  for (const row of store.scheduleEvidenceRows(a).rows) reference.add(row)
  expect(reference.itsLifeIsOpen).toBe(true)
  expect(JSON.stringify(readAheadOf(host).get(a)?.evidence)).toBe(JSON.stringify(reference))
})

it('a reset before the first job is marked, and takes the evidence the worker read', async () => {
  const a = await aConversationWithAScheduleBehindIt()
  const reader = await aWorkerOver(join(userData, 'brobot2.sqlite'))
  const host = buildHost(reader)
  await host.startAndSend(a, 'hello', window)
  await waitFor(() => handlesOf(a).length === 2, 'its provider to start again')
  await waitFor(() => readAheadOf(host).has(a), 'the worker’s rows to be built')
  const mainReads = vi.spyOn(store, 'scheduleEvidenceRows')
  const marked = resetRows(a).length

  doubleOf(a).simulateConversationReset()

  await waitFor(() => resetRows(a).length === marked + 1, 'the reset to be marked')
  expect(heldEvidence(host).has(a)).toBe(true)
  expect(mainReads).not.toHaveBeenCalled()
})

it('a worker that cannot answer leaves the first job to read its evidence on main, as before', async () => {
  const a = await aConversationWithAScheduleBehindIt()
  const real = await aWorkerOver(join(userData, 'brobot2.sqlite'))
  const failing: WindowStoreReader = {
    read: (query, signal) =>
      query.kind === 'schedule-evidence'
        ? Promise.reject(new Error('The window reader is not answering.'))
        : real.read(query, signal),
    close: () => Promise.resolve(),
  }
  const host = buildHost(failing)
  const mainReads = vi.spyOn(store, 'scheduleEvidenceRows')

  await host.startAndSend(a, 'hello', window)
  await waitFor(() => handlesOf(a).length === 2, 'its provider to start again')
  await settle()
  expect(heldEvidence(host).has(a)).toBe(false)
  makes(a, LATER)
  await waitFor(() => heldEvidence(host).has(a), 'main to read it')

  expect(mainReads).toHaveBeenCalledTimes(1)
})

/** A conversation holding a job when the app quit; its ledger has the level this app writes or not. */
async function aConversationHoldingAJob(appLevels: boolean): Promise<string> {
  const first = buildHost()
  const { sessionId } = await first.createSession(
    { provider: 'claude', profileId: 'agent-a', approvalMode: 'ask', cwd: root },
    window,
  )
  makes(sessionId, ONE_SHOT)
  await waitFor(() => heldEvidence(first).has(sessionId), 'its job to be planned')
  await first.closeAll()
  if (!appLevels)
    db.prepare(
      `DELETE FROM events WHERE session_id = ? AND type = 'scheduled_work'
         AND json_extract(payload, '$.source') = 'app/receipts'`,
    ).run(sessionId)
  clock += 60_000
  return sessionId
}

/** The start the host holds for a stopped conversation, read off its private map. */
const wakeUpStartOf = (host: RuntimeHost, id: string): number | undefined =>
  (host as unknown as { wakeUps: Map<string, { startAt: number }> }).wakeUps.get(id)?.startAt

it.each([
  ['holds a job the app knows', () => aConversationHoldingAJob(true)],
  ['holds only a job’s receipt, no level of this app’s', () => aConversationHoldingAJob(false)],
  ['had its only job cancelled', aConversationWithAScheduleBehindIt],
])(
  '🔴 a reset before the first scheduling call is marked when the conversation %s',
  async (_, made) => {
    const a = await made()
    const host = buildHost()
    await host.startAndSend(a, 'hello', window)
    await waitFor(() => handlesOf(a).length === 2, 'its provider to start again')
    const marked = resetRows(a).length

    doubleOf(a).simulateConversationReset()

    await waitFor(() => resetRows(a).length === marked + 1, 'the reset to be marked')
  },
)

it('🔴 a job made before a reset is not started for until its provider lists it again', async () => {
  const a = await aConversationHoldingAJob(false)
  const host = buildHost()
  await host.startAndSend(a, 'hello', window)
  await waitFor(() => handlesOf(a).length === 2, 'its provider to start again')

  doubleOf(a).simulateConversationReset()
  await settle()
  makes(a, LATER)
  await waitFor(() => levelsTold(a).length > 0, 'the job to be planned')
  await host.close(a, THE_APP_ITSELF)
  await waitFor(() => wakeUpStartOf(host, a) !== undefined, 'its wake-up to be armed')

  // Job b came after the reset; job a did not, and nothing starts the conversation for it.
  const due = new Date(2026, 8, 28, 16, 15).getTime()
  expect(wakeUpStartOf(host, a)).toBe(due - 30_000)
})

it('a conversation with no scheduling row in its ledger is not marked by a reset', async () => {
  const host = buildHost()
  const { sessionId } = await host.createSession(
    { provider: 'claude', profileId: 'agent-b', approvalMode: 'ask', cwd: root },
    window,
  )

  doubleOf(sessionId).simulateConversationReset()
  await settle()

  expect(resetRows(sessionId)).toHaveLength(0)
})
