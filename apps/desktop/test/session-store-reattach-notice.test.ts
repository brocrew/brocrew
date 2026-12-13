import { expect, it, vi } from 'vitest'
import type { SessionLivenessMessage } from '../src/shared/runtime-ipc'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { ended, fakeBridge } from './lib/session-store-double'

it.each([false, true])(
  'only a reattachment notice claims a recorded view (notice: %s)',
  async (reattached) => {
    const bridge = fakeBridge()
    let receive: ((message: SessionLivenessMessage) => void) | undefined
    bridge.onLiveness = (listener) => {
      receive = listener
      return () => {
        receive = undefined
      }
    }
    const id = 'recorded-conversation'
    bridge.__history.set(id, [{ ordinal: 0, at: 1_700_000_000_000, event: ended }])
    const store = createSessionStore(bridge)
    try {
      await store.look(id)
      expect(store.get(id)?.phase).toBe('recorded')
      const look = vi.spyOn(bridge, 'look')
      receive!({
        sessionId: id,
        liveness: { state: 'live', since: 0, providerBlockStatus: 'current', providerBlock: null },
        ...(reattached ? { serverReattached: true as const } : {}),
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(look).toHaveBeenCalledTimes(reattached ? 1 : 0)
      if (reattached) expect(look).toHaveBeenCalledWith({ sessionId: id, claim: true })
    } finally {
      store.dispose()
    }
  },
)
