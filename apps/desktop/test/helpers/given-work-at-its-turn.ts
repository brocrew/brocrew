import { expect, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { SessionMachine } from '../../../../packages/runtime/src/internal/session-machine'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import type { WorkReconciler } from '../../src/main/runtime/work-reconciliation'
import { aServiceWorld } from './a-service-world'

/** One agent has given another work, and the turn for it is running. */
export async function givenWorkAtItsTurn(provider: Provider) {
  const world = aServiceWorld()
  let release!: () => void
  world.turnsWait = new Promise<void>((resolve) => {
    release = resolve
  })
  world.anAgent('giver', 'normal')
  world.anAgent('helper', 'normal', provider)
  const host = world.aHost()
  const giver = await world.aPersonOpens(host, 'giver')
  const given = await world.gives(host, giver, 'helper')
  if (!given.ok) throw new Error('The fictional give was refused.')
  const handle = world.handleOf('helper')
  await vi.waitFor(() => expect(handle.status()).toBe('working'))
  const machine = (handle as unknown as { machine: SessionMachine }).machine
  return { world, host, giver, given, machine, release }
}

/** One look at a conversation's open work, with what it tells the giver delivered. */
export async function reconcile(host: RuntimeHost, holder: string, giver: string) {
  const lane = host as unknown as {
    workReconciler: WorkReconciler
    deliveryAndWindow: {
      afterWhatArrivedFirst<T>(owner: string, deliver: () => Promise<T>): Promise<T>
    }
  }
  await lane.workReconciler.run(new Set([holder]))
  await lane.deliveryAndWindow.afterWhatArrivedFirst(giver, async () => undefined)
}
