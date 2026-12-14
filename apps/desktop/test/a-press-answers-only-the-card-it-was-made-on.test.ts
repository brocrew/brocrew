import { describe, expect, it } from 'vitest'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from './helpers/test-host'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import type { CreatedSession } from '../src/shared/runtime-ipc'
import { ObservedProviderLaunches, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { pollUntil } from './helpers/test-timing'

/**
 * A provider numbers its requests per process, so after a restart it can ask again under the id of
 * a card a person already pressed on. A press made on the earlier card, arriving late, must not
 * answer the new one: the host compares the press's `at` with the card it waits on.
 */

const NO_LONGER_WAITING = 'the agent is no longer waiting for an answer to this'
const OFFER = {
  action: 'Bash',
  detail: 'touch probe.txt',
  availableDecisions: ['allow', 'deny'],
} as const

describe('a press answers only the card it was made on', () => {
  let clock = 1_000
  const world = hostsOverAScratchDatabase('brocrew-press-card-', {
    synthetic: true,
    now: () => clock,
  })

  const aConversation = async () => {
    const handles: FakeSessionHandle[] = []
    const sessions = new FakeProviderSessions()
    const host = world.host({
      createRuntime: (provider) =>
        new ObservedProviderLaunches(provider, sessions, (_kind, _options, handle) => {
          handles.push(handle)
        }),
    })
    const window = new RecordingSink('webContents:1')
    clock = 1_000
    const { sessionId } = (await executeRuntimeCommand(host, window, {
      kind: 'createSession',
      provider: 'codex',
      approvalMode: 'ask',
    })) as CreatedSession
    return { host, window, sessionId, handles }
  }

  /** When the window was told the card under this id was raised, the latest telling. */
  const drawnAt = (window: RecordingSink, requestId: string): number | undefined =>
    window.messages
      .filter(
        ({ event }) =>
          (event.type === 'permission_request' || event.type === 'user_input_request') &&
          event.id === requestId,
      )
      .at(-1)?.at

  /** The provider process ends and the host starts its next life for the same conversation. */
  const aRestart = async (
    host: RuntimeHost,
    window: RecordingSink,
    sessionId: string,
    handles: FakeSessionHandle[],
  ): Promise<FakeSessionHandle> => {
    handles.at(-1)!.simulateError('the provider process ended', true)
    await pollUntil(() => !host.sessionIds.includes(sessionId), 'the first life to end')
    clock = 2_000
    await executeRuntimeCommand(host, window, { kind: 'resume', sessionId })
    expect(handles).toHaveLength(2)
    return handles[1]!
  }

  const settled = (answer: Promise<unknown>) => {
    let done = false
    void answer.then(() => (done = true))
    return () => done
  }

  it('a permission pressed before the restart is refused, and the card asked again stays open', async () => {
    const { host, window, sessionId, handles } = await aConversation()
    void handles[0]!.simulatePermission('number:901', OFFER)
    await pollUntil(() => drawnAt(window, 'number:901') === 1_000, 'the first card')

    const second = await aRestart(host, window, sessionId, handles)
    const asked = second.simulatePermission('number:901', OFFER)
    const answered = settled(asked)
    await pollUntil(() => drawnAt(window, 'number:901') === 2_000, 'the card asked again')

    const late = await executeRuntimeCommand(host, window, {
      kind: 'respondPermission',
      sessionId,
      requestId: 'number:901',
      at: 1_000,
      decision: { outcome: 'allow' },
    })
    expect(late).toEqual({ outcome: 'refused', reason: NO_LONGER_WAITING, stillOpen: false })
    await new Promise((resolve) => setImmediate(resolve))
    expect(answered()).toBe(false)

    const current = await executeRuntimeCommand(host, window, {
      kind: 'respondPermission',
      sessionId,
      requestId: 'number:901',
      at: 2_000,
      decision: { outcome: 'allow' },
    })
    expect(current).toMatchObject({ outcome: 'taken' })
    expect(await asked).toEqual({ outcome: 'allow' })
  })

  it('a question answered before the restart is refused, and the question asked again stays open', async () => {
    const { host, window, sessionId, handles } = await aConversation()
    const first = handles[0]!.simulateUserInput('Which region?', ['north', 'south'])
    await pollUntil(() => drawnAt(window, first.id) === 1_000, 'the first question')

    const second = (await aRestart(host, window, sessionId, handles)).simulateUserInput(
      'Which region?',
      ['north', 'south'],
    )
    expect(second.id).toBe(first.id)
    const answered = settled(second.answered)
    await pollUntil(() => drawnAt(window, second.id) === 2_000, 'the question asked again')

    const answer = { kind: 'answer', answers: { q0: 'north' } } as const
    const late = await executeRuntimeCommand(host, window, {
      kind: 'respondUserInput',
      sessionId,
      requestId: second.id,
      at: 1_000,
      response: answer,
    })
    expect(late).toEqual({ outcome: 'refused', reason: NO_LONGER_WAITING, stillOpen: false })
    await new Promise((resolve) => setImmediate(resolve))
    expect(answered()).toBe(false)

    const current = await executeRuntimeCommand(host, window, {
      kind: 'respondUserInput',
      sessionId,
      requestId: second.id,
      at: 2_000,
      response: answer,
    })
    expect(current).toMatchObject({ outcome: 'taken' })
    expect(await second.answered).toEqual(answer)
  })

  it('a card published again under its id in the same life is drawn with the host’s newer time and stays answerable', async () => {
    const { host, window, sessionId, handles } = await aConversation()
    const asked = handles[0]!.simulatePermission('number:7', OFFER)
    await pollUntil(() => drawnAt(window, 'number:7') === 1_000, 'the card')
    clock = 1_500
    void handles[0]!.simulatePermission('number:7', OFFER)
    await pollUntil(() => drawnAt(window, 'number:7') === 1_500, 'the card published again')
    expect(host.openCardAt(sessionId, 'number:7')).toBe(1_500)

    const drawnLive = createTranscript()
    for (const message of window.messages) applyEvent(drawnLive, message.event, message.at)
    const drawnFromHistory = createTranscript()
    for (const entry of host.latestHistory(sessionId).entries) {
      applyEvent(drawnFromHistory, entry.event, entry.at)
    }
    for (const drawn of [drawnLive, drawnFromHistory]) {
      const itemId = drawn.requestItems.get('number:7')
      expect(drawn.items.find((item) => item.id === itemId)?.at).toBe(1_500)
    }
    expect(world.store.theRequestRouted(sessionId, 'number:7')?.at).toBe(1_500)

    const pressed = await executeRuntimeCommand(host, window, {
      kind: 'respondPermission',
      sessionId,
      requestId: 'number:7',
      at: 1_500,
      decision: { outcome: 'allow' },
    })
    expect(pressed).toMatchObject({ outcome: 'taken' })
    expect(await asked).toEqual({ outcome: 'allow' })
  })
})
