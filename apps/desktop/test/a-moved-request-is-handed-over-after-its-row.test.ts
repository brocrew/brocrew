import { describe, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { aHandoverRowThatFails, aMoveRequestFixture } from './helpers/move-request-world'
import { appendsATurnLater } from './lib/ledger-appends-a-turn-later'

/**
 * Card 327 W7, row 4: a moved request's handover row is in its new conversation's ledger before
 * that conversation is handed the words, below the turn they open. A handover row that fails is a
 * move that never sends: the words wait in the new conversation's queue, and the failed write is
 * logged as every record write's is, and said on its screen as what it means there: the request is
 * still held, and follows a message sent there (card 859).
 */
function theHandoverCases(made: (host: RuntimeHost) => RuntimeHost): void {
  const move = aMoveRequestFixture()

  /** What the new conversation's ledger held each time it was handed words. */
  function watchTheHandover(): () => readonly boolean[] {
    const { world, target } = move()
    const seen: boolean[] = []
    const push = world.sent.push.bind(world.sent)
    world.sent.push = (...sent) => {
      for (const one of sent) {
        if (one.as !== 'target') continue
        seen.push(
          world
            .ledger(target)
            .some((event) => event.type === 'message_unqueued' && event.reason === 'handover'),
        )
      }
      return push(...sent)
    }
    return () => seen
  }

  it('the handover row is down before the new conversation is handed the words', async () => {
    const seen = watchTheHandover()
    const { world, source, target, offer } = move()
    const host = made(move().host)
    const requestId = await offer()
    const ack = await host.decideMoveRequest(
      { sessionId: source, requestId, decision: 'move' },
      world.window,
    )
    expect(ack.outcome).toBe('moved')
    await expect.poll(() => seen().length).toBe(1)
    expect(seen()).toEqual([true])
    const order = world.store
      .events(target)
      .filter(
        ({ event }) =>
          (event.type === 'message_unqueued' && event.reason === 'handover') ||
          event.type === 'user_turn',
      )
      .map(({ event }) => event.type)
    expect(order).toEqual(['message_unqueued', 'user_turn'])
  })

  it('a handover row that fails is a move that never sends, and the failed write is said', async () => {
    const { world, source, target, offer } = move()
    const host = made(move().host)
    const requestId = await offer()
    const failing = aHandoverRowThatFails(world, target)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await host.decideMoveRequest({ sessionId: source, requestId, decision: 'move' }, world.window)
      await expect.poll(() => failing.attempts()).toBeGreaterThan(0)
      expect(world.sent.filter((one) => one.as === 'target')).toHaveLength(0)
      expect(world.store.messagesWaitingIn(target)).toHaveLength(1)
      await expect
        .poll(() => warned.mock.calls.flat().join(' '))
        .toContain(`runtime write failed: session=${target} table=events`)
      expect(world.window.messages).toContainEqual(
        expect.objectContaining({
          sessionId: target,
          event: {
            type: 'error',
            message:
              'The moved request couldn’t be saved. It’s still held here. Send a message and it follows.',
            fatal: false,
          },
        }),
      )
    } finally {
      failing.restore()
      warned.mockRestore()
    }
  })
}

describe('a moved request is handed over only once its handover row is down', () => {
  theHandoverCases((host) => host)
})

describe('…when each append starts a turn later', () => {
  theHandoverCases(appendsATurnLater)
})
