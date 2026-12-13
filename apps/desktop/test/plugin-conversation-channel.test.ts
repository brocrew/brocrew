import { afterEach, expect, it, vi } from 'vitest'
import { fixture, projection, cleanupLifecycleFixtures } from './plugin-lifecycle-fixtures'
import { servePersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'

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
    clients.push(client)
    close.push(() => client.close())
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
  await clients[1]!.close()
  await expect(bridge.sendMessage('fictional-plugin', message)).rejects.toThrow('not connected')
})
