import { expect, it } from 'vitest'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'

// Its program there may still run; at the quit, as for a live one, that is no longer this app's to wait for.
it.each(['still out of reach', 'back'] as const)(
  "the app's quit lets go of a conversation stopped while its server was out of reach (its server %s)",
  async (server) => {
    const f = await stoppedWhileOutOfReach()
    try {
      if (server === 'back') f.made.nextLink(false)
      await f.app.recordOpenForQuit()
      await f.app.closeAll()
      expect(f.warned.mock.calls.flat().join('\n')).not.toMatch(/had not confirmed termination/)
    } finally {
      await f.done()
    }
  },
  30_000,
)
