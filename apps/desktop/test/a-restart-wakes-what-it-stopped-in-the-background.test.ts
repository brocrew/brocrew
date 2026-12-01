import { waitFor } from './lib/f093-host'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { FakeLaunchGate, FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { type RuntimeStatesMessage } from '../src/shared/runtime-ipc'
import { RecordingSink, fixtureHostPaths, fixtureProviderConfig } from './lib/host-fixture'

/**
 * # ⚑ A restart wakes the conversations whose background work it stopped
 *
 * Landing coverage for the host's half of "a restart says what it stopped". At launch — and only when
 * a window is listening — each conversation the newest quit closed, with background work its ledger
 * still listed running, is held a notice (what stopped, and when, in its own words) and then STARTED,
 * so that its turn drives the work again. ⚑ **One at a time, each five seconds after the last ended**,
 * so a night's worth of agents is not restarted in one breath. ⛔ Never for a quit older than a day, a
 * conversation with nothing running, or a host nobody listens to. A start that fails ends the words
 * it waited with, and says so.
 */

const THE_NOTICE = 'background-work-a-restart-stopped'
const SPACING = 5_000

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

/** A moment on the Mac's wall clock in 2026, whatever the zone. */
const local = (month: number, day: number, hour: number, minute: number, second = 0): number =>
  new Date(2026, month - 1, day, hour, minute, second).getTime()

/** What a test can switch on the provider double. */
interface ProviderControl {
  /** While set, a resume fails the way a machine that cannot spawn a process does. */
  failResume: boolean
  /** Where a host built while it is set holds its launches. */
  gate?: FakeLaunchGate
}

/** The provider double: every handle it issues, a start and a resume alike. */
class ProviderDouble extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly handles: FakeSessionHandle[],
    private readonly control: ProviderControl,
    sessions: FakeProviderSessions,
  ) {
    super(provider, { sessions, ...(control.gate === undefined ? {} : { gate: control.gate }) })
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    const handle = await super.start(options)
    this.handles.push(handle)
    return handle
  }
  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    if (this.control.failResume) throw new Error('the machine refused to spawn')
    const handle = await super.resume(ref, options)
    this.handles.push(handle)
    return handle
  }
}

type WordsInARow = TranscriptEvent & {
  type: 'user_turn' | 'message_queued'
  text: string
  appNotice?: string
}

describe('a restart wakes what it stopped in the background', () => {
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
  let pushed: RuntimeStatesMessage[]
  let setTimeoutSpy: MockInstance<typeof setTimeout>
  let warnSpy: MockInstance<typeof console.warn>
  const tick = (): number => clock++

  const buildHost = (listening = true, deferred = false): RuntimeHost => {
    const built = new RuntimeHost({
      store,
      deferStartupUntilFirstList: deferred,
      ...fixtureHostPaths(() => userData),
      createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, control, issued),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      interruptWaitMs: 40,
      readProviderConfig: fixtureProviderConfig,
      ...(listening
        ? { statesMoved: (message: RuntimeStatesMessage): void => void pushed.push(message) }
        : {}),
      idleStopAfterMs: 86_400_000,
    })
    hosts.push(built)
    return built
  }

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-restart-wake-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-restart-wake-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = local(9, 28, 11, 0)
    store = createSessionStore(db, tick)
    counter = 0
    hosts = []
    handles = []
    pushed = []
    control = { failResume: false }
    issued = new FakeProviderSessions()
    setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    vi.spyOn(console, 'info').mockImplementation(() => {})
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    host = buildHost()
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    for (const built of hosts) await built.closeAll()
    vi.restoreAllMocks()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })

  const ledger = (id: string): TranscriptEvent[] => store.events(id).map((entry) => entry.event)
  const wordsIn = (id: string): WordsInARow[] =>
    ledger(id).filter(
      (event): event is WordsInARow =>
        event.type === 'user_turn' || event.type === 'message_queued',
    )
  const noticesIn = (id: string): WordsInARow[] =>
    wordsIn(id).filter((one) => one.appNotice === THE_NOTICE)
  const providerIdOf = (id: string): string => {
    const found = store.find(id)
    if (found === null) throw new Error(`${id} has no provider ref`)
    return found.ref.sessionId
  }
  const handlesOf = (id: string): FakeSessionHandle[] =>
    handles.filter((handle) => handle.ref.sessionId === providerIdOf(id))

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
  }

  /** The five-second spacing timers the host has armed, newest last, as callbacks to run by hand. */
  const spacings = (): (() => void)[] =>
    setTimeoutSpy.mock.calls
      // The spacing's callback is a promise's own `resolve`, which no other five-second timer is.
      .filter(([fn, delay]) => delay === SPACING && String(fn).includes('[native code]'))
      .map(([fn]) => fn as () => void)

  const opens = async (profileId: string): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, approvalMode: 'ask', cwd: root },
      window,
    )
    return sessionId
  }
  /** The first life: opened at 11:00, then the quit that stamps them. */
  const aFirstLife = async (...profiles: string[]): Promise<string[]> => {
    clock = local(9, 28, 11, 0)
    const made: string[] = []
    for (const profile of profiles) made.push(await opens(profile))
    await host.closeAll()
    return made
  }
  const runsInTheBackground = (id: string, ...names: string[]): void => {
    store.append(
      id,
      store.nextOrdinal(id),
      {
        type: 'background_work',
        running: names.map((description, i) => ({ id: `t${String(i)}`, description })),
        source: 'test',
      } as unknown as TranscriptEvent,
      local(9, 28, 11, 30),
    )
  }
  const restartsAt = (moment: number, listening = true, deferred = false): RuntimeHost => {
    clock = moment
    host = buildHost(listening, deferred)
    if (deferred) void host.listConversations()
    return host
  }

  /** The first spacing runs: the conversation is started, and what was held goes in as its turn. */
  const startedFiveSecondsOnAndTold = async (id: string, handlesBefore: number): Promise<void> => {
    await waitFor(() => spacings().length === 1, 'the first spacing to be armed')
    spacings()[0]?.()
    await waitFor(
      () => handlesOf(id).length === handlesBefore + 1,
      'the conversation to be started',
    )
    await waitFor(
      () =>
        ledger(id).some(
          (event) =>
            event.type === 'user_turn' && event.text.includes('stopped your background work'),
        ),
      'the notice to go in as its turn',
    )
  }

  it('passes the app quit reason to the active provider session', async () => {
    const id = await opens('agent-a')
    const close = vi.spyOn(handlesOf(id)[0]!, 'close')
    await host.closeAll()
    expect(close).toHaveBeenCalledExactlyOnceWith('app-quit')
  })

  it.each([false, true])(
    '🔴 a conversation whose background work the quit stopped is held a notice at once and started five seconds on, and the notice goes in as its turn (deferred %s)',
    async (deferred) => {
      const [a, b] = await aFirstLife('agent-a', 'agent-b')
      if (a === undefined || b === undefined) throw new Error('two conversations were opened')
      runsInTheBackground(a, 'Run the full live test')
      const before = { a: handlesOf(a).length, b: handlesOf(b).length }

      restartsAt(local(9, 28, 12, 0), true, deferred)
      if (deferred) {
        expect(noticesIn(a)).toHaveLength(0)
        await waitFor(() => noticesIn(a).length > 0, 'the startup the first list begins')
      }
      // Held, at once, in its own words, as the app's own notice; the conversation is not started yet.
      const held = noticesIn(a)
      expect(held).toHaveLength(1)
      expect(held[0]?.text).toContain('stopped your background work: “Run the full live test”')
      expect(held[0]?.text).toContain('Start it again if it’s still needed.')
      expect(handlesOf(a)).toHaveLength(before.a)
      await startedFiveSecondsOnAndTold(a, before.a)
      // The conversation with nothing running was neither told nor started.
      expect(noticesIn(b)).toEqual([])
      expect(handlesOf(b)).toHaveLength(before.b)
    },
  )

  it.each([false, true])(
    'a conversation whose background work a crash stopped is told so too, as after a quit (deferred %s)',
    async (deferred) => {
      clock = local(9, 28, 11, 0)
      const a = await opens('agent-a')
      const b = await opens('agent-b')
      runsInTheBackground(a, 'Run the full live test')
      const before = { a: handlesOf(a).length, b: handlesOf(b).length }

      // The app is killed: no quit runs, and the next launch opens its own store on the same file.
      store = createSessionStore(db, tick)
      restartsAt(local(9, 28, 12, 0), true, deferred)
      await settle()
      if (deferred)
        await waitFor(() => noticesIn(a).length > 0, 'the startup the first list begins')

      const held = noticesIn(a)
      expect(held).toHaveLength(1)
      expect(held[0]?.text).toContain('stopped your background work: “Run the full live test”')
      expect(noticesIn(b)).toEqual([])
      expect(handlesOf(b)).toHaveLength(before.b)
      expect(handlesOf(a)).toHaveLength(before.a)

      // As after a quit: started five seconds on, and what was held goes in as its turn.
      await startedFiveSecondsOnAndTold(a, before.a)
      expect(handlesOf(b)).toHaveLength(before.b)
    },
  )

  it.each([false, true])(
    '⛔ a crash older than a day wakes nobody, at that launch or after the next quit (deferred %s)',
    async (deferred) => {
      clock = local(9, 28, 11, 0)
      const a = await opens('agent-a')
      const handle = handlesOf(a).at(-1)!
      handle.holdNextTurn()
      await host.send(a, 'a long job', window)
      await waitFor(() => handle.status() === 'working', 'the turn to be running')
      // A second message waits behind the held turn: the launch's repair settles it with a new row.
      await host.send(a, 'and then this', window)
      runsInTheBackground(a, 'Run the full live test')

      // Killed; opened again two days on, which repairs the cut turn; then quit and opened again.
      store = createSessionStore(db, tick)
      restartsAt(local(9, 30, 12, 0), true, deferred)
      await settle()
      await settle()
      expect(noticesIn(a)).toEqual([])
      await host.closeAll()
      restartsAt(local(9, 30, 12, 5), true, deferred)
      await settle()
      await settle()
      expect(noticesIn(a)).toEqual([])
      expect(spacings()).toHaveLength(0)
    },
  )

  it.each([false, true])(
    '⚑ …and the control: a host nobody listens to starts nothing and holds no notice (deferred %s)',
    async (deferred) => {
      const [a] = await aFirstLife('agent-a')
      if (a === undefined) throw new Error('a conversation was opened')
      runsInTheBackground(a, 'Run the full live test')
      restartsAt(local(9, 28, 12, 0), false, deferred)
      await settle()
      expect(noticesIn(a)).toEqual([])
      expect(spacings()).toHaveLength(0)
    },
  )

  it.each([false, true])(
    '⛔ a quit older than a day wakes nobody (deferred %s)',
    async (deferred) => {
      const [a] = await aFirstLife('agent-a')
      if (a === undefined) throw new Error('a conversation was opened')
      runsInTheBackground(a, 'Run the full live test')
      restartsAt(local(9, 30, 12, 0), true, deferred)
      await settle()
      expect(noticesIn(a)).toEqual([])
      expect(spacings()).toHaveLength(0)
    },
  )

  it.each([false, true])(
    '⛔ a conversation this app never launched is not one a crash stopped, whatever its rows list (deferred %s)',
    async (deferred) => {
      clock = local(9, 28, 11, 0)
      // Recorded here but never run by this app, as an import is: its rows list work running.
      store.create({
        id: 'recorded-c',
        provider: 'claude',
        cwd: root,
        approvalMode: 'ask',
        profileId: 'agent-c',
      })
      runsInTheBackground('recorded-c', 'Run the full live test')
      store = createSessionStore(db, tick)
      restartsAt(local(9, 28, 12, 0), true, deferred)
      await settle()
      expect(noticesIn('recorded-c')).toEqual([])
      expect(spacings()).toHaveLength(0)
    },
  )

  it('🔴 the starts are one at a time: the second waits for the first to end, and then for its own five seconds', async () => {
    const [a, b] = await aFirstLife('agent-a', 'agent-b')
    if (a === undefined || b === undefined) throw new Error('two conversations were opened')
    runsInTheBackground(a, 'first job')
    runsInTheBackground(b, 'second job')
    const before = { a: handlesOf(a).length, b: handlesOf(b).length }

    restartsAt(local(9, 28, 12, 0))
    // Both are told, but only one spacing is armed: the line is serial.
    expect(noticesIn(a)).toHaveLength(1)
    expect(noticesIn(b)).toHaveLength(1)
    await waitFor(() => spacings().length === 1, 'the first spacing to be armed')
    await settle()
    expect(spacings(), 'a second spacing was armed before the first start ended').toHaveLength(1)
    spacings()[0]?.()
    await waitFor(() => handlesOf(a).length === before.a + 1, 'the first to be started')
    // …and only after it ended is the second one's spacing armed.
    await waitFor(() => spacings().length === 2, 'the second spacing to be armed')
    expect(handlesOf(b)).toHaveLength(before.b)
    spacings()[1]?.()
    await waitFor(() => handlesOf(b).length === before.b + 1, 'the second to be started')
  })

  it('⛔ a start that fails ends the words it waited with — they are not sent later by chance — and says so in the log', async () => {
    const [a] = await aFirstLife('agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    runsInTheBackground(a, 'Run the full live test')
    restartsAt(local(9, 28, 12, 0))
    expect(noticesIn(a)).toHaveLength(1)

    control.failResume = true
    await waitFor(() => spacings().length === 1, 'the spacing to be armed')
    spacings()[0]?.()
    await waitFor(
      () => ledger(a).some((event) => event.type === 'message_unqueued'),
      'the held words to be ended',
    )
    expect(
      ledger(a).filter(
        (event) =>
          event.type === 'user_turn' && event.text.includes('stopped your background work'),
      ),
    ).toEqual([])
    expect(
      warnSpy.mock.calls.some(
        ([line]) =>
          String(line).includes('could not start') && String(line).includes('background work'),
      ),
    ).toBe(true)
  })

  it('⛔ a conversation archived while its start waits its turn stays stopped, and keeps the notice held for it', async () => {
    const [a] = await aFirstLife('agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    runsInTheBackground(a, 'Run the full live test')
    const before = handlesOf(a).length
    restartsAt(local(9, 28, 12, 0))
    await waitFor(() => spacings().length === 1, 'the spacing to be armed')

    expect(await host.archiveConversation(a)).toMatchObject({ done: true })
    spacings()[0]?.()
    await settle()

    expect(handlesOf(a)).toHaveLength(before)
    expect(host.resumableSessions().map(({ sessionId }) => sessionId)).not.toContain(a)
    // The notice waits for whatever brings it back: it was neither sent nor ended.
    expect(noticesIn(a)).toHaveLength(1)
    expect(ledger(a).filter((event) => event.type === 'message_unqueued')).toEqual([])
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('⛔ a conversation archived while its start is under way stays stopped, and keeps the notice held for it', async () => {
    const [a] = await aFirstLife('agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    runsInTheBackground(a, 'Run the full live test')
    const before = handlesOf(a).length
    const gate = new FakeLaunchGate()
    control.gate = gate
    restartsAt(local(9, 28, 12, 0))
    await waitFor(() => spacings().length === 1, 'the spacing to be armed')
    spacings()[0]?.()
    await waitFor(() => gate.held === 1, 'its start to be under way')

    expect(await host.archiveConversation(a)).toMatchObject({ done: true })
    await settle()

    expect(gate.held).toBe(0)
    expect(handlesOf(a)).toHaveLength(before)
    expect(host.resumableSessions().map(({ sessionId }) => sessionId)).not.toContain(a)
    // The start was refused for the archive: the notice waits for whatever brings it back, and
    // the refusal is no failure of the wake's.
    expect(noticesIn(a)).toHaveLength(1)
    expect(ledger(a).filter((event) => event.type === 'message_unqueued')).toEqual([])
    expect(
      warnSpy.mock.calls.filter(([line]) => String(line).includes('after the restart stopped')),
    ).toEqual([])
  })

  it('⛔ a conversation deleted while its start waits its turn is not started, and nothing is said of it', async () => {
    const [a, b] = await aFirstLife('agent-a', 'agent-b')
    if (a === undefined || b === undefined) throw new Error('two conversations were opened')
    runsInTheBackground(a, 'Run the full live test')
    runsInTheBackground(b, 'Build the report')
    const issued = handles.length
    restartsAt(local(9, 28, 12, 0))
    await waitFor(() => spacings().length === 1, 'the first spacing to be armed')

    expect(await host.deleteConversation(a, ['records'], window)).toMatchObject({
      done: true,
      removed: ['records'],
    })
    spacings()[0]?.()
    // The line moves on: the one behind it is started in its own turn.
    await waitFor(() => spacings().length === 2, 'the second spacing to be armed')
    expect(handles).toHaveLength(issued)
    spacings()[1]?.()
    await waitFor(() => handlesOf(b).length === 2, 'the conversation behind it to be started')

    expect(handles).toHaveLength(issued + 1)
    expect(store.recordedOne(a)).toBeNull()
    expect(warnSpy).not.toHaveBeenCalled()
  })
})
