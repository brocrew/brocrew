import { describe, expect, it, vi } from 'vitest'
import { aMoveRequestFixture, movedWords, offerMoveRequest } from './helpers/move-request-world'

describe('a request moved while its destination is stopping', () => {
  const move = aMoveRequestFixture()

  it('still reaches it, as a move to a stopped one does', async () => {
    const { world, host, source, target, targetWords } = move()
    const requestId = await offerMoveRequest(host, source, target)
    // The destination's provider is slow to confirm it has stopped.
    let exited = (): void => {}
    const exit = new Promise<void>((resolve) => {
      exited = resolve
    })
    const handle = world.handleOf('target') as unknown as { awaitProcessExit: () => Promise<void> }
    handle.awaitProcessExit = () => exit
    const stopping = host.close(target, world.window)
    const finalizing = () =>
      (
        host as unknown as { slots: Map<string, { session: { finalizing: unknown } | null }> }
      ).slots.get(target)?.session?.finalizing ?? null
    try {
      await vi.waitFor(() => expect(finalizing()).not.toBeNull())
      const ack = await host.decideMoveRequest(
        { sessionId: source, requestId, decision: 'move' },
        world.window,
      )
      expect(ack.outcome).toBe('moved')
    } finally {
      exited()
    }
    await stopping
    // The person's request reaches the destination.
    await expect.poll(() => targetWords().length, { timeout: 3_000 }).toBe(1)
    const moved = targetWords()[0]!
    expect(moved.type === 'user_turn' && moved.text).toBe(movedWords())
  })
})
