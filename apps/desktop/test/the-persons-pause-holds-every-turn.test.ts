import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  RecordingSink,
  waitFor,
} from './lib/host-fixture'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { type AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { pauseKeptIn } from '../src/main/update-settings'
import { RuntimeHost, THE_APP_ITSELF } from './helpers/test-host'

/**
 * The person's Pause, Stop now and Emergency stop. While paused, a running turn finishes, no new
 * turn starts, and what would start one waits in order until Resume. Stop now interrupts every
 * running turn; Emergency stop ends every conversation's provider. The pause is kept across a
 * restart.
 */
describe('the person’s pause holds every turn', () => {
  let db: AppDatabase
  let store: SessionStore
  let userData: string
  let root: string
  let clock: number
  let window: RecordingSink
  let sessions: FakeProviderSessions
  let handles: Set<FakeSessionHandle>
  let hosts: RuntimeHost[]
  let compactions: number
  let signInGate: { arrived: () => void; open: Promise<void> } | null

  const buildHost = (): RuntimeHost => {
    store = createSessionStore(db, () => clock++)
    const host = new RuntimeHost({
      store,
      ...numberedFixtureHostPaths(
        () => userData,
        () => clock++,
      ),
      pause: pauseKeptIn(userData),
      createRuntime: (provider) => {
        const runtime = new FakeRuntime(provider, { sessions })
        const start = runtime.start.bind(runtime)
        const resume = runtime.resume.bind(runtime)
        const kept = (handle: FakeSessionHandle) => {
          handles.add(handle)
          const compact = handle.compact
          handle.compact = (...args) => {
            compactions++
            return compact(...args)
          }
          Object.assign(handle, {
            checkSignIn: async () => {
              const gate = signInGate
              signInGate = null
              gate?.arrived()
              await gate?.open
              return false
            },
          })
          return handle
        }
        runtime.start = async (...args) => kept(await start(...args))
        runtime.resume = async (...args) => kept(await resume(...args))
        return runtime
      },
    })
    hosts.push(host)
    return host
  }

  const turnsOf = (sessionId: string): string[] =>
    store.events(sessionId).flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))
  const waiting = (sessionId: string): string[] =>
    store.messagesWaitingIn(sessionId).map(({ text }) => text)
  const openCard = (sessionId: string): string | null => {
    const answered = new Set(
      store
        .events(sessionId)
        .flatMap(({ event }) => (event.type === 'user_decision' ? [event.requestId] : [])),
    )
    const open = store
      .events(sessionId)
      .flatMap(({ event }) =>
        event.type === 'permission_request' && !answered.has(event.id) ? [event.id] : [],
      )
    return open.at(-1) ?? null
  }
  const turnEndings = (sessionId: string): string[] =>
    store.events(sessionId).flatMap(({ event }) => (event.type === 'turn' ? [event.state] : []))

  /** A conversation whose first turn is running, parked on a permission card. */
  const aRunningTurn = async (host: RuntimeHost, words = 'the running turn'): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: root },
      window,
    )
    await host.send(sessionId, words, window)
    await waitFor(() => openCard(sessionId) !== null, 'the running turn parked')
    return sessionId
  }

  /** Holds the next sign-in check until `release`; `at` settles when it is reached. */
  const holdTheNextSignInCheck = () => {
    let release!: () => void
    let arrived!: () => void
    const open = new Promise<void>((resolve) => (release = resolve))
    const at = new Promise<void>((resolve) => (arrived = resolve))
    signInGate = { arrived, open }
    return { at, release }
  }

  /** A conversation whose first turn has finished. */
  const aFinishedTurn = async (host: RuntimeHost): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', approvalMode: 'auto', cwd: root },
      window,
    )
    await host.send(sessionId, 'a first turn', window)
    await waitFor(() => turnEndings(sessionId).includes('completed'), 'the first turn finished')
    return sessionId
  }

  /** A few turns of the event loop: long enough for anything let through to start. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

  beforeEach(() => {
    userData = fixtureFolder('brobot2-pause-')
    root = fixtureFolder('brobot2-pause-root-')
    db = fixtureDatabase(userData)
    clock = 5_000_000
    sessions = new FakeProviderSessions()
    handles = new Set()
    hosts = []
    compactions = 0
    signInGate = null
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    for (const host of hosts.slice(0, -1)) await host.closeAll()
    await closeHostFixture(hosts.at(-1)!, db, userData, root)
  })

  it('lets the running turn finish, starts no new turn, and sends what waited in order on Resume', async () => {
    const host = buildHost()
    const busy = await aRunningTurn(host)
    const { sessionId: idle } = await host.createSession(
      { provider: 'claude', approvalMode: 'auto', cwd: root },
      window,
    )

    expect(await host.pause('pause', window)).toBe(true)
    await host.queueMessage(busy, 'a note from the app', THE_APP_ITSELF)
    await host.queueMessage(busy, 'the person’s queued words', window)
    await host.send(idle, 'words sent to a free conversation', window)
    await host.respondPermission(busy, openCard(busy)!, { outcome: 'allow' }, window)
    await waitFor(() => turnEndings(busy).includes('completed'), 'the running turn finished')
    await settle()

    expect(turnsOf(busy)).toEqual(['the running turn'])
    expect(waiting(busy)).toEqual(['a note from the app', 'the person’s queued words'])
    expect(turnsOf(idle)).toEqual([])
    expect(waiting(idle)).toEqual(['words sent to a free conversation'])

    expect(await host.pause('resume', window)).toBe(false)
    await waitFor(() => turnsOf(busy).length === 2, 'what waited sent')
    await waitFor(() => turnsOf(idle).length === 1, 'the held send sent')
    const sent = turnsOf(busy)[1]!
    expect(sent.indexOf('a note from the app')).toBeLessThan(
      sent.indexOf('the person’s queued words'),
    )
    expect(turnsOf(idle)[0]).toContain('words sent to a free conversation')
  })

  it('Stop now interrupts every running turn and holds what comes after', async () => {
    const host = buildHost()
    const first = await aRunningTurn(host, 'the first running turn')
    const second = await aRunningTurn(host, 'the second running turn')

    expect(await host.pause('stopTurns', window)).toBe(true)
    await waitFor(
      () =>
        turnEndings(first).includes('interrupted') && turnEndings(second).includes('interrupted'),
      'both turns interrupted',
    )
    await host.queueMessage(first, 'words after the stop', THE_APP_ITSELF)
    await settle()
    expect(turnsOf(first)).toEqual(['the first running turn'])
    expect(waiting(first)).toEqual(['words after the stop'])
  })

  it('Emergency stop ends every provider, starts none again while paused, and Resume starts them for what waited', async () => {
    const host = buildHost()
    const running = await aRunningTurn(host)
    await host.createSession({ provider: 'claude', approvalMode: 'auto', cwd: root }, window)
    await host.queueMessage(running, 'words held at the stop', THE_APP_ITSELF)
    const live = () => [...handles].filter((handle) => handle.status() !== 'ended')
    expect(live()).toHaveLength(2)

    expect(await host.pause('endProcesses', window)).toBe(true)
    expect(live()).toEqual([])
    await settle()
    expect(live()).toEqual([])
    expect(turnsOf(running)).toEqual(['the running turn'])

    await host.pause('resume', window)
    await waitFor(
      () => turnsOf(running).some((text) => text.includes('words held at the stop')),
      'started again for what waited',
    )
    expect(live()).toHaveLength(1)
  })

  it('a flush already in its checks when Pause is pressed sends nothing until Resume', async () => {
    const host = buildHost()
    const busy = await aRunningTurn(host)
    await host.queueMessage(busy, 'words waiting for the turn', THE_APP_ITSELF)
    const check = holdTheNextSignInCheck()
    await host.respondPermission(busy, openCard(busy)!, { outcome: 'allow' }, window)
    await check.at
    await host.pause('pause', window)
    check.release()
    await settle()
    expect(turnsOf(busy)).toEqual(['the running turn'])
    expect(waiting(busy)).toEqual(['words waiting for the turn'])

    await host.pause('resume', window)
    await waitFor(() => turnsOf(busy).length === 2, 'sent at Resume')
  })

  it('a compaction asked while paused runs at Resume, not before', async () => {
    const host = buildHost()
    const idle = await aFinishedTurn(host)
    await host.pause('pause', window)
    await host.compactForAPerson(idle)
    await settle()
    expect(compactions).toBe(0)

    await host.pause('resume', window)
    await waitFor(() => compactions === 1, 'compacted at Resume')
  })

  it('a compaction asked of a stopped conversation while paused waits for Resume', async () => {
    const host = buildHost()
    const stopped = await aFinishedTurn(host)
    await host.close(stopped, window)
    await host.pause('pause', window)
    await host.compactForAPerson(stopped)
    await waitFor(
      () => store.events(stopped).some(({ event }) => event.type === 'reopened'),
      'reopened for the compaction',
    )
    await settle()
    expect(compactions).toBe(0)

    await host.pause('resume', window)
    await waitFor(() => compactions === 1, 'compacted at Resume')
  })

  it('a compaction already in its sign-in check when Pause is pressed waits for Resume', async () => {
    const host = buildHost()
    const busy = await aRunningTurn(host)
    await host.compactForAPerson(busy)
    const check = holdTheNextSignInCheck()
    await host.respondPermission(busy, openCard(busy)!, { outcome: 'allow' }, window)
    await check.at
    await host.pause('pause', window)
    check.release()
    await settle()
    expect(compactions).toBe(0)

    await host.pause('resume', window)
    await waitFor(() => compactions === 1, 'compacted at Resume')
  })

  it('is still on after a restart, and still holds new turns', async () => {
    const before = buildHost()
    await before.pause('pause', window)
    await before.closeAll()

    const after = buildHost()
    expect(await after.pause('read', window)).toBe(true)
    const { sessionId } = await after.createSession(
      { provider: 'claude', approvalMode: 'auto', cwd: root },
      window,
    )
    await after.send(sessionId, 'words after the restart', window)
    await settle()
    expect(turnsOf(sessionId)).toEqual([])
    expect(waiting(sessionId)).toEqual(['words after the restart'])

    await after.pause('resume', window)
    const third = buildHost()
    expect(await third.pause('read', window)).toBe(false)
  })
})
