import { afterEach, expect, it, vi } from 'vitest'
import { cleanupLifecycleFixtures, deferred, projection } from './plugin-lifecycle-fixtures'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { CALL_RECEIPT_TOOL } from '../../../plugins/shared/call-receipts'
import { heldOperation } from './helpers/held-operation'
import { PluginPackageVault } from '../src/main/plugins/lifecycle/vault'
import { supervisorFixtures } from './plugin-supervisor-fixtures'
import { WorkspacePluginAttachments } from '../src/main/plugins/attachments'
import { pluginWorkspaceIdentity } from '../src/main/plugins/supervisor/client'
import { pluginProviderFixture } from './fixtures/plugin-provider-fixture'
import { closes, connected, lease, live, request } from './helpers/plugin-agent-bridge'

const supervisors = supervisorFixtures()
afterEach(async () => {
  vi.useRealTimers()
  for (const close of closes.splice(0).reverse()) await close()
  await supervisors.cleanup()
  await cleanupLifecycleFixtures()
})

async function running(holdStop = false) {
  let present = true
  const exit = deferred<void>(),
    finishStop = deferred<void>()
  const entered = deferred<void>()
  const stopped = vi.fn(async () => {
    entered.resolve()
    if (holdStop) await finishStop.promise
  })
  const f = await live({
    hasAppLease: () => present,
    firstExit: exit.promise,
    firstStop: stopped,
    restartHost: (id, runId, proof) => f.controller.restartPluginTools(id, runId, proof),
  })
  const [original] = f.controller.agentAttachments(f.local.sink.workspaceId)
  const owner = lease()
  return {
    ...f,
    original: original!,
    owner,
    exit,
    finishStop,
    entered,
    stopped,
    leave() {
      present = false
      f.revokeLease(owner)
      f.bridge.lastLeaseGone()
    },
    returnApp() {
      present = true
    },
  }
}

it('stops an undiscovered legacy run and starts a new run on normal reopen', async () => {
  const f = await running()
  expect(f.binding).not.toHaveBeenCalled()
  await f.controller.detach(f.person)
  f.leave()
  await vi.waitFor(() => expect(f.stopped).toHaveBeenCalledOnce())
  expect(f.starts()).toBe(1)
  f.returnApp()
  await f.controller.attach(f.local.sink)
  expect(f.controller.agentAttachments(f.local.sink.workspaceId)[0]?.runId).not.toBe(
    f.original.runId,
  )
  expect(f.starts()).toBe(2)
})

it.each(['late exit', 'late stop'] as const)(
  'finishes a timed-out idle stop on %s without restarting at zero leases',
  async (proof) => {
    const f = await running(true)
    await f.bridge.routes(f.owner, request(f.local.sink.workspaceId))
    await f.controller.detach(f.person)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      f.leave()
      await f.entered.promise
      await vi.advanceTimersByTimeAsync(20_001)
      expect(f.starts()).toBe(1)
      expect(f.controller.shutdownBlockers()).toContain('chrome has not proven its cleanup')
      if (proof === 'late exit') f.exit.resolve()
      else f.finishStop.resolve()
      await vi.waitFor(() => expect(f.controller.shutdownBlockers()).toEqual([]))
      expect(f.starts()).toBe(1)
      f.returnApp()
      await f.controller.attach(f.local.sink)
      expect(f.starts()).toBe(2)
      expect(f.controller.agentAttachments(f.local.sink.workspaceId)).toHaveLength(1)
    } finally {
      f.exit.resolve()
      f.finishStop.resolve()
      vi.useRealTimers()
    }
  },
)

it.each(['reopen', 'drain'] as const)(
  'applies late exact exit to the current %s after a fallback timeout',
  async (action) => {
    const f = await running(true)
    await f.controller.detach(f.person)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      f.leave()
      await f.entered.promise
      await vi.advanceTimersByTimeAsync(20_001)
      let drain: Promise<void> | undefined
      if (action === 'reopen') {
        f.returnApp()
        await f.controller.attach(f.local.sink)
      } else drain = f.controller.drain()
      expect(f.starts()).toBe(1)
      f.exit.resolve()
      f.finishStop.resolve()
      await drain
      await vi.waitFor(() => expect(f.controller.shutdownBlockers()).toEqual([]))
      expect(f.starts()).toBe(action === 'reopen' ? 2 : 1)
      if (action === 'reopen')
        expect(f.controller.agentAttachments(f.local.sink.workspaceId)).toHaveLength(1)
    } finally {
      f.exit.resolve()
      f.finishStop.resolve()
      vi.useRealTimers()
    }
  },
)

it('preserves the same host when a real lease returns while its idle stop is queued', async () => {
  const ipc = await supervisors.fixture()
  const owner = await ipc.start({ idleGraceMs: 600_000 })
  const app = await ipc.attach()
  const stop = vi.fn(async () => {})
  const f = await live({ owner, hasAppLease: () => owner.hasLeases(), firstStop: stop })
  owner.bindAgentBridge(f.bridge)
  const workspace = pluginWorkspaceIdentity(ipc.workspaceRoot)
  await new WorkspacePluginAttachments(app, workspace).agent([]).read()
  const original = f.controller.agentAttachments(workspace)[0]!
  const wait = heldOperation()
  const load = PluginPackageVault.prototype.load
  const held = vi
    .spyOn(PluginPackageVault.prototype, 'load')
    .mockImplementationOnce(async function (this: PluginPackageVault, ...args) {
      await wait.hold()
      return load.apply(this, args)
    })
  const attaching = f.controller.attach(projection().sink)
  try {
    await wait.arrived
    await app.close()
    expect(owner.hasLeases()).toBe(false)
    await ipc.attach()
    expect(owner.hasLeases()).toBe(true)
    wait.release()
    await attaching
    const next = projection().sink
    await f.controller.attach(next)
    expect(stop).not.toHaveBeenCalled()
    expect(f.controller.agentAttachments(next.workspaceId)[0]?.runId).toBe(original.runId)
  } finally {
    wait.release()
    held.mockRestore()
    await attaching
  }
})

it('finishes an existing restart as a stop when its last lease leaves during physical exit', async () => {
  const f = await running(true)
  await f.bridge.routes(f.owner, request(f.local.sink.workspaceId))
  const repairing = f.bridge.restartPlugin('chrome')
  await f.entered.promise
  f.leave()
  f.finishStop.resolve()
  await repairing
  expect(f.stopped).toHaveBeenCalledOnce()
  expect(f.starts()).toBe(1)
  expect(f.controller.shutdownBlockers()).toEqual([])
  f.returnApp()
  await f.controller.attach(projection().sink)
  expect(f.starts()).toBe(2)
})

it.each(['idle', 'rejoined'] as const)(
  'settles lost managed MCP receipt replies with the host %s',
  async (state) => {
    const ipc = await supervisors.fixture()
    const owner = await ipc.start({ idleGraceMs: 600_000 })
    let app = await ipc.attach()
    const stopped = vi.fn(async () => {})
    const f = await live({ owner, hasAppLease: () => owner.hasLeases(), firstStop: stopped })
    owner.bindAgentBridge(f.bridge)
    const workspaceId = pluginWorkspaceIdentity(ipc.workspaceRoot)
    const routeForApp = async () => {
      const source = new WorkspacePluginAttachments(app, workspaceId).agent([])
      const routes = await source.read()
      return routes.servers[0]!
    }
    const remote = await pluginProviderFixture({ completionReceipts: true })
    closes.push(remote.close)
    const binding = await f.binding()
    f.binding.mockResolvedValueOnce({ ...binding, completionReceipts: true, server: remote.server })
    const client = await connected(await routeForApp())
    const original = f.controller.agentAttachments(workspaceId)[0]!
    const answered = deferred<void>(),
      deliver = deferred<void>()
    const realCall = Client.prototype.callTool
    let lookups = 0
    const call = vi.spyOn(Client.prototype, 'callTool').mockImplementation(async function (
      this: Client,
      ...args
    ) {
      const reply = await realCall.apply(this, args)
      if (args[0].name === CALL_RECEIPT_TOOL && ++lookups <= 2) {
        answered.resolve()
        await deliver.promise
        throw new Error('fixture lost receipt response')
      }
      return reply
    })
    try {
      remote.reply('cancelled-wait')
      const pending = client
        .callTool({ name: 'echo', arguments: { profile: 'fern' } })
        .catch(() => undefined)
      await vi.waitFor(() => expect(remote.seen).toHaveLength(1))
      await f.controller.detach(f.person)
      await app.close()
      expect(owner.hasLeases()).toBe(false)
      await answered.promise
      expect(stopped).not.toHaveBeenCalled()
      if (state === 'rejoined') app = await ipc.attach()
      deliver.resolve()
      await pending
      if (state === 'idle') {
        await vi.waitFor(() => expect(stopped).toHaveBeenCalledOnce())
        expect(f.starts()).toBe(1)
      } else {
        await vi.waitFor(() => expect(remote.server.hasUnreachableReceipt?.()).toBe(true))
        remote.reply('normal')
        const reopened = await connected(await routeForApp())
        const result = await reopened.callTool({ name: 'echo', arguments: { profile: 'fern' } })
        expect(result.isError).toBeFalsy()
        await vi.waitFor(() => expect(lookups).toBe(3))
        expect(stopped).not.toHaveBeenCalled()
        expect(f.controller.agentAttachments(workspaceId)[0]?.runId).toBe(original.runId)
      }
    } finally {
      deliver.resolve()
      call.mockRestore()
    }
  },
)

it('keeps the replacement run when an idle fallback was queued for its predecessor', async () => {
  const f = await running(true)
  await f.bridge.routes(f.owner, request(f.local.sink.workspaceId))
  const repair = f.bridge.restartPlugin('chrome')
  await f.entered.promise
  f.leave()
  f.returnApp()
  f.finishStop.resolve()
  await repair
  const sink = projection().sink
  await f.controller.attach(sink)
  expect(f.stopped).toHaveBeenCalledOnce()
  expect(f.events).not.toContain('stop')
  expect(f.starts()).toBe(2)
  const replacement = f.controller.agentAttachments(sink.workspaceId)[0]!
  expect(replacement.runId).not.toBe(f.original.runId)
})

it('ignores a prior run’s late fallback even with no lease to protect the replacement', async () => {
  const hasAppLease = vi.fn(() => true)
  const f = await live({ hasAppLease })
  const [old] = f.controller.agentAttachments(f.local.sink.workspaceId)
  await f.controller.restartPluginTools('chrome', old!.runId, () => {})
  const [current] = f.controller.agentAttachments(f.local.sink.workspaceId)
  expect(current!.runId).not.toBe(old!.runId)
  hasAppLease.mockReturnValue(false)
  f.controller.toolHosts.stopIdlePluginTools('chrome', old!.runId)
  const next = projection().sink
  await f.controller.attach(next)
  expect(f.controller.agentAttachments(next.workspaceId)[0]?.runId).toBe(current!.runId)
  expect(f.events.filter((event) => event === 'stop')).toHaveLength(1)
})
