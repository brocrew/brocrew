import { waitFor } from './lib/f093-host'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { realpathSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase, syntheticHomesUnder } from './lib/hosts-over-a-scratch-database'

/**
 * A quit stamps every conversation it closed (`closed_by_the_quit_at`), and starting one clears its
 * stamp. So a message written after that start waits in a conversation no quit recorded. A crash then
 * leaves it to the next launch, which sends it once.
 */

describe('a message held by a conversation started again after a quit', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-692-crash-', { now: () => tick() })
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let sessions: FakeProviderSessions
  let counter: number
  let clock: number
  let window: RecordingSink
  const tick = (): number => clock++

  const buildHost = (): RuntimeHost => {
    return scratch.host({
      store,
      createRuntime: () => new FakeRuntime('claude', { sessions }),
      ...syntheticHomesUnder(() => userData),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
    })
  }

  beforeEach(() => {
    ;({ dir: userData, db, store } = scratch)
    root = realpathSync(scratch.folder('brobot2-692-crash-root-'))
    clock = 7_000_000
    counter = 0
    sessions = new FakeProviderSessions()
    host = buildHost()
    window = new RecordingSink('webContents:1')
  })

  const ledger = (sessionId: string): TranscriptEvent[] =>
    store.events(sessionId).map((entry) => entry.event)

  /** ⚑ The graceful quit a person’s ⌘Q is, then the next launch — its own store object. */
  const quitAndRelaunch = async (): Promise<void> => {
    await host.closeAll()
    store = createSessionStore(db, tick)
    host = buildHost()
  }

  /** ⛔ A crash or a kill: the next launch happens and the quit never ran. */
  const crashAndRelaunch = (): void => {
    store = createSessionStore(db, tick)
    host = buildHost()
  }

  const parkedOnACard = (sessionId: string): number =>
    ledger(sessionId).filter((event) => event.type === 'permission_request').length

  /** ⚑ Every `message_unqueued` whose words are `text`, as the reason and detail it recorded. */
  const endingsOf = (sessionId: string, text: string): { reason?: string; detail?: string }[] =>
    ledger(sessionId).flatMap((event) =>
      event.type === 'message_unqueued' && event.text === text
        ? [{ reason: event.reason, detail: event.detail }]
        : [],
    )

  /** ⚑ Does the ledger still hold `text` as a message nothing has ended? */
  const stillWaiting = (sessionId: string, text: string): boolean =>
    ledger(sessionId).some((event) => event.type === 'message_queued' && event.text === text) &&
    endingsOf(sessionId, text).length === 0

  /**
   * ⚑ **A conversation holding one message** — its first turn is stopped on a permission card and a
   * second message is queued behind it. `ask` is what stops the double's turn on a card.
   */
  const holdingOne = async (profileId: string, held: string): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, approvalMode: 'ask', cwd: root },
      window,
    )
    await host.send(sessionId, 'first', window)
    await waitFor(() => parkedOnACard(sessionId) > 0, 'the first turn to stop on a card')
    expect((await host.queueMessage(sessionId, held, window)).outcome).toBe('queued')
    expect(stillWaiting(sessionId, held), 'the premise: the message is waiting').toBe(true)
    return sessionId
  }

  it('goes once at the launch after a crash', async () => {
    const sessionId = await holdingOne('holder', 'second, held')
    await quitAndRelaunch()
    // ⚑ **The reopen** — the app starts it for the quit's held message, and a person opens it.
    const cardsBefore = parkedOnACard(sessionId)
    await waitFor(() => host.sessionIds.includes(sessionId), 'the start for what it held')
    await host.resumeSession(sessionId, window)
    await waitFor(
      () =>
        ledger(sessionId).some(
          (e) => e.type === 'assistant_message' && e.text.includes('second, held'),
        ),
      'the quit’s held words to be sent by the reopen',
    )
    // ⚑ **The second life holds a message of its own**: its turn stops on a card, a message queues.
    await waitFor(
      () => parkedOnACard(sessionId) > cardsBefore,
      'the second life’s turn to stop on a card of its own',
    )
    expect((await host.queueMessage(sessionId, 'third, held', window)).outcome).toBe('queued')
    expect(stillWaiting(sessionId, 'third, held'), 'the premise: the second life holds it').toBe(
      true,
    )

    crashAndRelaunch()

    await waitFor(
      () => endingsOf(sessionId, 'third, held').length > 0,
      'the start for what the crash left',
    )
    expect(endingsOf(sessionId, 'third, held')).toEqual([
      expect.objectContaining({ reason: 'sent' }),
    ])
  })

  it('⚑ control · the same quit and NO reopen before the kill — a quit’s held message is kept for its next start', async () => {
    const sessionId = await holdingOne('holder-two', 'second, held')
    await quitAndRelaunch()
    // ⚑ Nothing pressed the row. The stamp is the last true thing about it, so a kill leaves it.
    crashAndRelaunch()
    expect(
      endingsOf(sessionId, 'second, held'),
      'a crash ended a message the quit was keeping',
    ).toEqual([])
    expect(stillWaiting(sessionId, 'second, held')).toBe(true)
  })

  it('⚑ 795 · a turn a crash cut is said to have ended when the app stopped, not when it was next opened', async () => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId: 'worker', approvalMode: 'ask', cwd: root },
      window,
    )
    await host.send(sessionId, 'first', window)
    await waitFor(() => parkedOnACard(sessionId) > 0, 'the turn to stop on a card')
    const lastRecorded = Math.max(...store.events(sessionId).map((entry) => entry.at))

    // Killed at once; the next launch is seven hours later.
    clock = lastRecorded + 7 * 60 * 60_000
    crashAndRelaunch()

    const card = host.agentCard(sessionId, THE_APP_ITSELF, sessionId)
    expect(card?.lastEndedTurn?.how, 'the premise: nobody saw how it ended').toBe(
      'nothing-has-said',
    )
    expect(
      card!.lastEndedTurn!.endedAt - lastRecorded,
      'the cut turn is said to have run until the next launch',
    ).toBeLessThan(60_000)
  })
})
