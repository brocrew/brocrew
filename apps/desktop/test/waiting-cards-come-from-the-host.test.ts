import { rmSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { resourcesRoot } from '../src/main/resources/resources'
import { cardsNotHeldHere } from '../src/renderer/src/lib/attention'
import { usePersonsQueue } from '../src/renderer/src/lib/persons-queue'
import type { PendingCard } from '../src/shared/question-contracts'
import { RuntimeHost, type RuntimeEventSink } from './helpers/test-host'
import {
  capturingLaunches,
  fixtureDatabase,
  fixtureFolder,
  neutralHostDeps,
  type CapturingRuntime,
} from './lib/host-fixture'

/**
 * The cards a conversation waits on come from the host, so a client that holds no transcript draws
 * them on connect and again after it reconnects.
 */

const aWindow = (ownerId: string): RuntimeEventSink & { alive: boolean } => ({
  ownerId,
  aPersonIsBehindIt: true,
  alive: true,
  send: () => {},
  sendLiveness: () => {},
})

describe('the cards a conversation waits on come from the host', () => {
  let userData: string
  let db: AppDatabase
  let host: RuntimeHost
  let store: SessionStore
  let runtimes: Map<Provider, CapturingRuntime>

  beforeEach(() => {
    userData = fixtureFolder('brobot2-pending-cards-')
    db = fixtureDatabase(userData)
    runtimes = new Map()
    let counter = 0
    host = new RuntimeHost({
      store: (store = createSessionStore(db, Date.now)),
      ...neutralHostDeps(() => userData),
      ...capturingLaunches(userData, runtimes),
      resourcesRoot: () => resourcesRoot(userData),
      newSessionId: () => `sess_${String(++counter)}`,
    })
  })

  /** The provider's end of the one conversation these tests start. */
  const provider = () => runtimes.get('claude')!.latest()

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  const fromTheHost = async (): Promise<readonly PendingCard[]> => {
    const queue = await host.personsQueue()
    if ('refused' in queue) throw new Error(queue.refused)
    return queue.pendingCards ?? []
  }

  /** What Waiting on you offers a window that holds no transcript, from the host's queue alone. */
  const offered = async () => {
    const queue = await host.personsQueue()
    if ('refused' in queue) throw new Error(queue.refused)
    const held = new Set<string>()
    const nobodyHolds = cardsNotHeldHere(
      queue.decisions?.rows ?? [],
      queue.pendingCards ?? [],
      held,
      () => undefined,
      (slug) => slug,
    )
    const view = usePersonsQueue()
    view.forget()
    view.supply(
      queue.questions,
      queue.decisions,
      {
        held,
        answerable: new Map(),
        nobodyHolds,
        answeredFromHere: new Set(),
        now: Date.now(),
        lastLookAnswered: { questions: true, decisions: true },
      },
      { travel: () => {}, settle: () => {}, takeOver: () => {}, open: () => {} },
    )
    return view.view.value?.rows ?? []
  }

  const aConversationParks = async () => {
    const window = aWindow('webContents:1')
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId: 'the-helper', approvalMode: 'ask', cwd: userData },
      window,
    )
    await host.send(sessionId, 'touch probe.txt', window)
    await expect.poll(async () => (await fromTheHost()).length).toBe(1)
    return { window, sessionId }
  }

  it('on connect and after a reconnect, then not once it is answered', async () => {
    const { window, sessionId } = await aConversationParks()
    const [card] = await fromTheHost()
    expect(card).toMatchObject({
      sessionId,
      routed: true,
      at: expect.any(Number),
      ordinal: expect.any(Number),
    })

    const [onConnect] = await offered()
    expect(onConnect).toMatchObject({
      sessionId,
      noAnswerHere: null,
      liveCard: { ordinal: card!.ordinal },
    })
    expect(onConnect?.answers.length).toBeGreaterThan(0)
    expect(onConnect?.disclosed?.scope.join('\n')).toContain('touch probe.txt')

    window.alive = false
    const [afterAReconnect] = await offered()
    expect(afterAReconnect?.answers).toEqual(onConnect?.answers)
    expect(afterAReconnect?.disclosed).toEqual(onConnect?.disclosed)

    await host.respondPermission(sessionId, card!.asked.id, { outcome: 'allow' }, window)
    expect(await fromTheHost()).toEqual([])
    expect(await offered()).toEqual([])
  })

  it('not once its provider withdraws it', async () => {
    await aConversationParks()
    const [card] = await fromTheHost()
    provider().simulateRequestResolved(card!.asked.id)
    await expect.poll(fromTheHost).toEqual([])
  })

  it('a card its turn ended under stays while the provider still waits on it', async () => {
    const { window, sessionId } = await aConversationParks()
    const [card] = await fromTheHost()
    // The double has no door for this: a turn that completes with its wait still open.
    const { machine } = provider() as unknown as {
      machine: { completeTurn(state: 'completed'): void }
    }
    machine.completeTurn('completed')
    await expect
      .poll(() => store.events(sessionId).some((one) => one.event.type === 'turn'))
      .toBe(true)
    expect(await fromTheHost()).toEqual([card])

    await host.interrupt(sessionId, window)
    await expect.poll(fromTheHost).toEqual([])
  })

  it('a question is carried too, and not once the conversation is stopped', async () => {
    const { window, sessionId } = await aConversationParks()
    provider().simulateUserInput('Which region?', ['north', 'south'])
    await expect.poll(async () => (await fromTheHost()).length).toBe(2)
    expect((await fromTheHost()).map((card) => card.asked.type)).toContain('user_input_request')

    await host.interrupt(sessionId, window)
    await expect.poll(fromTheHost).toEqual([])
  })
})
