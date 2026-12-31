import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  RecordingSink,
  waitFor,
} from './lib/host-fixture'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { type AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { pauseKeptIn } from '../src/main/update-settings'
import { RuntimeHost, THE_APP_ITSELF } from './helpers/test-host'
import { agentCallerId } from '../src/main/runtime/agent-tools'

/**
 * The person's Pause, Stop now and Emergency stop. While paused, a running turn finishes, no new
 * turn starts, and what would start one waits in order until Resume. Stop now interrupts every
 * running turn; Emergency stop ends every conversation's provider. The pause is kept across a
 * restart.
 */
describe('the person’s pause holds every turn', () => {
  const TEN_DAYS = 10 * 24 * 60 * 60_000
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
  /** How many of the next starts of a stopped conversation fail. */
  let startsFail: number
  /** Holds every start of a stopped conversation while it is set. */
  let startsWait: Promise<void> | null
  /** Offers the app a notice of its own, as the provider of the newest start does. */
  let offers: ProviderRuntimeContext['keepsNotice']
  /** Every text a provider was given. */
  let given: string[]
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
          const send = handle.send.bind(handle)
          handle.send = (...args) => {
            given.push(args[0])
            return send(...args)
          }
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
        runtime.start = async (options) => {
          offers = options.keepsNotice
          return kept(await start(options))
        }
        runtime.resume = async (ref, options) => {
          offers = options.keepsNotice
          if (startsFail > 0) {
            startsFail -= 1
            throw new Error('the program did not start')
          }
          await startsWait
          return kept(await resume(ref, options))
        }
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

  /** Whether the window is told that the pause holds each message, as last said. */
  const saidPaused = (sessionId: string): (true | undefined)[] | undefined =>
    window.livenessMessages
      .filter((message) => message.sessionId === sessionId)
      .at(-1)
      ?.liveness.queued?.map((held) => held.paused)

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
    startsFail = 0
    startsWait = null
    given = []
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
    expect([saidPaused(busy), saidPaused(idle)]).toEqual([[true, true], [true]])

    expect(await host.pause('resume', window)).toBe(false)
    await waitFor(() => turnsOf(busy).length === 2, 'what waited sent')
    await waitFor(() => turnsOf(idle).length === 1, 'the held send sent')
    const sent = turnsOf(busy)[1]!
    expect(sent.indexOf('a note from the app')).toBeLessThan(
      sent.indexOf('the person’s queued words'),
    )
    expect(turnsOf(idle)[0]).toContain('words sent to a free conversation')
  })

  it('a message already behind a running turn says it is paused, and no longer once that is lifted', async () => {
    const host = buildHost()
    const busy = await aRunningTurn(host)
    await host.queueMessage(busy, 'words behind the turn', window)
    await waitFor(() => saidPaused(busy)?.length === 1, 'the message is shown as waiting')
    expect(saidPaused(busy)).toEqual([undefined])
    await host.pause('pause', window)
    await waitFor(() => saidPaused(busy)?.[0] === true, 'the message says it is paused')
    await host.pause('resume', window)
    await waitFor(() => saidPaused(busy)?.length === 1 && !saidPaused(busy)![0], 'says so no more')
    expect(waiting(busy)).toEqual(['words behind the turn'])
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

  it('what waited at a quit goes at Resume, not while the pause is still on', async () => {
    const before = buildHost()
    const id = await aFinishedTurn(before)
    await before.pause('pause', window)
    await before.send(id, 'words that waited', window)
    await before.closeAll()

    const after = buildHost()
    await settle()
    expect(turnsOf(id)).toEqual(['a first turn'])
    expect(waiting(id)).toEqual(['words that waited'])
    await after.pause('resume', window)
    await waitFor(() => turnsOf(id).length === 2, 'what waited sent at Resume')
  })

  it.each([1, 2])(
    'what waited under a pause goes at Resume after %i long breaks',
    async (quits) => {
      let opened = buildHost()
      const id = await aFinishedTurn(opened)
      await opened.pause('pause', window)
      await opened.send(id, 'words that waited', window)
      for (let quit = 0; quit < quits; quit += 1) {
        await opened.closeAll()
        clock += TEN_DAYS
        opened = buildHost()
        await settle()
        expect(turnsOf(id)).toEqual(['a first turn'])
      }
      await opened.pause('resume', window)
      await waitFor(() => turnsOf(id).length === 2, 'what waited sent at Resume')
      expect(waiting(id)).toEqual([])
    },
  )

  it('what an earlier quit left, with no pause on, stays at the Resume of a later pause', async () => {
    const before = buildHost()
    const id = await aRunningTurn(before)
    await before.queueMessage(id, 'words that waited', window)
    await before.closeAll()
    clock += TEN_DAYS
    const unpaused = buildHost()
    await settle()
    expect(waiting(id)).toEqual(['words that waited'])
    await unpaused.pause('pause', window)
    await unpaused.closeAll()
    const after = buildHost()
    await settle()
    await after.pause('resume', window)
    await settle()
    expect(waiting(id)).toEqual(['words that waited'])
  })

  describe('a message whose program has stopped, then a quit', () => {
    /** Two messages wait under the pause; `stops` ends their program before the app is closed. */
    const closedWithTwoWaiting = async (stops: (host: RuntimeHost, id: string) => unknown) => {
      const before = buildHost()
      const id = await aFinishedTurn(before)
      await before.pause('pause', window)
      await before.send(id, 'the first that waited', window)
      await before.send(id, 'the second that waited', window)
      await stops(before, id)
      await settle()
      expect(waiting(id)).toEqual(['the first that waited', 'the second that waited'])
      await before.closeAll()
      return id
    }
    const itsProgramEnds = () => [...handles].at(-1)!.simulateError('the program ended', true)
    const wentOnceInOrder = async (id: string) => {
      await waitFor(() => waiting(id).length === 0, 'what waited went')
      const sent = turnsOf(id).slice(1).join()
      expect(sent.match(/the (first|second) that waited/g)).toEqual([
        'the first that waited',
        'the second that waited',
      ])
    }

    it('goes at Resume, once and in order', async () => {
      const id = await closedWithTwoWaiting(itsProgramEnds)
      const after = buildHost()
      await settle()
      expect(turnsOf(id)).toEqual(['a first turn'])
      await after.pause('resume', window)
      await wentOnceInOrder(id)
      await after.closeAll()
      buildHost()
      await settle()
      await wentOnceInOrder(id)
    })

    it('goes at Resume when its start after the quit failed, and says so until then', async () => {
      const id = await closedWithTwoWaiting(itsProgramEnds)
      startsFail = 1
      const after = buildHost()
      await after.pause('resume', window)
      const itSaysSo = () =>
        store
          .events(id)
          .filter(
            ({ event }) =>
              event.type === 'error' &&
              event.presentation?.message === 'Couldn’t start. Write to try again.',
          ).length
      await waitFor(() => itSaysSo() > 0, 'its failed start said')
      expect(itSaysSo()).toBe(1)
      expect(waiting(id)).toHaveLength(2)
      await after.pause('pause', window)
      await after.pause('resume', window)
      await wentOnceInOrder(id)
    })

    it('stays where a person closed it', async () => {
      const id = await closedWithTwoWaiting((host, one) => {
        host.noteUserCommand(one, 'closed', window)
        return host.close(one, window)
      })
      const after = buildHost()
      await after.pause('resume', window)
      await settle()
      expect(waiting(id)).toHaveLength(2)
    })

    /** Resume has begun to start it; `letItStart` lets that start, and every later one, go on. */
    const starting = async () => {
      const host = buildHost()
      const id = await aFinishedTurn(host)
      await host.pause('pause', window)
      await host.send(id, 'the first that waited', window)
      await host.send(id, 'the second that waited', window)
      itsProgramEnds()
      await settle()
      let letItStart!: () => void
      startsWait = new Promise((resolve) => {
        letItStart = () => {
          startsWait = null
          resolve()
        }
      })
      await host.pause('resume', window)
      await settle()
      const quits = async () => {
        const closing = host.closeAll()
        letItStart()
        await closing
      }
      return { host, id, letItStart, quits }
    }

    it('goes after a quit that came while it was starting, once and in order', async () => {
      const { id, quits } = await starting()
      await quits()
      expect(waiting(id)).toHaveLength(2)
      const after = buildHost()
      await wentOnceInOrder(id)
      await after.closeAll()
      buildHost()
      await settle()
      await wentOnceInOrder(id)
    })

    /** Pressed in this one conversation: its messages stay after a quit. */
    const presses = {
      Stop: (host: RuntimeHost, id: string) => {
        host.noteUserCommand(id, 'interrupted', window)
        return host.interrupt(id, window)
      },
      Close: (host: RuntimeHost, id: string) => {
        host.noteUserCommand(id, 'closed', window)
        return host.close(id, window)
      },
    }
    /** Pressed for every agent: what waits goes after Resume. */
    const pressesForAll = {
      'Stop now': (host: RuntimeHost) => host.pause('stopTurns', window),
      'Emergency stop': (host: RuntimeHost) => host.pause('endProcesses', window),
    }

    for (const [name, press] of Object.entries(presses))
      for (const end of ['a quit', 'a quit once that start is over', 'a hard end'])
        it(`stays after ${name} while it was starting, then ${end}`, async () => {
          const { host, id, letItStart, quits } = await starting()
          const pressed = press(host, id)
          if (end === 'a quit once that start is over') {
            letItStart()
            await pressed
            await settle()
          }
          if (end !== 'a hard end') await quits()
          const after = buildHost()
          startsWait = null
          await settle()
          await after.pause('pause', window)
          await after.pause('resume', window)
          await settle()
          expect(turnsOf(id)).toEqual(['a first turn'])
          expect(waiting(id)).toHaveLength(2)
          letItStart()
          await pressed
        })

    it('goes after a Stop while it was starting once a person writes there again', async () => {
      const { host, id, letItStart } = await starting()
      const pressed = presses.Stop(host, id)
      letItStart()
      await pressed
      await host.pause('pause', window)
      await host.startAndSend(id, 'written after the Stop', window)
      await settle()
      itsProgramEnds()
      await settle()
      await host.closeAll()
      const after = buildHost()
      await after.pause('resume', window)
      await wentOnceInOrder(id)
      expect(turnsOf(id).join()).toContain('written after the Stop')
    })

    for (const [name, press] of Object.entries(presses))
      it(`stays after ${name} while it was starting after the quit, also at Resume`, async () => {
        const id = await closedWithTwoWaiting(itsProgramEnds)
        let letItStart!: () => void
        startsWait = new Promise((resolve) => (letItStart = resolve))
        const after = buildHost()
        await after.pause('resume', window)
        await settle()
        const pressed = press(after, id)
        letItStart()
        await pressed
        await settle()
        await after.pause('pause', window)
        await after.pause('resume', window)
        await settle()
        expect(turnsOf(id)).toEqual(['a first turn'])
        expect(waiting(id)).toHaveLength(2)
      })

    for (const [name, press] of Object.entries(pressesForAll)) {
      it(`goes at Resume after ${name} while it was starting, with no quit`, async () => {
        const { host, id, letItStart } = await starting()
        const pressed = press(host)
        letItStart()
        await pressed
        expect(turnsOf(id)).toEqual(['a first turn'])
        await host.pause('resume', window)
        await wentOnceInOrder(id)
      })

      it(`goes at Resume after ${name} while it was starting, then a quit`, async () => {
        const { host, id, quits } = await starting()
        const pressed = press(host)
        await quits()
        await pressed
        const after = buildHost()
        await settle()
        expect(turnsOf(id)).toEqual(['a first turn'])
        await after.pause('resume', window)
        await wentOnceInOrder(id)
      })

      it(`goes at Resume after ${name} with its program already ended, then a quit`, async () => {
        const id = await closedWithTwoWaiting(async (host) => {
          itsProgramEnds()
          await settle()
          await press(host)
        })
        const after = buildHost()
        await after.pause('resume', window)
        await wentOnceInOrder(id)
      })

      it(`stays after a Close of its own, then ${name} and a quit`, async () => {
        const id = await closedWithTwoWaiting(async (host, one) => {
          await presses.Close(host, one)
          await press(host)
        })
        const after = buildHost()
        await after.pause('resume', window)
        await settle()
        expect(waiting(id)).toHaveLength(2)
      })
    }
  })

  describe.each([
    ['Stop now', 'stopTurns'],
    ['Emergency stop', 'endProcesses'],
  ] as const)('what waits at %s', (_name, act) => {
    const FIRST = 'the first that waited'
    const SECOND = 'the second that waited'
    /** A running turn with words waiting from before the press, and more written after it. */
    const pressed = async () => {
      const host = buildHost()
      const id = await aRunningTurn(host)
      await host.queueMessage(id, FIRST, window)
      await host.pause(act, window)
      await host.startAndSend(id, SECOND, window)
      await settle()
      expect(waiting(id)).toEqual([FIRST, SECOND])
      return { host, id }
    }
    const theyWentOnce = async (id: string) => {
      await waitFor(() => waiting(id).length === 0, 'what waited went')
      await settle()
      const [first, ...after] = turnsOf(id)
      expect(first).toBe('the running turn')
      expect(after.join().match(/the (first|second) that waited|the running turn/g)).toEqual([
        FIRST,
        SECOND,
      ])
    }

    it.each([0, 1, 2])('goes at Resume, once and in order, after %i quits', async (quits) => {
      const { host, id } = await pressed()
      let opened = host
      for (let quit = 0; quit < quits; quit += 1) {
        await opened.closeAll()
        clock += TEN_DAYS
        const programs = handles.size
        opened = buildHost()
        await settle()
        expect(turnsOf(id)).toEqual(['the running turn'])
        expect(waiting(id)).toEqual([FIRST, SECOND])
        expect(handles.size).toBe(programs)
      }
      await opened.pause('resume', window)
      await theyWentOnce(id)
      await opened.closeAll()
      buildHost()
      await settle()
      await theyWentOnce(id)
    })

    it('goes at Resume when the stop was pressed again after a quit', async () => {
      const { host, id } = await pressed()
      await host.closeAll()
      const between = buildHost()
      await settle()
      await between.pause(act, window)
      await between.closeAll()
      const after = buildHost()
      await settle()
      expect(turnsOf(id)).toEqual(['the running turn'])
      await after.pause('resume', window)
      await theyWentOnce(id)
    })

    it('goes once when the app is closed as they go out after Resume', async () => {
      const { host, id } = await pressed()
      await host.closeAll()
      let letItStart!: () => void
      startsWait = new Promise((resolve) => (letItStart = resolve))
      const after = buildHost()
      await settle()
      await after.pause('resume', window)
      await settle()
      const closing = after.closeAll()
      startsWait = null
      letItStart()
      await closing
      buildHost()
      await theyWentOnce(id)
    })

    it('one taken back after the quit stays away', async () => {
      const { host, id } = await pressed()
      await host.closeAll()
      const after = buildHost()
      await settle()
      await after.cancelQueuedMessage(id, store.messagesWaitingIn(id)[0]!.messageId, window)
      await after.pause('resume', window)
      await waitFor(() => waiting(id).length === 0, 'the other one went')
      expect(turnsOf(id).join()).toContain(SECOND)
      expect(turnsOf(id).join()).not.toContain(FIRST)
    })

    it('stays after a quit where the person also stopped this one', async () => {
      const host = buildHost()
      const id = await aRunningTurn(host)
      await host.queueMessage(id, FIRST, window)
      await host.pause('pause', window)
      host.noteUserCommand(id, 'interrupted', window)
      await host.interrupt(id, window)
      await host.pause(act, window)
      await host.closeAll()
      const after = buildHost()
      await after.pause('resume', window)
      await settle()
      expect(waiting(id)).toEqual([FIRST])
    })
  })

  describe('Stop and send while paused, then a quit', () => {
    const FIRST = 'the first that waited'
    const SENT = 'the words of Stop and send'
    it.each([
      ['alone', undefined],
      ['and then Stop now', 'stopTurns'],
      ['and then Emergency stop', 'endProcesses'],
    ] as const)('its words go at Resume with what waited before: %s', async (_name, act) => {
      const host = buildHost()
      const id = await aRunningTurn(host)
      await host.queueMessage(id, FIRST, window)
      await host.pause('pause', window)
      await host.sendInterrupting(id, SENT, window)
      if (act !== undefined) await host.pause(act, window)
      await settle()
      expect(waiting(id)).toEqual([FIRST, SENT])
      await host.closeAll()
      const after = buildHost()
      await settle()
      expect(turnsOf(id)).toEqual(['the running turn'])
      await after.pause('resume', window)
      await waitFor(() => waiting(id).length === 0, 'what waited went')
      await settle()
      expect(
        [FIRST, SENT].map((words) => given.filter((one) => one.includes(words)).length),
      ).toEqual([1, 1])
    })

    it('stays where a plain Stop came after it', async () => {
      const host = buildHost()
      const id = await aRunningTurn(host)
      await host.sendInterrupting(id, 'the next turn', window)
      await waitFor(() => turnsOf(id).length === 2, 'the next turn runs')
      await host.queueMessage(id, FIRST, window)
      await host.pause('pause', window)
      host.noteUserCommand(id, 'interrupted', window)
      await host.interrupt(id, window)
      await host.closeAll()
      const after = buildHost()
      await after.pause('resume', window)
      await settle()
      expect(waiting(id)).toEqual([FIRST])
    })
  })

  describe.each([
    [
      'Stop',
      async (host: RuntimeHost, id: string) => {
        host.noteUserCommand(id, 'interrupted', window)
        await host.interrupt(id, window)
      },
    ],
    [
      'Close',
      async (host: RuntimeHost, id: string) => {
        host.noteUserCommand(id, 'closed', window)
        await host.close(id, window)
      },
    ],
  ] as const)('what a person writes after a %s of this one, all while paused', (_name, press) => {
    const BEFORE = 'the first that waited'
    const AFTER = 'written after the press'
    it.each([
      [0, 'alone'],
      [1, 'alone'],
      [2, 'alone'],
      [0, 'with what waited before'],
      [1, 'with what waited before'],
    ] as const)('goes once at Resume after %i quits, %s', async (quits, which) => {
      const one = which !== 'alone'
      const host = buildHost()
      const id = await aRunningTurn(host)
      if (one) await host.queueMessage(id, BEFORE, window)
      await host.pause('pause', window)
      await press(host, id)
      await settle()
      clock += 1000
      await host.startAndSend(id, AFTER, window)
      await settle()
      expect(waiting(id)).toEqual(one ? [BEFORE, AFTER] : [AFTER])
      let opened = host
      for (let quit = 0; quit < quits; quit += 1) {
        await opened.closeAll()
        opened = buildHost()
        await settle()
      }
      await opened.pause('resume', window)
      await waitFor(() => waiting(id).length === 0, 'what waited went')
      await settle()
      expect({
        after: given.filter((text) => text.includes(AFTER)).length,
        before: given.filter((text) => text.includes(BEFORE)).length,
        waiting: waiting(id),
      }).toEqual({ after: 1, before: one ? 1 : 0, waiting: [] })
    })
  })

  describe('a provider’s own notice that background work ended', () => {
    const kept = (notice: string) => `A background task has ended.\n\n${notice}`

    it('waits for Resume, two of them in order, and goes before what the person writes after', async () => {
      const host = buildHost()
      const id = await aFinishedTurn(host)
      expect(await offers!('ended while nothing was paused')).toBe(false)

      await host.pause('pause', window)
      expect(await offers!('the beds are watered')).toBe(true)
      expect(await offers!('the pots are watered')).toBe(true)
      await host.send(id, 'and the lawn?', window)
      await settle()
      expect(turnsOf(id)).toEqual(['a first turn'])
      expect(waiting(id)).toEqual([
        kept('the beds are watered'),
        kept('the pots are watered'),
        'and the lawn?',
      ])

      await host.pause('resume', window)
      await waitFor(() => waiting(id).length === 0, 'what waited sent')
      const sent = turnsOf(id).slice(1).join('\n')
      const places = ['the beds are', 'the pots are', 'the lawn'].map((words) =>
        sent.indexOf(words),
      )
      expect(places).not.toContain(-1)
      expect(places).toEqual([...places].sort((a, b) => a - b))
      expect(sent.split('the beds are watered')).toHaveLength(2)
    })

    it('is taken back by the person’s Cancel', async () => {
      const host = buildHost()
      const id = await aFinishedTurn(host)
      await host.pause('pause', window)
      await offers!('the beds are watered')

      await host.cancelQueuedMessage(id, store.messagesWaitingIn(id)[0]!.messageId, window)
      await host.pause('resume', window)
      await settle()

      expect(turnsOf(id)).toEqual(['a first turn'])
      expect(waiting(id)).toEqual([])
    })

    it('is not kept for a conversation being closed, so Resume starts nothing for it', async () => {
      const host = buildHost()
      const id = await aFinishedTurn(host)
      const asked: Promise<boolean>[] = []
      for (const handle of handles) {
        const close = handle.close.bind(handle)
        handle.close = (...args) => {
          asked.push(offers!('stopped with its program'))
          return close(...args)
        }
      }

      await host.pause('endProcesses', window)
      expect(await Promise.all(asked)).toEqual([false])
      const started = handles.size
      await host.pause('resume', window)
      await settle()

      expect(handles.size).toBe(started)
      expect(waiting(id)).toEqual([])
    })

    /** Kept after Stop now, and still there after Resume. */
    const keptAfterAStop = async (host: RuntimeHost): Promise<string> => {
      const id = await aRunningTurn(host)
      await host.pause('stopTurns', window)
      await waitFor(() => turnEndings(id).includes('interrupted'), 'the turn interrupted')
      expect(await offers!('the beds are watered')).toBe(true)
      await host.pause('resume', window)
      await settle()
      expect(turnsOf(id)).toEqual(['the running turn'])
      expect(waiting(id)).toEqual([kept('the beds are watered')])
      return id
    }

    it('starts nothing after a stop, and goes with the next words, whoever wrote them', async () => {
      const host = buildHost()
      const id = await keptAfterAStop(host)
      await host.queueMessage(id, 'and the lawn?', THE_APP_ITSELF)
      await waitFor(() => waiting(id).length === 0, 'both sent')
      const sent = turnsOf(id).slice(1).join('\n')
      expect(sent.indexOf('the beds are watered')).toBeGreaterThan(-1)
      expect(sent.indexOf('the beds are watered')).toBeLessThan(sent.indexOf('and the lawn?'))
    })

    it('goes at Resume when the agent was stopped earlier and has worked for another since', async () => {
      const host = buildHost()
      const another = { ownerId: agentCallerId(await aFinishedTurn(host)) }
      const id = await aRunningTurn(host)
      await host.interrupt(id, window)
      await waitFor(() => turnEndings(id).includes('interrupted'), 'the turn interrupted')
      const before = openCard(id)
      await host.queueMessage(id, 'words from another agent', another)
      await waitFor(() => openCard(id) !== null && openCard(id) !== before, 'it works again')
      await host.respondPermission(id, openCard(id)!, { outcome: 'allow' }, window)
      await waitFor(() => turnEndings(id).includes('completed'), 'that turn finished')

      await host.pause('pause', window)
      await offers!('the beds are watered')
      await host.pause('resume', window)
      await waitFor(() => turnsOf(id).length === 3, 'the notice sent')
      expect(turnsOf(id)[2]).toContain('the beds are watered')
    })

    it('left waiting, it holds up neither a compaction nor the end of an idle program', async () => {
      const host = buildHost()
      const id = await keptAfterAStop(host)
      const { heldQueue, workCardReads } = host as unknown as {
        heldQueue: { idleEnoughToStop(id: string): boolean }
        workCardReads: { nothingIsOnItsWayTo(id: string): boolean }
      }
      expect(heldQueue.idleEnoughToStop(id)).toBe(true)
      expect(workCardReads.nothingIsOnItsWayTo(id)).toBe(true)
      await host.compactForAPerson(id)
      await waitFor(() => compactions === 1, 'compacted')
      expect(waiting(id)).toEqual([kept('the beds are watered')])
    })

    it('is still there after a restart, and goes before the next message', async () => {
      const before = buildHost()
      const id = await aFinishedTurn(before)
      await before.pause('pause', window)
      await offers!('the beds are watered')
      await before.closeAll()

      const after = buildHost()
      expect(waiting(id)).toEqual([kept('the beds are watered')])
      await after.pause('resume', window)
      await after.startAndSend(id, 'and the lawn?', window)
      await waitFor(() => turnsOf(id).join('\n').includes('the lawn'), 'both sent')

      const sent = turnsOf(id).join('\n')
      expect(sent.indexOf('the beds are watered')).toBeGreaterThan(-1)
      expect(sent.indexOf('the beds are watered')).toBeLessThan(sent.indexOf('and the lawn?'))
    })
  })
})
