import { describe, expect, it } from 'vitest'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import type { RuntimeHost } from './helpers/test-host'
import type { CreatedSession } from '../src/shared/runtime-ipc'
import { ObservedProviderLaunches, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { pollUntil } from './helpers/test-timing'

/**
 * A provider numbers its requests per process, so after a restart it can ask again under the id of
 * a card a person already pressed on. A press made on the earlier card, arriving late, must not
 * answer the new one: the host compares the pressed row's ordinal with the card it waits on.
 */

const NO_LONGER_WAITING = 'the agent is no longer waiting for an answer to this'
const OFFER = {
  action: 'Bash',
  detail: 'touch probe.txt',
  availableDecisions: ['allow', 'deny'],
} as const

describe('a press answers only the card it was made on', () => {
  const world = hostsOverAScratchDatabase('brocrew-press-card-', {
    synthetic: true,
    now: () => 1_000,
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
    const { sessionId } = (await executeRuntimeCommand(host, window, {
      kind: 'createSession',
      provider: 'codex',
      approvalMode: 'ask',
    })) as CreatedSession
    return { host, window, sessionId, handles }
  }

  /** When the window was told the card under this id was raised, the latest telling. */
  const drawn = (window: RecordingSink, requestId: string) =>
    window.messages
      .filter(
        ({ event }) =>
          (event.type === 'permission_request' || event.type === 'user_input_request') &&
          event.id === requestId,
      )
      .at(-1)

  /** The provider process ends and the host starts its next life for the same conversation. */
  const aRestart = async (
    host: RuntimeHost,
    window: RecordingSink,
    sessionId: string,
    handles: FakeSessionHandle[],
  ): Promise<FakeSessionHandle> => {
    handles.at(-1)!.simulateError('the provider process ended', true)
    await pollUntil(() => !host.sessionIds.includes(sessionId), 'the first life to end')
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
    await pollUntil(() => drawn(window, 'number:901') !== undefined, 'the first card')
    const firstCard = drawn(window, 'number:901')!

    const pressed = {
      kind: 'respondPermission',
      sessionId,
      requestId: 'number:901',
      cardOrdinal: firstCard.ordinal,
      decision: { outcome: 'allow' },
    }
    const second = await aRestart(host, window, sessionId, handles)
    const asked = second.simulatePermission('number:901', OFFER)
    const answered = settled(asked)
    await pollUntil(
      () => drawn(window, 'number:901')?.ordinal !== firstCard.ordinal,
      'the card asked again',
    )
    const nextCard = drawn(window, 'number:901')!
    expect(nextCard.at).toBe(firstCard.at)

    const late = await executeRuntimeCommand(host, window, pressed)
    expect(late).toEqual({ outcome: 'refused', reason: NO_LONGER_WAITING, stillOpen: false })
    await new Promise((resolve) => setImmediate(resolve))
    expect(answered()).toBe(false)

    const current = await executeRuntimeCommand(host, window, {
      kind: 'respondPermission',
      sessionId,
      requestId: 'number:901',
      cardOrdinal: nextCard.ordinal,
      decision: { outcome: 'allow' },
    })
    expect(current).toMatchObject({ outcome: 'taken' })
    expect(await asked).toEqual({ outcome: 'allow' })
  })

  it('a question answered before the restart is refused, and the question asked again stays open', async () => {
    const { host, window, sessionId, handles } = await aConversation()
    const first = handles[0]!.simulateUserInput('Which region?', ['north', 'south'])
    await pollUntil(() => drawn(window, first.id) !== undefined, 'the first question')
    const firstCard = drawn(window, first.id)!

    const pressed = {
      kind: 'respondUserInput',
      sessionId,
      requestId: first.id,
      cardOrdinal: firstCard.ordinal,
      response: { kind: 'answer', answers: { q0: 'north' } },
    }
    const second = (await aRestart(host, window, sessionId, handles)).simulateUserInput(
      'Which region?',
      ['north', 'south'],
    )
    expect(second.id).toBe(first.id)
    const answered = settled(second.answered)
    await pollUntil(
      () => drawn(window, second.id)?.ordinal !== firstCard.ordinal,
      'the question asked again',
    )
    const nextCard = drawn(window, second.id)!
    expect(nextCard.at).toBe(firstCard.at)

    const late = await executeRuntimeCommand(host, window, pressed)
    expect(late).toEqual({ outcome: 'refused', reason: NO_LONGER_WAITING, stillOpen: false })
    await new Promise((resolve) => setImmediate(resolve))
    expect(answered()).toBe(false)

    const answer = { kind: 'answer', answers: { q0: 'south' } } as const
    const current = await executeRuntimeCommand(host, window, {
      kind: 'respondUserInput',
      sessionId,
      requestId: second.id,
      cardOrdinal: nextCard.ordinal,
      response: answer,
    })
    expect(current).toMatchObject({ outcome: 'taken' })
    expect(await second.answered).toEqual(answer)
  })

  it('draws the latest card again under the same id in the same provider life', async () => {
    const { host, window, sessionId, handles } = await aConversation()
    const asked = handles[0]!.simulatePermission('number:7', OFFER)
    await pollUntil(() => drawn(window, 'number:7') !== undefined, 'the first card')
    const first = drawn(window, 'number:7')!
    void handles[0]!.simulatePermission('number:7', OFFER)
    await pollUntil(
      () => drawn(window, 'number:7')?.ordinal !== first.ordinal,
      'the republished card',
    )
    const card = drawn(window, 'number:7')!

    const drawnLive = createTranscript()
    for (const message of window.messages)
      applyEvent(drawnLive, message.event, message.at, message.ordinal)
    const drawnFromHistory = createTranscript()
    for (const entry of host.latestHistory(sessionId).entries)
      applyEvent(drawnFromHistory, entry.event, entry.at, entry.ordinal)
    for (const transcript of [drawnLive, drawnFromHistory]) {
      const itemId = transcript.requestItems.get('number:7')
      expect(transcript.items.find((item) => item.id === itemId)?.ordinal).toBe(card.ordinal)
    }
    expect(world.store.theRequestRouted(sessionId, 'number:7')?.ordinal).toBe(card.ordinal)

    const pressed = await executeRuntimeCommand(host, window, {
      kind: 'respondPermission',
      sessionId,
      requestId: 'number:7',
      cardOrdinal: card.ordinal,
      decision: { outcome: 'allow' },
    })
    expect(pressed).toMatchObject({ outcome: 'taken' })
    expect(await asked).toEqual({ outcome: 'allow' })
  })
})
