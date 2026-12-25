import { createServer, request, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { A_ROUTE, create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

afterEach(() => {
  vi.restoreAllMocks()
})

/** A plugin whose answers wait until they are let go; it counts its calls and those cut off. */
async function aSlowPlugin() {
  const held: ServerResponse[] = []
  const seen = { calls: 0, cut: 0 }
  const server = createServer((asked, reply) => {
    seen.calls += 1
    asked.resume()
    reply.on('close', () => {
      if (!reply.writableFinished) seen.cut += 1
    })
    held.push(reply)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    seen,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    answer: () => {
      for (const reply of held.splice(0)) reply.end('{"the":"answer"}')
    },
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

const calls = (url: string, bearer: string) =>
  new Promise<string>((resolve, reject) => {
    const asking = request(
      url,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      },
      (reply) => {
        let said = ''
        reply.setEncoding('utf8')
        reply.on('data', (part) => (said += part))
        reply.on('end', () => resolve(`${reply.statusCode} ${said}`))
        reply.on('error', reject)
      },
    )
    asking.on('error', reject)
    asking.end('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"slow"}}')
  })

it.each(['codex', 'claude'] as const)(
  'a call a %s agent waits for goes on while nothing can be saved, and once there is room',
  async (provider) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const plugin = await aSlowPlugin()
    const f = fixture('normal', [{ ...A_ROUTE, url: plugin.url }], undefined, provider)
    const app = f.host()
    const sink = new RecordingSink('webContents:1')
    try {
      const id = await create(app, sink, f.connection.id, undefined, provider)
      const handle = (await f.start.mock.results.at(-1)!.value) as FakeSessionHandle
      handle.holdNextTurn()
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Work.' })
      await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).not.toBeNull())
      const route = f.start.mock.calls.at(-1)![0].managedPluginMcp![0]!
      const answer = calls(route.via!, route.capability)
      await vi.waitFor(() => expect(plugin.seen.calls).toBe(1))
      const full = vi.spyOn(f.world.store, 'append').mockImplementation(() => {
        throw Object.assign(new Error('Fictional: the disk is full.'), { code: 'SQLITE_FULL' })
      })
      handle['push']({ type: 'tool_call', id: '1', name: 'Bash', summary: 'step 1' })
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      const look = async () => {
        await app.recheckDisconnectedServers()
        // A call that is cut ends at once: long enough to see it.
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(plugin.seen).toEqual({ calls: 1, cut: 0 })
        expect(f.pluginsLetGo).not.toHaveBeenCalled()
      }
      await look()
      await look()
      full.mockRestore()
      await look()
      await vi.waitFor(() =>
        expect(f.world.store.events(id).some(({ event }) => event.type === 'tool_call')).toBe(true),
      )
      expect(f.meetings.map(({ keepsCalls }) => keepsCalls)).toEqual([true, true, true])
      plugin.answer()
      expect(await answer).toBe('200 {"the":"answer"}')
      // Its plugins stay until the conversation is met on another link, which brings them anew.
      f.nextLink()
      await vi.waitFor(async () => {
        await app.recheckDisconnectedServers()
        expect(f.pluginsLetGo).toHaveBeenCalledOnce()
      })
    } finally {
      plugin.close()
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      await f.world.cleanUp()
    }
  },
)
