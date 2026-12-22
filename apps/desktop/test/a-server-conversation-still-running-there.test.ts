import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'

// Its server never noticed the app's link drop, so its program there kept running.
it('puts away the program still running on the server, and waits for its exit, before the conversation reopens', async () => {
  const f = await stoppedWhileOutOfReach(true)
  const checkAgain = () =>
    executeRuntimeCommand(f.app, f.sink, {
      kind: 'look',
      sessionId: f.id,
      checkStatus: true,
    }).catch((error: unknown) => error)
  try {
    expect(f.exits[0]!.isConfirmed).toBe(false)

    // Still out of reach: nothing is put away and nothing reopens.
    await checkAgain()
    expect(f.exits[0]!.isConfirmed).toBe(false)
    expect(f.made.resume).not.toHaveBeenCalled()

    f.made.nextLink()
    await checkAgain()
    await f.send('After.')
    await vi.waitFor(() => expect(f.turns()).toHaveLength(2), { timeout: 3_000 })
    await vi.waitFor(() => expect(f.made.world.store.theOpenTurn(f.id)).toBeNull())
    expect(f.steps).toEqual(['program 1 runs', 'program 1 exits', 'program 2 runs'])
    expect(f.made.start).toHaveBeenCalledOnce()
    expect(f.made.resume).toHaveBeenCalledOnce()
    expect(f.made.turns.running()).toBeLessThanOrEqual(1)
  } finally {
    await f.done()
  }
}, 30_000)
