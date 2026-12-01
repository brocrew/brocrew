import { afterEach, expect, it, vi } from 'vitest'
import { cleanupLifecycleFixtures, deferred } from './plugin-lifecycle-fixtures'
import { closes, connected, lease, request, stoppingLive } from './helpers/plugin-agent-bridge'

afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
})

it('stops an older plugin host after the last app leaves, proving its old calls ended', async () => {
  const f = await stoppingLive(new Promise<void>(() => {}))
  const owner = lease()
  const req = request(f.local.sink.workspaceId)
  expect(await f.bridge.routes(owner, req)).toHaveLength(1)
  f.revokeLease(owner)
  await f.controller.detach(f.person)
  f.bridge.lastLeaseGone()
  await vi.waitFor(() => expect(f.stop).toHaveBeenCalledOnce())
  expect(f.starts()).toBe(1)
  f.readmitLease()
  await f.controller.attach(f.local.sink)
  await vi.waitFor(() => expect(f.starts()).toBe(2))
})

it('keeps a receipt-capable plugin host after the last app leaves', async () => {
  const f = await stoppingLive(new Promise<void>(() => {}))
  const original = await f.binding()
  const capable = { ...original, completionReceipts: true }
  f.binding.mockResolvedValueOnce(capable)
  const owner = lease()
  const req = request(f.local.sink.workspaceId)
  expect(await f.bridge.routes(owner, req)).toHaveLength(1)
  f.revokeLease(owner)
  await f.controller.detach(f.person)
  f.bridge.lastLeaseGone()
  await new Promise((resolve) => setImmediate(resolve))
  expect(f.stop).not.toHaveBeenCalled()
  expect(f.starts()).toBe(1)
})

it('stops a retained host when its cancelled call cannot provide a receipt after the last app leaves', async () => {
  const f = await stoppingLive(new Promise<void>(() => {}))
  const original = await f.binding()
  const entered = deferred<void>()
  let unreachable = false
  let receiptUnreachable!: () => void
  f.binding.mockResolvedValueOnce({
    ...original,
    completionReceipts: true,
    server: {
      ...original.server,
      hasUnreachableReceipt: () => unreachable,
      tool(_request, _signal, _progress, onUnreachableReceipt) {
        receiptUnreachable = onUnreachableReceipt!
        entered.resolve()
        return {
          result: new Promise<never>(() => {}),
          quiescent: new Promise<void>(() => {}),
          cancel() {},
        }
      },
    },
  })
  const owner = lease()
  const [route] = await f.bridge.routes(owner, request(f.local.sink.workspaceId))
  const client = await connected(route!)
  const pending = client.callTool({ name: 'echo', arguments: {} })
  void pending.catch(() => undefined)
  await entered.promise
  f.revokeLease(owner)
  await f.controller.detach(f.person)
  f.bridge.lastLeaseGone()
  await new Promise((resolve) => setImmediate(resolve))
  expect(f.stop).not.toHaveBeenCalled()
  unreachable = true
  receiptUnreachable()
  await vi.waitFor(() => expect(f.stop).toHaveBeenCalledOnce())
  await pending.catch(() => undefined)
  f.readmitLease()
  const next = await f.controller.attach(f.local.sink)
  await vi.waitFor(() => expect(f.starts()).toBe(2))
  await f.controller.detach(next)
})

it('stops a receipt-capable host at the last lease when a receipt was already unreachable', async () => {
  const f = await stoppingLive(new Promise<void>(() => {}))
  const original = await f.binding()
  f.binding.mockResolvedValueOnce({
    ...original,
    completionReceipts: true,
    server: { ...original.server, hasUnreachableReceipt: () => true },
  })
  const owner = lease()
  expect(await f.bridge.routes(owner, request(f.local.sink.workspaceId))).toHaveLength(1)
  f.revokeLease(owner)
  await f.controller.detach(f.person)
  f.bridge.lastLeaseGone()
  await vi.waitFor(() => expect(f.stop).toHaveBeenCalledOnce())
})

it('clears an unproved old call by exact host stop and starts normally on reopen', async () => {
  const f = await stoppingLive(new Promise<void>(() => {}))
  const original = await f.binding()
  const entered = deferred<void>()
  f.binding.mockResolvedValueOnce({
    ...original,
    server: {
      ...original.server,
      tool() {
        entered.resolve()
        return {
          result: new Promise<never>(() => {}),
          quiescent: new Promise<void>(() => {}),
          cancel() {},
        }
      },
    },
  })
  const owner = lease()
  const req = request(f.local.sink.workspaceId)
  const [route] = await f.bridge.routes(owner, req)
  const client = await connected(route!)
  const pending = client.callTool({ name: 'echo', arguments: {} })
  void pending.catch(() => undefined)
  await entered.promise
  f.revokeLease(owner)
  await f.controller.detach(f.person)
  f.bridge.lastLeaseGone()
  await pending.catch(() => undefined)
  await vi.waitFor(() => expect(f.stop).toHaveBeenCalledOnce())
  expect(f.starts()).toBe(1)
  f.readmitLease()
  const next = await f.controller.attach(f.local.sink)
  await vi.waitFor(() => expect(f.starts()).toBe(2))
  await f.controller.detach(next)
})
