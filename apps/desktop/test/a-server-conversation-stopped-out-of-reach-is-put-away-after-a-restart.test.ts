import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'
import { RecordingSink } from './lib/host-fixture'

// Its server never noticed the app's link drop, so its program there kept running; the app then
// restarted, before or after the server was back, and remembers nothing of the stop it could not
// confirm.
it.each(['during the outage', 'once the server is back'] as const)(
  'a conversation stopped while out of reach puts away its program there before reopening after a restart %s',
  async (when) => {
    const f = await stoppedWhileOutOfReach(true)
    await f.app.recordOpenForQuit()
    await f.app.closeAll()
    if (when === 'once the server is back') f.made.nextLink()
    const app = f.made.host(false, { closeDrainTimeoutMs: 200 })
    if (when === 'during the outage') f.made.nextLink()
    const sink = new RecordingSink('fictional-window-after-the-restart')
    try {
      expect(f.exits[0]!.isConfirmed).toBe(false)
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: f.id, text: 'After.' })
      await vi.waitFor(() => expect(f.turns()).toHaveLength(2), { timeout: 3_000 })
      await vi.waitFor(() => expect(f.made.world.store.theOpenTurn(f.id)).toBeNull())
      // One program on its transcript at a time: the first one ended before the second began.
      expect(f.steps).toEqual(['program 1 runs', 'program 1 exits', 'program 2 runs'])
      expect(f.made.turns.running()).toBeLessThanOrEqual(1)
    } finally {
      for (const exit of f.exits) exit.confirm()
      await app.recordOpenForQuit()
      await app.closeAll()
      await f.done()
    }
  },
  30_000,
)
