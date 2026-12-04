import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  RecordingSink,
  waitFor,
} from './lib/host-fixture'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { fakeWithHandles } from './lib/queue-host'
import { FakeProviderSessions } from '@brobot2/runtime/testing'

/**
 * A person's Queue presses keep their pressed order on record: in the store's read of what waits,
 * after a restart, and through a stop and reopen while the first press still checks.
 */

describe('Queue presses keep their order on record', () => {
  let db: AppDatabase
  let store: SessionStore
  let userData: string
  let root: string
  let clock: number
  let window: RecordingSink
  let hosts: RuntimeHost[]
  let armed: boolean
  let parked: () => void
  let release: () => void
  let atTheCheck: Promise<void>
  let mayPass: Promise<void>
  let sessions: FakeProviderSessions

  const buildHost = (): RuntimeHost => {
    store = createSessionStore(db, () => clock++)
    const host = new RuntimeHost({
      store,
      ...numberedFixtureHostPaths(
        () => userData,
        () => clock++,
      ),
      createRuntime: fakeWithHandles((_handle, prop) => {
        if (prop !== 'checkSignIn') return undefined
        return async () => {
          if (armed) {
            armed = false
            parked()
            await mayPass
          }
          return false
        }
      }, sessions),
    })
    hosts.push(host)
    return host
  }

  const turnsOf = (sessionId: string): string[] =>
    store.events(sessionId).flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))

  const heldIn = (sessionId: string, text: string) => () =>
    store
      .events(sessionId)
      .some(({ event }) => event.type === 'message_queued' && event.text === text)

  /** A busy conversation whose first press parks in its sign-in check, and a second press held. */
  const twoPressesWithTheFirstStillChecking = async (host: RuntimeHost) => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: root },
      window,
    )
    await host.send(sessionId, 'the running turn', window)
    await waitFor(
      () => store.events(sessionId).some(({ event }) => event.type === 'permission_request'),
      'the parked turn',
    )
    await host.queueMessage(sessionId, 'a note from the app', THE_APP_ITSELF)
    armed = true
    const first = host.queueMessage(sessionId, 'first queue request', window)
    await atTheCheck
    const second = host.queueMessage(sessionId, 'second queue request', window)
    await waitFor(heldIn(sessionId, 'second queue request'), 'the second press held')
    return { sessionId, first, second }
  }

  beforeEach(() => {
    userData = fixtureFolder('brobot2-743-')
    root = fixtureFolder('brobot2-743-root-')
    db = fixtureDatabase(userData)
    clock = 5_000_000
    hosts = []
    sessions = new FakeProviderSessions()
    armed = false
    atTheCheck = new Promise<void>((resolve) => {
      parked = resolve
    })
    mayPass = new Promise<void>((resolve) => {
      release = resolve
    })
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    release()
    for (const host of hosts.slice(0, -1)) await host.closeAll()
    await closeHostFixture(hosts.at(-1)!, db, userData, root)
  })

  it('reads what waits in press order, keeps unstamped words in their place, and keeps it after a restart', async () => {
    const host = buildHost()
    const { sessionId, first, second } = await twoPressesWithTheFirstStillChecking(host)
    release()
    await Promise.all([first, second])

    const inPressOrder = ['a note from the app', 'first queue request', 'second queue request']
    expect(store.messagesWaitingIn(sessionId).map(({ text }) => text)).toEqual(inPressOrder)

    await host.closeAll()
    const after = buildHost()
    expect(store.messagesWaitingIn(sessionId).map(({ text }) => text)).toEqual(inPressOrder)
    expect(await after.startAndSend(sessionId, 'go on', window)).toHaveProperty('sent')
    await waitFor(
      () => turnsOf(sessionId).some((text) => text.includes('second queue request')),
      'what waited delivered after the restart',
    )
    const delivered = turnsOf(sessionId).join('\n')
    expect(delivered.indexOf('a note from the app')).toBeLessThan(
      delivered.indexOf('first queue request'),
    )
    expect(delivered.indexOf('first queue request')).toBeLessThan(
      delivered.indexOf('second queue request'),
    )
  })

  it('delivers the first press first when the conversation stops and starts again while it checks', async () => {
    const host = buildHost()
    const { sessionId, first, second } = await twoPressesWithTheFirstStillChecking(host)
    // The stop hands what was held on, and the conversation starts again for it at once.
    await host.close(sessionId, window)
    release()
    await Promise.allSettled([first, second])

    const inTheOrderTheyGo = (): string =>
      [...turnsOf(sessionId), ...store.messagesWaitingIn(sessionId).map(({ text }) => text)].join(
        '\n',
      )
    await waitFor(
      () => inTheOrderTheyGo().includes('first queue request'),
      'the first press delivered or held after the start',
    )
    const order = inTheOrderTheyGo()
    expect(order.indexOf('first queue request')).toBeLessThan(order.indexOf('second queue request'))
  })
})
