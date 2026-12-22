import { expect, it, vi } from 'vitest'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'

// Its program there may or may not still run; only the server can say.
it.each(['the same server', 'a restarted server'] as const)(
  'a conversation stopped while its server was out of reach carries on once %s is back',
  async (back) => {
    const f = await stoppedWhileOutOfReach()
    try {
      f.made.nextLink(back === 'a restarted server')
      await f.send('After.')
      await vi.waitFor(() => expect(f.turns()).toHaveLength(2), { timeout: 3_000 }).catch(() => {})
      expect(f.warned.mock.calls.flat().join('\n')).not.toMatch(
        /refusing the reopen|has not confirmed/,
      )
      expect(f.turns()).toHaveLength(2)
      await vi.waitFor(() => expect(f.made.world.store.theOpenTurn(f.id)).toBeNull())
      expect(f.made.resume).toHaveBeenCalledOnce()
      // One program on its transcript at a time: the first one ended before the second began.
      expect(f.made.turns.running()).toBeLessThanOrEqual(1)
    } finally {
      await f.done()
    }
  },
  30_000,
)
