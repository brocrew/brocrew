import { afterEach, expect, it, vi } from 'vitest'
import { fixture, projection, cleanupLifecycleFixtures } from './plugin-lifecycle-fixtures'
import {
  servePersonPluginControl,
  connectPersonPluginControl,
} from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { ConsumerCommand } from '../src/main/plugins/lifecycle/person-control'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { RecordingSink } from './lib/host-fixture'

const scratch = hostsOverAScratchDatabase('plugin-lost-reply-', { synthetic: true })

const close: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const finish of close.splice(0).reverse()) await finish()
  await cleanupLifecycleFixtures()
})

it('carries a plugin message back to its workspace over the existing app connection', async () => {
  const f = await fixture()
  close.push(() => f.controller.drain())
  const connected = vi.fn()
  const bridge = await servePersonPluginControl({
    root: f.root,
    key: 'e'.repeat(64),
    controller: f.controller,
    read: async () => null,
    workspaceConnected: connected,
  })
  close.push(() => bridge.close())
  const first = projection().sink
  const second = projection().sink
  const received = [
    vi.fn(async () => ({ accepted: true as const })),
    vi.fn(async () => ({ accepted: true as const })),
  ]
  const clients = []
  for (const [index, sink] of [first, second].entries()) {
    const client = await connectPluginSettings({
      path: bridge.path,
      personKey: 'e'.repeat(64),
      root: f.root,
      target: f.opts.target,
      catalogue: f.opts.catalogue,
      projection: sink,
      propose: () => {},
      message: received[index]!,
    })
    const disconnect = () => client.close()
    clients.push(disconnect)
    close.push(disconnect)
  }
  const message = {
    workspace: second.workspaceId,
    conversation: 'sess_fictional',
    label: 'Fictional',
    id: 'event',
    text: 'Hello',
  }
  await expect(bridge.sendMessage('fictional-plugin', message)).resolves.toEqual({ accepted: true })
  expect(received[0]).not.toHaveBeenCalled()
  expect(received[1]).toHaveBeenCalledWith('fictional-plugin', message)
  expect(connected).toHaveBeenCalledWith(second.workspaceId)
  const disconnectSecond = clients[1]!
  close.splice(close.indexOf(disconnectSecond), 1)
  await disconnectSecond()
  await expect(bridge.sendMessage('fictional-plugin', message)).rejects.toThrow('not connected')
})

it('replays a lost app acceptance reply as the same recorded conversation message', async () => {
  const host = scratch.host()
  const { sessionId } = await host.createSession(
    { provider: 'claude', approvalMode: 'auto' },
    new RecordingSink('webContents:1'),
  )
  const f = await fixture()
  close.push(() => f.controller.drain())
  const bridge = await servePersonPluginControl({
    root: f.root,
    key: 'e'.repeat(64),
    controller: f.controller,
    read: async () => null,
  })
  close.push(() => bridge.close())
  const workspace = projection().sink.workspaceId
  let detached!: () => void
  const gone = new Promise<void>((resolve) => {
    detached = resolve
  })
  const detach = f.controller.detach.bind(f.controller)
  vi.spyOn(f.controller, 'detach').mockImplementation(async (handle) => {
    await detach(handle)
    detached()
  })
  const first = await connectPersonPluginControl({
    path: bridge.path,
    key: 'e'.repeat(64),
    async handle(input) {
      const request = ConsumerCommand.parse(input)
      if (request.kind !== 'conversation-message') return true
      const receipt = await host.messageFromPlugin(request.pluginId, request.message)
      first.close()
      return receipt
    },
  })
  close.push(async () => {
    first.close()
  })
  await first.call({ kind: 'attach', workspaceId: workspace })
  const message = {
    workspace,
    conversation: sessionId,
    label: 'Fictional',
    id: 'stable-event',
    text: 'Accepted before the reply was lost',
  }
  await expect(bridge.sendMessage('fictional-plugin', message)).rejects.toThrow()
  await gone
  const second = await connectPersonPluginControl({
    path: bridge.path,
    key: 'e'.repeat(64),
    async handle(input) {
      const request = ConsumerCommand.parse(input)
      return request.kind === 'conversation-message'
        ? host.messageFromPlugin(request.pluginId, request.message)
        : true
    },
  })
  close.push(async () => {
    second.close()
  })
  await second.call({ kind: 'attach', workspaceId: workspace })
  await expect(bridge.sendMessage('fictional-plugin', message)).resolves.toEqual({ accepted: true })
  expect(
    scratch.store
      .events(sessionId)
      .filter(
        (one) =>
          one.event.type === 'message_queued' &&
          one.event.text.includes('Accepted before the reply was lost'),
      ),
  ).toHaveLength(1)
})
