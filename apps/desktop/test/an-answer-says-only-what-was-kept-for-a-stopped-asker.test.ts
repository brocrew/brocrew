import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { callOn } from './helpers/call-tool'
import { givePagesAndWaitForStall } from './lib/give-fixture'
import { heldTurnHostFixture } from './lib/held-turn-provider'
import {
  ObservedProviderLaunches,
  RecordingSink,
  fixtureTurnCounts,
  settleFixtureTurns,
  waitFor,
} from './lib/host-fixture'
import { giverStallNotices, RuntimeHost } from './helpers/giver-notice-host'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { SessionStore } from '../src/main/db/session-store'

const settle = () => settleFixtureTurns(2, 30)

let root: string
let store: SessionStore
let host: RuntimeHost
let window: RecordingSink
let turnEnds: ReturnType<typeof heldTurnHostFixture>['turnEnds']
let cleanUp: () => Promise<void>

beforeEach(() => {
  ;({ root, store, host, window, turnEnds, cleanUp } = heldTurnHostFixture(
    'brobot2-kept-answer',
    7_654_321,
  ))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await cleanUp()
})

/** Words this app wrote into a conversation's record for its next turn. */
const heldFor = (conversation: string): string[] =>
  store
    .events(conversation)
    .flatMap(({ event }) => (event.type === 'message_queued' ? [event.text] : []))

it.each([false, true])(
  'calls an answer for a stopped asker kept only if its row was written (write fails: %s)',
  async (fails) => {
    const { turnsIn } = fixtureTurnCounts(() => store)
    const { ada } = await givePagesAndWaitForStall(
      { host, root, window },
      settle,
      (id) => giverStallNotices(store, id),
      turnsIn,
    )
    const asked = await callOn(agentToolsFor(host, ada), 'request_action', {
      piece: 'W1.1',
      action: 'Check the sample report.',
    })
    const id = asked.question as string
    await host.look(ada, window, true)
    await host.close(ada, window)
    await settle()
    const resume = vi
      .spyOn(ObservedProviderLaunches.prototype, 'resume')
      .mockRejectedValueOnce(new Error('The fictional provider did not start.'))
    const append = store.append.bind(store)
    let refused = 0
    vi.spyOn(store, 'append').mockImplementation((session, ordinal, event, at) => {
      if (fails && session === ada && event.type === 'message_queued' && event.text.includes(id)) {
        refused += 1
        throw new Error('SQLITE_FULL: database or disk is full')
      }
      append(session, ordinal, event, at)
    })

    const ack = await host.answerAction(ada, id, true, null, window)

    expect(resume).toHaveBeenCalledOnce()
    expect(refused).toBe(fails ? 1 : 0)
    const persisted = heldFor(ada).some((text) => text.includes(id))
    expect(persisted).toBe(!fails)
    expect(ack.outcome === 'taken' && ack.reason).toMatch(
      persisted ? /gets it on its next start\.$/ : /wasn't told: saving it failed\.$/,
    )
  },
)

it.each([false, true])(
  'a busy asker is only told after its answer was saved (write fails: %s)',
  async (fails) => {
    const { turnsIn } = fixtureTurnCounts(() => store)
    const { ada } = await givePagesAndWaitForStall(
      { host, root, window },
      settle,
      (id) => giverStallNotices(store, id),
      turnsIn,
    )
    const asked = await callOn(agentToolsFor(host, ada), 'request_action', {
      piece: 'W1.1',
      action: 'Check the sample report.',
    })
    expect(asked).toMatchObject({ outcome: 'ok' })
    const id = asked.question as string
    const before = turnsIn(ada)
    const gate = Promise.withResolvers<void>()
    turnEnds.held = gate.promise
    turnEnds.release = gate.resolve
    const append = store.append.bind(store)
    const attempts = vi.spyOn(store, 'append').mockImplementation((session, ordinal, event, at) => {
      if (fails && session === ada && event.type === 'message_queued' && event.text.includes(id)) {
        throw new Error('SQLITE_FULL: database or disk is full')
      }
      append(session, ordinal, event, at)
    })
    await host.send(ada, 'Keep working on the fictional report.', window)
    expect(turnsIn(ada)).toBe(before)
    expect(
      (await host.personsQueue()).questions?.rows.map((row) => row.request.requestId),
    ).toContain(id)

    const answer = await host.answerAction(ada, id, true, null, window)

    expect(answer.outcome).toBe('taken')
    expect(
      attempts.mock.calls.some(
        ([session, , event]) =>
          session === ada && event.type === 'message_queued' && event.text.includes(id),
      ),
    ).toBe(true)
    expect(heldFor(ada).some((text) => text.includes(id))).toBe(!fails)
    expect(
      (await host.personsQueue()).questions?.rows.map((row) => row.request.requestId),
    ).not.toContain(id)
    if (fails) {
      expect(answer).toMatchObject({
        reason: expect.stringMatching(/wasn't told: saving it failed\.$/),
      })
    } else {
      expect(answer).not.toHaveProperty('reason')
      gate.resolve()
      await waitFor(
        () =>
          store
            .events(ada)
            .some(({ event }) => event.type === 'user_turn' && event.text.includes(id)),
        'the saved answer to be delivered after the busy turn',
      )
    }
  },
)
