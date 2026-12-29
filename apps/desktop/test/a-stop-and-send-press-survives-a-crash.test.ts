import { waitFor } from './lib/f093-host'
import { realpathSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/test-host'
import { HandleKeepingRuntime } from './helpers/handle-keeping-runtime'
import { parkTheQueueGateFor } from './helpers/park-the-queue-gate'
import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  fixtureLedger,
  numberedFixtureHostPaths,
  RecordingSink,
  type TranscriptEvent,
} from './lib/host-fixture'
import { MORE_THAN_A_WEEK } from './lib/more-than-a-week'

describe('words pressed with Stop and send, then a crash before the turn has stopped', () => {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let hosts: RuntimeHost[]
  let handles: FakeSessionHandle[]
  let sessions: FakeProviderSessions
  let clock: number
  let window: RecordingSink
  const tick = (): number => clock++
  const { ledger } = fixtureLedger(() => store)

  const buildHost = (interruptWaitMs?: number): RuntimeHost => {
    const built = new RuntimeHost({
      store,
      ...numberedFixtureHostPaths(() => userData, tick),
      createRuntime: (provider: Provider) => new HandleKeepingRuntime(provider, handles, sessions),
      ...(interruptWaitMs === undefined ? {} : { interruptWaitMs }),
    })
    hosts.push(built)
    return built
  }

  beforeEach(() => {
    userData = fixtureFolder('brobot2-stop-send-crash-')
    root = realpathSync(fixtureFolder('brobot2-stop-send-crash-root-'))
    db = fixtureDatabase(userData)
    clock = 7_000_000
    store = createSessionStore(db, tick)
    hosts = []
    handles = []
    sessions = new FakeProviderSessions()
    host = buildHost()
    window = new RecordingSink('webContents:1')
  })

  afterEach(() => closeHostFixture(hosts, db, userData, root))

  /** A conversation whose first turn is running and stays so until it is stopped. */
  const aRunningTurn = async (
    profileId: string,
  ): Promise<{ sessionId: string; handle: FakeSessionHandle }> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, approvalMode: 'auto', cwd: root },
      window,
    )
    const handle = handles.at(-1)!
    handle.holdNextTurn()
    await host.send(sessionId, 'first, a long job', window)
    await waitFor(() => handle.status() === 'working', 'the first turn to be running')
    return { sessionId, handle }
  }
  const carries = (event: TranscriptEvent, words: string): boolean =>
    'text' in event && typeof event.text === 'string' && event.text.includes(words)
  /**
   * The app is killed: the next launch opens its own store and host on the same file, so late that
   * it says what waited as not sent.
   */
  const theNextLaunch = (): void => {
    clock += MORE_THAN_A_WEEK
    store = createSessionStore(db, tick)
    host = buildHost()
  }
  const saidNotSent = (sessionId: string): TranscriptEvent[] =>
    ledger(sessionId).filter(
      (event) => event.type === 'message_unqueued' && event.reason === 'abandoned',
    )

  it('the words the person pressed are still kept somewhere after the next launch', async () => {
    const { sessionId, handle } = await aRunningTurn('holder')
    // A provider that is slow to stop: its Stop has not been answered yet.
    handle.interrupt = () => new Promise<void>(() => {})

    const words = 'no, do this instead'
    void host.sendInterrupting(sessionId, words, window).catch(() => {})
    await waitFor(
      () =>
        ledger(sessionId).some(
          (event) => event.type === 'user_command' && event.command === 'interrupted_to_send',
        ),
      'the press to be recorded',
    )
    // The premise: the turn is still running, so the words have not gone yet.
    expect(handle.status()).toBe('working')

    theNextLaunch()
    expect(
      ledger(sessionId).filter((event) => carries(event, words)),
      'the words the person pressed are nowhere in the conversation after the launch',
    ).not.toEqual([])
    // …and they come back as a Queue's words do: said as not sent, with their text.
    expect(saidNotSent(sessionId)).toEqual([expect.objectContaining({ text: words })])
  })

  it('control: the same words pressed with Queue are kept and said as not sent after the launch', async () => {
    const { sessionId } = await aRunningTurn('queuer')
    const words = 'no, do this instead'
    expect((await host.queueMessage(sessionId, words, window)).outcome).toBe('queued')

    theNextLaunch()
    expect(saidNotSent(sessionId)).toEqual([expect.objectContaining({ text: words })])
  })

  /**
   * A running turn whose provider answers each Stop only when the test says: `answers` holds one
   * resolver per ask, and `stop` ends the turn as the provider would.
   */
  const aTurnWhoseStopsWait = async (profileId: string) => {
    // ⚑ An unanswered Stop must hold its press for as long as the test says.
    host = buildHost(60_000)
    const { sessionId, handle } = await aRunningTurn(profileId)
    const stop = handle.interrupt.bind(handle)
    const answers: (() => void)[] = []
    handle.interrupt = () =>
      new Promise<void>((resolve) => {
        answers.push(resolve)
      })
    const texts = (type: string): string[] =>
      ledger(sessionId).flatMap((event) =>
        event.type === type && 'text' in event && typeof event.text === 'string'
          ? [event.text]
          : [],
      )
    const endings = (): string[][] =>
      ledger(sessionId).flatMap((event) =>
        event.type === 'message_unqueued' ? [[event.text, event.reason]] : [],
      )
    return { sessionId, handle, stop, answers, texts, endings }
  }

  it('two presses on one turn: each is answered once its words are held and the turn has stopped; the last one out also waits for the first turn its flush hands over', async () => {
    const { sessionId, handle, stop, answers, texts, endings } = await aTurnWhoseStopsWait('twice')

    const first = host.sendInterrupting(sessionId, 'the first change', window)
    await waitFor(() => answers.length === 1, 'the first press to ask for the stop')
    const second = host.sendInterrupting(sessionId, 'the second change', window)
    await waitFor(() => answers.length === 2, 'the second press to ask for the stop')

    // The provider answers the first ask and ends the turn; the second ask is still unanswered.
    await stop()
    answers[0]!()
    await first
    // ⚑ Answered with its words held, not yet sent: the second press still holds the queue.
    expect(texts('user_turn')).toEqual(['first, a long job'])
    expect(texts('message_queued')).toEqual(['the first change', 'the second change'])

    // ⚑ The last press lets the queue go and waits for the flush it starts: the first change's
    // turn, handed over and still running. Its own words wait for that turn's end.
    handle.holdNextTurn()
    answers[1]!()
    await second
    expect(texts('user_turn')).toEqual(['first, a long job', 'the first change'])
    expect(endings()).toEqual([['the first change', 'sent']])

    await stop()
    await waitFor(() => texts('user_turn').length === 3, 'the second change to go')
    expect(texts('user_turn')).toEqual([
      'first, a long job',
      'the first change',
      'the second change',
    ])
    expect(endings()).toEqual([
      ['the first change', 'sent'],
      ['the second change', 'sent'],
    ])
  })

  it('two presses on one turn go in the order their words were held, as a Queue’s do', async () => {
    const { sessionId, stop, answers, texts } = await aTurnWhoseStopsWait('reversed')
    // ⚑ The first press is held up in the queue's admission, so the second press's words are held
    // first.
    const gate = parkTheQueueGateFor(host, 'the first change')

    const first = host.sendInterrupting(sessionId, 'the first change', window)
    await waitFor(gate.parked, 'the first press to be in its admission')
    const second = host.sendInterrupting(sessionId, 'the second change', window)
    await waitFor(() => answers.length === 1, 'the second press to ask for the stop')
    gate.admit()
    await waitFor(() => answers.length === 2, 'the first press to ask for the stop')
    expect(texts('message_queued')).toEqual(['the second change', 'the first change'])

    await stop()
    for (const answer of answers) answer()
    await Promise.all([first, second])
    await waitFor(() => texts('user_turn').length === 3, 'both changes to go')
    expect(texts('user_turn')).toEqual([
      'first, a long job',
      'the second change',
      'the first change',
    ])
  })
})
