import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  RecordingSink,
  waitFor,
} from './lib/host-fixture'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF } from '../src/main/runtime/runtime-host'

/**
 * Card 556 · a person's Stop while a conversation starts stops the start.
 *
 * The host calls a conversation active while its start is in flight, before any provider exists.
 * A Stop pressed then stops that start, as the window's own Stop stops a start it made: nothing
 * reaches the provider, and words kept for the start wait for the next one.
 */

class SlowToStart extends FakeRuntime {
  static gate: Promise<void> | null = null
  static resumes = 0
  constructor(provider: Provider, sessions: FakeProviderSessions) {
    super(provider, { sessions })
  }
  override async start(options: Parameters<FakeRuntime['start']>[0]) {
    if (SlowToStart.gate !== null) await SlowToStart.gate
    return super.start(options)
  }
  override async resume(...args: Parameters<FakeRuntime['resume']>) {
    SlowToStart.resumes += 1
    if (SlowToStart.gate !== null) await SlowToStart.gate
    return super.resume(...args)
  }
}

describe('card 556 · a Stop while it starts', () => {
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let userData: string
  let root: string
  let clock: number
  let window: RecordingSink
  let letItStart: () => void

  const holdTheNextStart = (): void => {
    SlowToStart.gate = new Promise<void>((resolve) => {
      letItStart = () => {
        SlowToStart.gate = null
        resolve()
      }
    })
  }

  const turnsOf = (sessionId: string): string[] =>
    store.events(sessionId).flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))

  const stateOf = (sessionId: string) => host.agentCard(sessionId, THE_APP_ITSELF, sessionId)?.state

  const isActive = (sessionId: string): boolean => stateOf(sessionId)?.is === 'active'

  beforeEach(() => {
    userData = fixtureFolder('brobot2-556-')
    root = fixtureFolder('brobot2-556-root-')
    db = fixtureDatabase(userData)
    clock = 5_000_000
    SlowToStart.gate = null
    SlowToStart.resumes = 0
    letItStart = () => {}
    const sessions = new FakeProviderSessions()
    store = createSessionStore(db, () => clock++)
    host = new RuntimeHost({
      store,
      ...numberedFixtureHostPaths(
        () => userData,
        () => clock++,
      ),
      createRuntime: (provider: Provider) => new SlowToStart(provider, sessions),
    })
    window = new RecordingSink('webContents:1')
  })

  afterEach(async () => {
    letItStart()
    await closeHostFixture(host, db, userData, root)
  })

  it("stops a start made for the app's words: nothing reaches the provider, and the words go in at the next start", async () => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', approvalMode: 'auto', cwd: root },
      window,
    )
    await host.close(sessionId, window)

    holdTheNextStart()
    const delivering = host
      .queueMessage(sessionId, 'the app has news for it', THE_APP_ITSELF)
      .catch(() => undefined)
    await waitFor(
      () => JSON.stringify(stateOf(sessionId)) === JSON.stringify({ is: 'active', starting: true }),
      'the host to say the conversation is starting',
    )

    // The start then lands while the Stop is on its way: nothing reaches the provider, nothing
    // starts it again, and the words stay kept.
    const stopping = host.interrupt(sessionId, window)
    letItStart()
    await stopping
    await delivering
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(isActive(sessionId)).toBe(false)
    expect(turnsOf(sessionId).some((text) => text.includes('the app has news for it'))).toBe(false)
    expect(SlowToStart.resumes).toBe(1)
    expect(host.resumableSessions().find((one) => one.sessionId === sessionId)?.running).toBe(
      'not-running',
    )
    expect(store.messagesWaitingIn(sessionId).map(({ text }) => text)).toEqual([
      'the app has news for it',
    ])

    const answer = await host.startAndSend(sessionId, 'go on', window)
    expect(answer).toHaveProperty('sent')
    await waitFor(
      () => turnsOf(sessionId).some((text) => text.includes('the app has news for it')),
      'the kept words to go in at the next start',
    )
  })
})
