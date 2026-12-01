import { afterEach, expect, it, vi } from 'vitest'
import { cleanupLifecycleFixtures } from './plugin-lifecycle-fixtures'
import { closes, lease, recoveringLive, request } from './helpers/plugin-agent-bridge'

afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
})

it('stops an older plugin host after the last app leaves, proving its old calls ended', async () => {
  const f = await recoveringLive(new Promise<void>(() => {}))
  const owner = lease()
  const req = request(f.local.sink.workspaceId)
  expect(await f.bridge.routes(owner, req)).toHaveLength(1)
  f.revokeLease(owner)
  f.bridge.lastLeaseGone()
  await vi.waitFor(() => expect(f.recover).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(f.starts()).toBe(2))
})

it('keeps a receipt-capable plugin host after the last app leaves', async () => {
  const f = await recoveringLive(new Promise<void>(() => {}))
  const original = await f.binding()
  const capable = { ...original, completionReceipts: true }
  f.binding.mockResolvedValueOnce(capable)
  const owner = lease()
  const req = request(f.local.sink.workspaceId)
  expect(await f.bridge.routes(owner, req)).toHaveLength(1)
  f.revokeLease(owner)
  f.bridge.lastLeaseGone()
  await new Promise((resolve) => setImmediate(resolve))
  expect(f.recover).not.toHaveBeenCalled()
  expect(f.starts()).toBe(1)
})
