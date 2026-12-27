import { archivedConversationsIn } from '../../src/main/archived-file'
import type { AgentState, ScheduleLevel } from '../../src/shared/agent-state-contracts'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, vi, type MockInstance } from 'vitest'
import { local } from './scheduled-wall-time'
import { aJobMade } from './scheduling-calls-fixture'
import { FakeProviderSessions, FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import {
  createSessionStore,
  MAX_SCHEDULE_HISTORY_WALKED,
  type SessionStore,
} from '../../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF } from '../helpers/test-host'
import { resourcesRoot } from '../../src/main/resources/resources'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import { scheduleAttemptsIn, type KeptAttempts } from '../../src/main/schedule-attempts-file'
import { clockTime } from '../../src/shared/clock'
import type { RuntimeStatesMessage } from '../../src/shared/runtime-ipc'
import { RecordingSink, syntheticProviderHome, neutralHostDeps } from './host-fixture'
import { migrationsFolder, LISTED } from '../scheduled-jobs-clock-fixture'
import {
  NIGHTLY,
  ProviderDouble,
  settle,
  waitFor,
  type Job,
  type ProviderControl,
} from '../scheduled-jobs-provider-fixture'
import { theFirstFreeName } from './the-first-free-name'

/**
 * Scheduled conversations use one wake-up per newest ledger level at launch and stop.
 * A receipt gives a known minute and a thirty-second lead. A level without that
 * evidence costs one start, once; passed or removed jobs are reported once instead.
 * Pure wording cases use local wall-clock dates. Store cases use real SQLite and
 * migrations; host cases use a provider double that reports actual tool calls and levels.
 * Restart closes the first host and opens another over the same database and attempt
 * file. Quit arms nothing, so timers in the second life belong to launch planning.
 * Call-through spies retain each real timer, delay and callback; tests invoke those
 * callbacks directly. The controlled clock advances one millisecond per read.
 */

/* ══════════════════ the host, over a real store and a provider double ══════════════════ */

/** A delay no other timer in the host uses, and no test waits out. */
const IDLE = 7_654_321

/** A wake-up as the host holds it — read off the private map, as `reopen-while-closing` reads `slots`. */
interface WakeUpRead {
  level: ScheduleLevel
  startAt: number
  failed: number
  timer: ReturnType<typeof setTimeout> | null
  waitingForItsKey: string | null
}

/** What the host keeps about scheduled jobs, as a test reads it. */
export type KeptAttemptsRead = KeptAttempts

/** A timer the host armed: the callback it armed it with and the delay it asked for. */
export interface TimerCall {
  readonly fn: () => void
  readonly delay: number
}

export type WordsInARow = TranscriptEvent & {
  type: 'user_turn' | 'message_queued'
  text: string
  appNotice?: string
}

/** The pause between two starts the host makes by itself, in these tests. */
export const GAP = 120

/**
 * The world of the scheduled-jobs host tests: a host over a real store and a provider double, rebuilt before each test. Each test file calls this once at its top; read per-test state through the returned object (`world.host`, `world.clock`), which a test may also assign.
 */

export function aWakeUpWorld() {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let hosts: RuntimeHost[]
  let handles: FakeSessionHandle[]
  let issued: FakeProviderSessions
  let control: ProviderControl
  let counter: number
  let clock: number
  let window: RecordingSink
  /** Every message the host pushed on `runtime:states`, in order. */
  let pushed: RuntimeStatesMessage[]
  let setTimeoutSpy: MockInstance<typeof setTimeout>
  let clearTimeoutSpy: MockInstance<typeof clearTimeout>
  let infoSpy: MockInstance<typeof console.info>
  let warnSpy: MockInstance<typeof console.warn>
  const tick = (): number => clock++

  /**
   * A host over the shared database and the shared file of attempts. `listening` is what main
   * hands every window: without it the host has nobody to tell, and arms nothing on its own.
   */
  const buildHost = (idleStopAfterMs: number, listening = true): RuntimeHost => {
    const built = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      archived: archivedConversationsIn(db),
      resourcesRoot: () => resourcesRoot(userData),
      createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, control, issued),
      prepareProviderHome: syntheticProviderHome(() => userData),
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      interruptWaitMs: 40,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
      ...(listening
        ? {
            statesMoved: (message: RuntimeStatesMessage): void => {
              pushed.push(message)
            },
          }
        : {}),
      scheduleAttempts: {
        read: () => scheduleAttemptsIn(db).read(),
        write: (kept) => {
          if (control.attemptsCannotBeKept === true) throw new Error('the disk is full')
          if (control.writeAttempts !== undefined) return control.writeAttempts(kept)
          scheduleAttemptsIn(db).write(kept)
        },
      },
      ...(control.closeDrainTimeoutMs === undefined
        ? {}
        : { closeDrainTimeoutMs: control.closeDrainTimeoutMs }),
      startGapMs: GAP,
      keyWhenUnasked: () => control.onTheKey === true,
      ...(control.keys === undefined ? {} : { apiKeys: control.keys.deps }),
      idleStopAfterMs,
    })
    hosts.push(built)
    return built
  }

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-wakeup-host-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-wakeup-host-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = LISTED
    store = createSessionStore(db, tick, undefined, theFirstFreeName)
    counter = 0
    hosts = []
    handles = []
    pushed = []
    control = { failResume: false, resumedAt: [] }
    issued = new FakeProviderSessions()
    // Call-through: the host still gets real timers, the test reads what it armed.
    setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    host = buildHost(IDLE)
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    for (const built of hosts) await built.closeAll()
    // Every countdown and wake-up the hosts armed is unref'd and far off; drop them anyway.
    for (const [index, call] of setTimeoutSpy.mock.calls.entries()) {
      const timer = setTimeoutSpy.mock.results[index]?.value as ReturnType<typeof setTimeout>
      if (call[1] === IDLE) clearTimeout(timer)
    }
    vi.restoreAllMocks()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })

  // ─── Reading what the host holds ─────────────────────────────────────────────────────────────

  const wakeUpsOf = (h: RuntimeHost): Map<string, WakeUpRead> =>
    (h as unknown as { wakeUps: Map<string, WakeUpRead> }).wakeUps

  /** The `setTimeout` call that returned this very timer. */
  const timerCall = (timer: ReturnType<typeof setTimeout> | null): TimerCall => {
    if (timer === null) throw new Error('that wake-up holds no timer')
    const index = setTimeoutSpy.mock.results.findIndex((result) => result.value === timer)
    const call = setTimeoutSpy.mock.calls[index]
    if (index < 0 || call === undefined) throw new Error('no setTimeout call returned that timer')
    return { fn: call[0] as () => void, delay: Number(call[1]) }
  }

  const stateOf = (h: RuntimeHost, id: string): AgentState | undefined =>
    h.agentCard(id, THE_APP_ITSELF, id)?.state

  const ledger = (id: string): TranscriptEvent[] => store.events(id).map((entry) => entry.event)

  const wordsIn = (id: string): WordsInARow[] =>
    ledger(id).filter(
      (event): event is WordsInARow =>
        event.type === 'user_turn' || event.type === 'message_queued',
    )
  const noticesIn = (id: string): WordsInARow[] =>
    wordsIn(id).filter((one) => one.appNotice === 'a-scheduled-job-that-will-not-run')
  const heldNotices = (id: string): WordsInARow[] =>
    noticesIn(id).filter((one) => one.type === 'message_queued')
  /** The provider's own id for a conversation — what its handles carry. */
  const providerIdOf = (id: string): string => {
    const found = store.find(id)
    if (found === null) throw new Error(`${id} has no provider ref`)
    return found.ref.sessionId
  }
  /** Every handle the provider double issued for one conversation: its start, then each resume. */
  const handlesOf = (id: string): FakeSessionHandle[] =>
    handles.filter((handle) => handle.ref.sessionId === providerIdOf(id))
  /** The newest — a resumed conversation has two. */
  const doubleOf = (id: string): FakeSessionHandle => {
    const found = handlesOf(id).at(-1)
    if (found === undefined) throw new Error(`no provider double carries ${id}'s ref`)
    return found
  }
  const runningOf = (id: string): string | undefined =>
    [...host.resumableSessions(), ...host.unresumableSessions()].find((row) => row.sessionId === id)
      ?.running
  const liveCountdowns = (): number => {
    const cleared = new Set(clearTimeoutSpy.mock.calls.map(([timer]) => timer))
    return setTimeoutSpy.mock.calls.filter(
      (call, index) => call[1] === IDLE && !cleared.has(setTimeoutSpy.mock.results[index]?.value),
    ).length
  }
  const levelRows = (id: string): number =>
    ledger(id).filter((event) => event.type === 'scheduled_work').length

  // ─── A life that schedules, and the restart ──────────────────────────────────────────────────

  /** One conversation, in ask mode, opened as a person would in this window. */
  const opens = async (profileId: string, on: RuntimeHost = host): Promise<string> => {
    const { sessionId } = await on.createSession(
      { provider: 'claude', profileId, approvalMode: 'ask', cwd: root },
      window,
    )
    return sessionId
  }

  /**
   * Its provider makes these jobs, as its tool hooks report each call, and lists them as its turn
   * ends. ⚑ So each has a receipt: this app knows the minute it was made in.
   */
  const makes = async (id: string, ...jobs: Job[]): Promise<void> => {
    const before = levelRows(id)
    for (const job of jobs) {
      doubleOf(id).simulateScheduledWork(aJobMade(job, `toolu_${job.id}`, clock))
    }
    doubleOf(id).simulateScheduledWork({ jobs: [...jobs] })
    await waitFor(() => levelRows(id) > before + jobs.length, `${id} to list its jobs`)
    await settle()
  }
  /** Its provider lists these jobs with no call seen: jobs this app has no receipt for. */
  const lists = async (id: string, ...jobs: Job[]): Promise<void> => {
    const before = levelRows(id)
    doubleOf(id).simulateScheduledWork({ jobs: [...jobs] })
    await waitFor(() => levelRows(id) > before, `${id} to list its jobs`)
    await settle()
  }

  /**
   * The first life: these conversations opened at ten to noon, each given the chance to schedule,
   * then the quit. ⚑ A quit arms nothing, so whatever wake-up the next host holds is the LAUNCH's.
   */
  const aFirstLife = async (
    schedule: (ids: string[]) => Promise<void>,
    ...profiles: string[]
  ): Promise<string[]> => {
    const made: string[] = []
    for (const profile of profiles) made.push(await opens(profile))
    await schedule(made)
    await host.closeAll()
    return made
  }
  /** The app starts again at this moment: a new host over the same database. */
  const restartsAt = (moment: number, listening = true): RuntimeHost => {
    clock = moment
    host = buildHost(IDLE, listening)
    return host
  }
  const DUE_WHILE_STOPPED =
    'was due while this conversation was stopped. This app cannot tell whether it ran: check whether its work is still needed.'
  const theHeldNotice = (dueAt: number, prompt = 'check the deploy'): string =>
    `Your scheduled job for ${clockTime(dueAt)} (“${prompt}”) ${DUE_WHILE_STOPPED}`
  const TIME_NOT_KNOWN =
    'runs at a time this app cannot tell, so once this conversation stops this app will not start it for that job. If you still need it then, cancel it and schedule it again.'
  const NOT_LISTED_SINCE_A_RESET =
    'has not shown on your schedule since this conversation was cleared or reset, so this app is not starting the conversation for that job. It will again once the job shows on your schedule. If the job is gone and you still need it, schedule it again.'
  const NOT_READ_IN_FULL =
    'is one this app is not starting this conversation for: it could not read enough of this conversation’s history to plan it. It will again once the job shows on your schedule.'
  /** Rows of this conversation's that hold nothing to plan from, as many as the read looks at. */
  const aLongStretchOfWork = (id: string, from: number): void => {
    db.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<${String(MAX_SCHEDULE_HISTORY_WALKED + 1)})
      INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
      SELECT 'stretch-'||n, '${id}', 0, 10000000+n, 'status', '{"type":"status","state":"working"}', ${String(from)}+n FROM seq`)
  }
  const NO_LONGER_STARTED =
    'has not shown on your schedule since this app last started, or tried to start, this conversation for it, so this app has stopped starting the conversation for that job. If you still need it, list your scheduled jobs, cancel it if it is still there, and schedule it again.'
  /** The newest level in a conversation's ledger, whoever wrote it. */
  const newestLevel = (id: string): TranscriptEvent | undefined =>
    ledger(id)
      .filter((event) => event.type === 'scheduled_work' && 'jobs' in event)
      .at(-1)

  return {
    get userData() {
      return userData
    },
    set userData(value) {
      userData = value
    },
    get root() {
      return root
    },
    set root(value) {
      root = value
    },
    get db() {
      return db
    },
    set db(value) {
      db = value
    },
    get store() {
      return store
    },
    set store(value) {
      store = value
    },
    get host() {
      return host
    },
    set host(value) {
      host = value
    },
    get hosts() {
      return hosts
    },
    set hosts(value) {
      hosts = value
    },
    get handles() {
      return handles
    },
    set handles(value) {
      handles = value
    },
    get issued() {
      return issued
    },
    set issued(value) {
      issued = value
    },
    get control() {
      return control
    },
    set control(value) {
      control = value
    },
    get counter() {
      return counter
    },
    set counter(value) {
      counter = value
    },
    get clock() {
      return clock
    },
    set clock(value) {
      clock = value
    },
    get window() {
      return window
    },
    set window(value) {
      window = value
    },
    get pushed() {
      return pushed
    },
    set pushed(value) {
      pushed = value
    },
    get setTimeoutSpy() {
      return setTimeoutSpy
    },
    set setTimeoutSpy(value) {
      setTimeoutSpy = value
    },
    get clearTimeoutSpy() {
      return clearTimeoutSpy
    },
    set clearTimeoutSpy(value) {
      clearTimeoutSpy = value
    },
    get infoSpy() {
      return infoSpy
    },
    set infoSpy(value) {
      infoSpy = value
    },
    get warnSpy() {
      return warnSpy
    },
    set warnSpy(value) {
      warnSpy = value
    },
    tick,
    buildHost,
    wakeUpsOf,
    timerCall,
    stateOf,
    ledger,
    wordsIn,
    noticesIn,
    heldNotices,
    providerIdOf,
    handlesOf,
    doubleOf,
    runningOf,
    liveCountdowns,
    levelRows,
    opens,
    makes,
    lists,
    aFirstLife,
    restartsAt,
    DUE_WHILE_STOPPED,
    theHeldNotice,
    TIME_NOT_KNOWN,
    NOT_LISTED_SINCE_A_RESET,
    NOT_READ_IN_FULL,
    aLongStretchOfWork,
    NO_LONGER_STARTED,
    newestLevel,
  }
}

type WakeUpWorld = ReturnType<typeof aWakeUpWorld>

/**
 * The app is quit and launched again at 13:00: no wake-up is armed for `f`, and its first life's
 * handle is still its only one. Then a person's message starts it, and its provider lists NIGHTLY.
 * The same steps two cases took, in the same order.
 */
export async function aRestartFindsNoWakeUpUntilAMessageRelistsIt(
  world: WakeUpWorld,
  f: string,
): Promise<void> {
  const { restartsAt, wakeUpsOf, handlesOf, lists } = world
  await world.host.closeAll()
  restartsAt(local(9, 28, 13, 0))
  await settle()
  expect(wakeUpsOf(world.host).has(f)).toBe(false)
  expect(handlesOf(f)).toHaveLength(1)
  const sent = await world.host.startAndSend(f, 'hello', world.window)
  expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
  await waitFor(() => handlesOf(f).length === 2, 'F to be started by the message')
  await settle()
  await lists(f, NIGHTLY)
}
