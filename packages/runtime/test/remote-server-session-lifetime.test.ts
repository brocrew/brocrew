import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentToolset } from '../src/agent-tools'
import { offerTools } from '../src/remote/tools'
import { turnOperations } from '../src/remote/server'
import { createRemoteRuntime } from '../src/remote/runtime'
import type { RemoteEvent } from '../src/remote/state'
import type { StartOptions } from '../src/runtime'
import { FakeLaunchGate, FakeRuntime } from './fake-runtime'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

function peer(turns: ReturnType<typeof turnOperations>) {
  const toServer = new PassThrough()
  const toClient = new PassThrough()
  const client = new RemoteLink(toClient, toServer)
  const server = new RemoteLink(toServer, toClient)
  turns.bind(server)
  const events: RemoteEvent[] = []
  client.handle('event:session', (event) => events.push(event as RemoteEvent))
  const close = () => {
    client.close()
    server.close()
  }
  cleanups.push(close)
  return { client, server, events, close }
}

function fixture() {
  const runtime = new FakeRuntime('codex')
  const start = vi.spyOn(runtime, 'start')
  const turns = turnOperations({ runtimeFor: () => runtime })
  return { turns, start, first: peer(turns) }
}

const key = 'session'
async function launch(
  client: RemoteLink,
  tools?: ReturnType<typeof offerTools>['offered'],
  options: Partial<StartOptions> = {},
) {
  await client.ask('turn.start', {
    key,
    provider: 'codex',
    options: { cwd: '/fictional-work', providerHome: '/fictional-home', ...options },
    tools,
  })
}

const status = (client: RemoteLink) => client.ask('turn.status', { key })
const send = (client: RemoteLink, text: string) =>
  client.ask('turn.call', { key, method: 'send', args: [text, undefined, 'accepted'] })

it('checks a live detached session without resending and retains its finished status', async () => {
  const { turns, start, first } = fixture()
  await launch(first.client)
  const handle = await start.mock.results[0]!.value
  const sent = vi.spyOn(handle, 'send')
  handle.holdNextTurn()
  await send(first.client, 'hold this')
  first.close()

  const next = peer(turns)
  expect(await status(next.client)).toMatchObject({ status: 'working' })
  expect(turns.running()).toBe(1)
  expect(sent).toHaveBeenCalledTimes(1)
  await handle.interrupt()
  await vi.waitFor(async () =>
    expect(await status(next.client)).toMatchObject({
      status: 'finished',
      ending: { type: 'turn', state: 'interrupted' },
    }),
  )
  expect(sent).toHaveBeenCalledTimes(1)
  expect(next.events).toEqual([])
  expect(
    await status(peer(turnOperations({ runtimeFor: () => new FakeRuntime() })).client),
  ).toEqual({
    status: 'gone',
  })
  await handle.close()
})

it('reports an in-flight launch as working after its reply link drops', async () => {
  const gate = new FakeLaunchGate()
  cleanups.push(() => gate.release())
  const runtime = new FakeRuntime('codex', { gate })
  const turns = turnOperations({ runtimeFor: () => runtime })
  const first = peer(turns)
  const interrupted = expect(launch(first.client)).rejects.toThrow()
  await vi.waitFor(() => expect(gate.held).toBe(1))
  first.close()
  await interrupted

  const next = peer(turns)
  expect(await status(next.client)).toEqual({ status: 'working' })
  expect(turns.running()).toBe(1)
  gate.release()
  await vi.waitFor(async () =>
    expect(await status(next.client)).toMatchObject({ status: 'finished' }),
  )
  expect(gate.arrived).toBe(1)
  await next.client.ask('turn.reconnect', { key })
  await next.client.ask('turn.call', { key, method: 'close', args: [] })
})

it('returns the answer of a finished turn even if its client is gone', async () => {
  const { turns, start, first } = fixture()
  await launch(first.client, undefined, { approvalMode: 'auto' })
  const handle = await start.mock.results[0]!.value
  const accepted = send(first.client, 'kept answer')
  await accepted
  first.close()
  const next = peer(turns)
  await vi.waitFor(async () =>
    expect(await status(next.client)).toMatchObject({
      status: 'finished',
      answer: { type: 'assistant_message', text: 'echo: kept answer' },
      ending: { type: 'turn', state: 'completed' },
    }),
  )
  expect(next.events).toEqual([])
  await next.client.ask('turn.reconnect', { key })
  await next.client.ask('turn.call', { key, method: 'close', args: [] })
  expect(await status(next.client)).toEqual({ status: 'gone' })
  expect(handle.origins).toEqual([undefined])
})

it('interrupts a detached approval on reconnect without granting it', async () => {
  const { turns, start, first } = fixture()
  await launch(first.client, undefined, { approvalMode: 'ask' })
  const handle = await start.mock.results[0]!.value
  const answered = vi.spyOn(handle, 'respondPermission')
  handle.holdNextTurn()
  await send(first.client, 'wait for the person')
  const permission = handle.simulatePermission('approval', {
    action: 'Fictional command',
    detail: 'No action will be executed.',
    availableDecisions: ['allow', 'deny', 'cancel'],
  })
  await vi.waitFor(() =>
    expect(first.events.some((packet) => packet.event?.type === 'permission_request')).toBe(true),
  )
  first.close()

  const next = peer(turns)
  expect(await status(next.client)).toMatchObject({ status: 'working' })
  await next.client.ask('turn.reconnect', { key })
  await vi.waitFor(async () =>
    expect(await status(next.client)).toMatchObject({
      status: 'finished',
      ending: { type: 'turn', state: 'interrupted' },
    }),
  )
  expect(await permission).toMatchObject({ outcome: 'deny' })
  expect(answered).not.toHaveBeenCalled()
  await expect(
    next.client.ask('turn.call', {
      key,
      method: 'respondPermission',
      args: ['approval', { outcome: 'allow' }],
    }),
  ).rejects.toThrow()
  await handle.close()
})

it('settles a tool call from a dropped link and sends a new call through the new link', async () => {
  const { turns, start, first } = fixture()
  const callback = vi.fn<AgentToolset['tools'][number]['call']>()
  callback.mockImplementationOnce(() => new Promise(() => {}))
  callback.mockResolvedValue({ text: 'the new call completed' })
  const offered: AgentToolset = {
    server: 'brobot',
    tools: [
      {
        name: 'read',
        description: 'Read fictional data.',
        input: { path: z.string() },
        beyondItsRails: 'nothing-its-rails-do-not-cover',
        call: callback,
      },
    ],
  }
  await launch(first.client, offerTools(first.client, key, offered).offered)
  const tool = start.mock.calls[0]![0].agentTools!.tools[0]!
  const outstanding = tool.call({ path: 'old' })
  const interrupted = expect(outstanding).resolves.toMatchObject({ text: /interrupted/i })
  await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1))
  first.close()
  await interrupted
  expect(await tool.call({ path: 'away' })).toMatchObject({ text: /interrupted/i })

  const next = peer(turns)
  offerTools(next.client, key, offered)
  await next.client.ask('turn.reconnect', { key })
  await expect(tool.call({ path: 'new' })).resolves.toEqual({ text: 'the new call completed' })
  expect(callback.mock.calls).toEqual([[{ path: 'old' }], [{ path: 'new' }]])
  await (await start.mock.results[0]!.value).close()
})

it.each([
  { scenario: 'app quit', reason: 'app-quit', running: 1 },
  { scenario: 'explicit close', reason: undefined, running: 0 },
] as const)('handles a running server turn on $scenario', async ({ reason, running }) => {
  const { turns, start, first } = fixture()
  const session = await createRemoteRuntime('codex', first.client).start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
  })
  const handle = await start.mock.results[0]!.value
  try {
    handle.holdNextTurn()
    await session.send('Keep working on the server')
    expect(turns.running()).toBe(1)

    await session.close(reason)

    expect(turns.running()).toBe(running)
    if (reason === 'app-quit') {
      await expect(status(first.client)).rejects.toThrow('The server link was interrupted.')
    } else {
      await expect(status(first.client)).resolves.toEqual({ status: 'gone' })
    }
  } finally {
    await handle.close()
  }
})
