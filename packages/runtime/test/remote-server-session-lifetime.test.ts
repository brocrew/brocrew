import { Server } from 'node:net'
import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentToolAnswer, AgentToolset } from '../src/agent-tools'
import { offerTools } from '../src/remote/tools'
import { turnOperations } from '../src/remote/server'
import { createRemoteRuntime } from '../src/remote/runtime'
import { RemoteSessionDisconnected } from '../src/remote/errors'
import type { RemoteEvent } from '../src/remote/state'
import { ResumeError, type StartOptions } from '../src/runtime'
import type { ManagedPluginMcpServer } from '../src/managed-plugin-mcp'
import { withManagedPluginAttachments } from '../src/managed-plugin-session'
import { FakeLaunchGate, FakeProcessExit, FakeRuntime } from './fake-runtime'

const cleanups: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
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
  return { client, server, events, close, toClient }
}

function fixture(runtime = new FakeRuntime('codex')) {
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

it.each([false, true])(
  'has its tool proxy listening from the moment its link is bound (on the app’s machine: %s)',
  (onTheAppsMachine) => {
    const listen = vi.spyOn(Server.prototype, 'listen')
    cleanups.push(() => listen.mockRestore())
    peer(turnOperations({ runtimeFor: () => new FakeRuntime('codex'), onTheAppsMachine }))
    expect(listen.mock.calls.map((call) => call.slice(0, 2))).toEqual([[0, '127.0.0.1']])
  },
)

it.each([false, true])(
  'waits for a BroCrew tool answer past two minutes (on the app’s machine: %s)',
  async (onTheAppsMachine) => {
    const runtime = new FakeRuntime('codex')
    const start = vi.spyOn(runtime, 'start')
    const first = peer(turnOperations({ runtimeFor: () => runtime, onTheAppsMachine }))
    let entered!: () => void
    const called = new Promise<void>((resolve) => {
      entered = resolve
    })
    let answer!: (value: AgentToolAnswer) => void
    const result = new Promise<AgentToolAnswer>((resolve) => {
      answer = resolve
    })
    const offered: AgentToolset = {
      server: 'brobot',
      tools: [
        {
          name: 'read',
          description: 'Read fictional data.',
          input: {},
          call: () => {
            entered()
            return result
          },
        },
      ],
    }
    await launch(first.client, offerTools(first.client, key, offered).offered)
    const tool = start.mock.calls[0]![0].agentTools!.tools[0]!
    const handle = await start.mock.results[0]!.value
    try {
      vi.useFakeTimers()
      const response = tool.call({})
      const settled = vi.fn()
      response.then(settled, settled)
      await called
      await vi.advanceTimersByTimeAsync(120_001)
      expect(settled).not.toHaveBeenCalled()
      answer({ text: 'the tool answered' })
      await expect(response).resolves.toEqual({ text: 'the tool answered' })
    } finally {
      vi.useRealTimers()
      answer({ text: 'finished' })
      await handle.close()
    }
  },
)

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
  const reconnect = await next.client.ask('turn.reconnect', { key })
  expect(reconnect).toHaveProperty('released')
  expect(reconnect).not.toHaveProperty('state')
})

it.each(['idle', 'finished before quit', 'finished after quit'] as const)(
  'releases the provider handle and retains its snapshot when %s',
  async (timing) => {
    const { turns, start, first } = fixture()
    const session = await createRemoteRuntime('codex', first.client).start({
      cwd: '/fictional-work',
      providerHome: '/fictional-home',
      approvalMode: 'auto',
    })
    const handle = await start.mock.results[0]!.value
    const closed = vi.spyOn(handle, 'close')
    const ref = handle.ref
    const held = timing === 'finished after quit'
    if (held) handle.holdNextTurn()
    if (timing !== 'idle') await session.send('kept answer')
    if (timing === 'finished before quit') {
      const runtime = createRemoteRuntime('codex', first.client)
      await vi.waitFor(async () =>
        expect(await runtime.checkStatus(session.serverSessionKey)).toMatchObject({
          status: 'finished',
          ending: { state: 'completed' },
        }),
      )
    }

    await session.close('app-quit')
    const next = peer(turns)
    const runtime = createRemoteRuntime('codex', next.client)
    if (held) {
      await expect(runtime.checkStatus(session.serverSessionKey)).resolves.toEqual({
        status: 'working',
      })
      expect(closed).not.toHaveBeenCalled()
      await handle.interrupt()
    }
    const finished = { status: 'finished', ref }
    await vi.waitFor(async () => {
      expect(closed).toHaveBeenCalledOnce()
      await expect(runtime.checkStatus(session.serverSessionKey)).resolves.toMatchObject(finished)
    })
    const snapshot = await runtime.reconnect(session.serverSessionKey, undefined, '/fictional-work')
    expect(snapshot).toMatchObject(finished)
    expect(snapshot.session).toMatchObject({ released: true, ref })
    if (timing === 'finished before quit')
      expect(snapshot).toMatchObject({
        answer: { type: 'assistant_message', text: 'echo: kept answer' },
        ending: { state: 'completed' },
      })
    if (held) expect(snapshot.ending?.state).toBe('interrupted')
    expect(handle.origins).toEqual(timing === 'idle' ? [] : [undefined])
  },
)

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

it.each(['keeps requests open', 'is from before requests were kept'] as const)(
  'an unseen approval, asked about by an app that %s',
  async (app) => {
    const { start, first } = fixture()
    const runtime = createRemoteRuntime('codex', first.client)
    const remote = await runtime.start({
      cwd: '/fictional-work',
      providerHome: '/fictional-home',
      approvalMode: 'ask',
    })
    const handle = await start.mock.results[0]!.value
    const answered = vi.spyOn(handle, 'respondPermission')
    const interrupted = vi.spyOn(handle, 'interrupt')
    const packets: string[] = []
    first.toClient.on('data', (chunk) => packets.push(String(chunk)))
    try {
      handle.holdNextTurn()
      await remote.send('Keep working.')
      remote.dispose()
      const permission = handle.simulatePermission('unseen-after-dispose', {
        action: 'Fictional command',
        detail: 'No action will be executed.',
        availableDecisions: ['allow', 'deny', 'cancel'],
      })
      await vi.waitFor(() =>
        expect(packets.some((packet) => packet.includes('unseen-after-dispose'))).toBe(true),
      )
      const key = remote.serverSessionKey
      if (app === 'keeps requests open') {
        const { open, session } = await runtime.reconnect(key, undefined, '/fictional-work')
        expect(interrupted).not.toHaveBeenCalled()
        expect(open).toMatchObject([{ type: 'permission_request', id: 'unseen-after-dispose' }])
        await session!.respondPermission('unseen-after-dispose', { outcome: 'allow' })
        expect(await permission).toMatchObject({ outcome: 'allow' })
        expect(answered).toHaveBeenCalledOnce()
        expect(await runtime.checkStatus(key)).toMatchObject({ answered: ['unseen-after-dispose'] })
        return
      }
      // It would close the card and leave the provider waiting, so the turn ends instead.
      await first.client.ask('turn.reconnect', { key })
      expect(interrupted).toHaveBeenCalledOnce()
      expect(await permission).toMatchObject({ outcome: 'deny' })
      expect(answered).not.toHaveBeenCalled()
    } finally {
      await handle.interrupt()
      await handle.close()
    }
  },
)

it('hands back an approval that outlasts its turn', async () => {
  const { start, turns, first } = fixture()
  const remote = await createRemoteRuntime('codex', first.client).start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
    approvalMode: 'ask',
  })
  const handle = await start.mock.results[0]!.value
  handle.holdNextTurn()
  await remote.send('Send a helper out.')
  const answered = handle.waitForAPerson()
  const permission = handle.simulatePermission('from-the-helper', {
    action: 'Fictional command',
    detail: 'No action will be executed.',
    availableDecisions: ['allow', 'deny', 'cancel'],
  })
  handle['machine'].completeTurn('completed')
  first.close()
  await new Promise((resolve) => setTimeout(resolve, 20))

  const runtime = createRemoteRuntime('codex', peer(turns).client)
  const { open, session } = await runtime.reconnect(
    remote.serverSessionKey,
    undefined,
    '/fictional-work',
  )
  expect(open).toMatchObject([{ id: 'from-the-helper' }])
  await session!.respondPermission('from-the-helper', { outcome: 'allow' })
  expect(await permission).toMatchObject({ outcome: 'allow' })
  answered()
  await session!.close()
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
        call: callback,
      },
    ],
  }
  await launch(first.client, offerTools(first.client, key, offered).offered)
  const tool = start.mock.calls[0]![0].agentTools!.tools[0]!
  const handle = await start.mock.results[0]!.value
  handle.holdNextTurn()
  await send(first.client, 'Keep working.')
  vi.useFakeTimers()
  const outstanding = tool.call({ path: 'old' })
  const settled = vi.fn()
  outstanding.then(settled, settled)
  await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1))
  await vi.advanceTimersByTimeAsync(120_001)
  expect(settled).not.toHaveBeenCalled()
  first.close()
  await expect(outstanding).resolves.toMatchObject({ text: /interrupted/i })
  vi.useRealTimers()
  expect(await tool.call({ path: 'away' })).toMatchObject({ text: /interrupted/i })

  const next = peer(turns)
  const toolCalls = vi.fn((cwd: string) => {
    expect(cwd).toBe('/fictional-work')
    return (
      _name: string,
      args: Record<string, unknown>,
      run: (args: Record<string, unknown>) => Promise<AgentToolAnswer>,
    ) => run({ ...args, path: 'wrapped on the new link' })
  })
  const runtime = createRemoteRuntime('codex', next.client, { toolCalls })
  const reconnected = await runtime.reconnect(key, offered, '/fictional-work')
  expect(reconnected.session).toBeDefined()
  await expect(tool.call({ path: 'new' })).resolves.toEqual({ text: 'the new call completed' })
  expect(callback.mock.calls).toEqual([[{ path: 'old' }], [{ path: 'wrapped on the new link' }]])
  await handle.close()
})

it.each([
  { scenario: 'app quit', reason: 'app-quit', running: 1 },
  { scenario: 'explicit close', reason: undefined, running: 0 },
] as const)('handles a running server turn on $scenario', async ({ reason, running }) => {
  const exit = new FakeProcessExit()
  const { turns, start, first } = fixture(new FakeRuntime('codex', { exit }))
  const session = await createRemoteRuntime('codex', first.client).start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
  })
  const handle = await start.mock.results[0]!.value
  try {
    handle.holdNextTurn()
    await session.send('Keep working on the server')
    expect(turns.running()).toBe(1)
    expect(session.awaitProcessExit?.()).toBeInstanceOf(Promise)

    await session.close(reason)

    expect(turns.running()).toBe(running)
    if (reason === 'app-quit') {
      expect(session.awaitProcessExit?.()).toBeUndefined()
      expect(exit.isConfirmed).toBe(false)
      await expect(status(first.client)).rejects.toThrow('The server link was interrupted.')
    } else {
      exit.confirm()
      await expect(session.awaitProcessExit?.()).resolves.toBeUndefined()
      await expect(status(first.client)).resolves.toEqual({ status: 'gone' })
    }
  } finally {
    exit.confirm()
    await handle.close()
  }
})

it('closes a running conversation on quit when its host runs on the same machine', async () => {
  const exit = new FakeProcessExit()
  const { turns, start, first } = fixture(new FakeRuntime('codex', { exit }))
  const runtime = createRemoteRuntime('codex', first.client, { onTheAppsMachine: true })
  const session = await runtime.start({ cwd: '/fictional-work', providerHome: '/fictional-home' })
  const handle = await start.mock.results[0]!.value
  const closed = vi.spyOn(handle, 'close')
  try {
    handle.holdNextTurn()
    await session.send('Keep working')
    expect(turns.running()).toBe(1)

    await session.close('app-quit')

    expect(closed).toHaveBeenCalledWith('app-quit')
    expect(turns.running()).toBe(0)
    const exited = session.awaitProcessExit?.()
    expect(exited).toBeInstanceOf(Promise)
    exit.confirm()
    await expect(exited).resolves.toBeUndefined()
    await expect(status(first.client)).resolves.toEqual({ status: 'gone' })
  } finally {
    exit.confirm()
    await handle.close()
  }
})

it('checks detached work and reconnects without replaying or resending', async () => {
  const { turns, start, first } = fixture()
  const session = await createRemoteRuntime('codex', first.client).start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
    approvalMode: 'auto',
  })
  const handle = await start.mock.results[0]!.value
  const sent = vi.spyOn(handle, 'send')
  try {
    const serverKey = session.serverSessionKey
    expect(serverKey).not.toBe(session.ref?.sessionId)
    handle.holdNextTurn()
    await session.send('sent before the link dropped')
    first.close()
    await expect(async () => {
      const events = session.events()[Symbol.asyncIterator]()
      while (!(await events.next()).done) {
        // Drain frames that reached the client before the link closed.
      }
    }).rejects.toBeInstanceOf(RemoteSessionDisconnected)

    const next = peer(turns)
    const runtime = createRemoteRuntime('codex', next.client)
    await expect(runtime.checkStatus(serverKey)).resolves.toEqual({ status: 'working' })
    await expect(
      next.client.ask('turn.call', { key: serverKey, method: 'interrupt', args: [] }),
    ).rejects.toThrow()
    const connected = await runtime.reconnect(serverKey, undefined, '/fictional-work')
    expect(connected.status).toBe('working')
    expect(sent).toHaveBeenCalledTimes(1)
    const recovered = connected.session!
    expect(recovered.released).toBe(false)
    await handle.interrupt()
    const stream = recovered.events()[Symbol.asyncIterator]()
    for (;;) {
      const { value } = await stream.next()
      if (value?.type === 'turn') break
    }

    await recovered.send('the next turn')
    const events: unknown[] = []
    for await (const event of recovered.events()) {
      events.push(event)
      if (event.type === 'turn') break
    }
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'assistant_message', text: 'echo: the next turn' }),
    )
    expect(events.at(-1)).toMatchObject({ type: 'turn', state: 'completed' })
    expect(sent).toHaveBeenCalledTimes(2)

    await recovered.close()
    await expect(runtime.checkStatus(serverKey)).resolves.toEqual({ status: 'gone' })
  } finally {
    await handle.close()
  }
})

it('gives the host what a launch starts on only where the app gives it, and a server none', async () => {
  const runtime = new FakeRuntime('codex')
  const startsOn: unknown[] = []
  const turns = turnOperations({
    runtimeFor: (_provider, given) => {
      startsOn.push(given)
      return runtime
    },
  })
  const { client } = peer(turns)
  const onAServer = await createRemoteRuntime('codex', client).start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
  })
  const given = { apiKey: 'fictional-key', login: null }
  const onThisMachine = await createRemoteRuntime('codex', client, {
    onTheAppsMachine: true,
    startsOn: () => given,
  }).start({ cwd: '/fictional-work', providerHome: '/fictional-home' })
  try {
    expect(startsOn).toEqual([undefined, given])
  } finally {
    await onAServer.close()
    await onThisMachine.close()
  }
})

it('sends nothing for a launch or a model list cancelled while what it starts on is read', async () => {
  const runtimeFor = vi.fn(() => new FakeRuntime('codex'))
  const { client } = peer(turnOperations({ runtimeFor, onTheAppsMachine: true }))
  for (const ask of ['start', 'models'] as const) {
    let read!: () => void
    const reading = new Promise<object>((resolve) => {
      read = () => resolve({ apiKey: null })
    })
    const runtime = createRemoteRuntime('codex', client, {
      onTheAppsMachine: true,
      startsOn: () => reading,
    })
    const controller = new AbortController()
    const asked =
      ask === 'start'
        ? runtime.start({
            cwd: '/fictional-work',
            providerHome: '/fictional-home',
            signal: controller.signal,
          })
        : runtime.listModels({ providerHome: '/fictional-home', signal: controller.signal })
    controller.abort()
    read()
    await expect(asked).rejects.toBe(controller.signal.reason)
  }
  expect(runtimeFor).not.toHaveBeenCalled()
})

/** A launch on a host on the app's machine, and asking its handle's sign-in by its key. */
async function aLaunchOnTheAppsMachine() {
  const runtime = new FakeRuntime('claude')
  const start = vi.spyOn(runtime, 'start')
  const { client } = peer(turnOperations({ runtimeFor: () => runtime, onTheAppsMachine: true }))
  const session = await createRemoteRuntime('claude', client, { onTheAppsMachine: true }).start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
  })
  const handle = await start.mock.results[0]!.value
  Object.assign(handle, { checkSignIn: async () => true })
  const asked = () =>
    client.ask<{ value: unknown }>('turn.call', {
      key: session.serverSessionKey,
      method: 'checkSignIn',
      args: [],
    })
  return { session, handle, asked }
}

it('on the app’s machine a closed session answers its sign-in check only when the app said it would ask, until it lets go', async () => {
  const plain = await aLaunchOnTheAppsMachine()
  await plain.session.close()
  await expect(plain.asked()).rejects.toThrow('The server conversation is gone.')

  const kept = await aLaunchOnTheAppsMachine()
  await kept.session.close('sign-in-asked-after')
  await expect(kept.asked()).resolves.toMatchObject({ value: true })
  kept.session.letGo()
  await vi.waitFor(() => expect(kept.asked()).rejects.toThrow('The server conversation is gone.'))
})

it('on the app’s machine a let-go that comes before a slow close ends still holds once it ends', async () => {
  const { session, handle, asked } = await aLaunchOnTheAppsMachine()
  const close = handle.close.bind(handle)
  let finish = () => {}
  Object.assign(handle, {
    close: () => new Promise<void>((resolve) => (finish = () => void close().then(resolve))),
  })
  const closing = session.close('sign-in-asked-after')
  await vi.waitFor(() => expect(asked()).resolves.toMatchObject({ value: true }))
  session.letGo()
  // Until its close ends the live session answers; asked after the let-go, this follows it in.
  await expect(asked()).resolves.toMatchObject({ value: true })
  finish()
  await closing
  await expect(asked()).rejects.toThrow('The server conversation is gone.')
})

it('on a server a conversation opened again in a closed one’s place keeps its key, and the closed handle says nothing more under it', async () => {
  const fake = new FakeRuntime('codex')
  const { first } = fixture(fake)
  let setUpFails = false
  const runtime = createRemoteRuntime('codex', first.client, {
    toolCalls: () => {
      if (setUpFails) throw new Error('fictional setup failure')
      return (_name, args, run) => run(args)
    },
  })
  const old = await runtime.start({ cwd: '/fictional-work', providerHome: '/fictional-home' })
  const recorded = old.serverSessionKey
  const again = () => runtime.resume(old.ref!, { providerHome: '/fictional-home', replaces: old })
  // Still open, it keeps its key: what is opened beside it gets one of its own, as before.
  const beside = await again()
  expect(beside.serverSessionKey).not.toBe(recorded)
  expect(old.status()).toBe('idle')
  await beside.close()
  // A wait for a person it began while open is let go only after it has been replaced.
  const waited = old.waitForAPerson()
  await old.close()
  // A launch its host refuses leaves nothing there under the key, so the next one takes it.
  const resume = fake.resume.bind(fake)
  const resumed = vi.spyOn(fake, 'resume')
  resumed.mockRejectedValueOnce(new Error('fictional refusal'))
  await expect(again()).rejects.toThrow('fictional refusal')
  // Nor does one that fails here, before its host is asked.
  setUpFails = true
  await expect(again()).rejects.toThrow('fictional setup failure')
  setUpFails = false
  // It holds the key while still on its way: one begun meanwhile gets a key of its own.
  let arrive = () => {}
  const held = new Promise<void>((resolve) => (arrive = resolve))
  resumed.mockImplementationOnce(async (...given) => {
    await held
    return resume(...given)
  })
  const onItsWay = again()
  const meanwhile = await again()
  expect(meanwhile.serverSessionKey).not.toBe(recorded)
  await meanwhile.close()
  arrive()
  const opened = await onItsWay
  // The app recorded the conversation under this key, and finds it by it after a lost link.
  expect(opened.serverSessionKey).toBe(recorded)
  expect((await runtime.checkStatus(recorded)).status).not.toBe('gone')
  // While that one is open the key is its own, whichever handle the next launch names.
  const third = await again()
  expect(third.serverSessionKey).not.toBe(recorded)
  await third.close()
  // The handle it replaced says nothing more under that key, however late and however it is let
  // go: closed again, closed for a quit, disposed, called, or asked to wait for a person.
  const asked = vi.spyOn(first.client, 'ask')
  waited()
  old.waitForAPerson()()
  await old.close()
  await old.close('app-quit')
  old.dispose()
  await expect(old.interrupt()).rejects.toThrow('gone')
  expect(asked).not.toHaveBeenCalled()
  asked.mockRestore()
  // And it hears its own provider, whose words the old handle's leaving did not take away.
  const heard: string[] = []
  void (async () => {
    for await (const event of opened.events()) heard.push(event.type)
  })().catch(() => {})
  await opened.send('go on')
  await vi.waitFor(() => expect(heard).toContain('assistant_message'))
  // Once it is closed as well, the key passes on.
  await opened.close()
  expect((await again()).serverSessionKey).toBe(recorded)
})

it('hands a plugin that was not ready at its launch to a conversation on a server before its first message', async () => {
  // As the real Codex: its program's exit can be awaited, a thread that never took input cannot
  // be resumed, and such a thread is started afresh.
  const exit = new FakeProcessExit()
  exit.confirm()
  const fake = new FakeRuntime('codex', { exit })
  Object.assign(fake, { canRecreateMissingUnusedSession: true })
  vi.spyOn(fake, 'resume').mockImplementation(async (ref) => {
    throw new ResumeError(ref, 'fictional empty rollout', { noSuchSession: true })
  })
  const { start, first } = fixture(fake)
  let served: ManagedPluginMcpServer[] = []
  const runtime = withManagedPluginAttachments(createRemoteRuntime('codex', first.client), {
    read: async () => ({ revision: String(served.length), servers: served }),
    close: async () => {},
  })
  const session = await runtime.start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
    approvalMode: 'auto',
  })
  expect(start.mock.calls[0]![0].managedPluginMcp).toEqual([])
  // Its route opens after the launch, as a plugin's does for a new conversation.
  served = [
    {
      name: 'plugin-fictional',
      url: 'http://127.0.0.1:8123/mcp',
      capability: 'c'.repeat(64),
      pluginId: 'fictional',
    },
  ]
  await session.send('use the plugin')
  expect(start).toHaveBeenCalledTimes(2)
  expect(start.mock.calls[1]![0].managedPluginMcp).toMatchObject([
    { name: 'plugin-fictional', via: expect.stringMatching(/\/plugin-fictional$/) },
  ])
  await session.close()
})

/** An agent whose app went while something it started still ran in the background. */
async function leftRunning(onTheAppsMachine = false) {
  const runtime = new FakeRuntime('claude')
  const start = vi.spyOn(runtime, 'start')
  const turns = turnOperations({ runtimeFor: () => runtime, onTheAppsMachine })
  const first = peer(turns)
  await launch(first.client)
  const handle = await start.mock.results[0]!.value
  const closed = vi.spyOn(handle, 'close')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  handle.simulateBackgroundWork({ running: [{ id: 'watch' }, { id: 'build' }] })
  await vi.waitFor(() =>
    expect(first.events.some(({ event }) => event?.type === 'background_work')).toBe(true),
  )
  first.close()
  const told = () => new Promise((resolve) => setImmediate(resolve))
  return {
    turns,
    handle,
    closed,
    told,
    ends: async (id: string) => {
      handle.simulateBackgroundWork({ running: undefined, ended: { id, outcome: 'completed' } })
      await told()
    },
    meet: async (received = 0) =>
      (
        await peer(turns).client.ask<{ events: { type: string }[] }>('turn.reconnect', {
          key,
          received,
        })
      ).events.filter(({ type }) => type === 'background_work'),
  }
}

it('keeps an agent on a server while something of it runs in the background, and five minutes more', async () => {
  const { turns, closed, told, ends } = await leftRunning()
  await told()
  await ends('watch')
  await vi.advanceTimersByTimeAsync(600_000)
  expect(closed).not.toHaveBeenCalled()
  // It keeps the agent, and not this program from being replaced.
  expect(turns.running()).toBe(0)
  await ends('build')
  await vi.advanceTimersByTimeAsync(299_000)
  expect(closed).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(closed).toHaveBeenCalledOnce()
})

it('keeps it for the turn in which it looks at what ended, and no longer', async () => {
  const { handle, closed, told, ends } = await leftRunning()
  await ends('watch')
  await ends('build')
  handle.holdNextTurn()
  await handle.send('It looks at the result.')
  await vi.advanceTimersByTimeAsync(300_000)
  expect(closed).not.toHaveBeenCalled()
  await handle.interrupt()
  await told()
  expect(closed).toHaveBeenCalledOnce()
})

it('keeps it for its look at what ended during a turn, once that turn is over', async () => {
  const { handle, closed, told, ends } = await leftRunning()
  handle.holdNextTurn()
  await handle.send('It works on.')
  await ends('watch')
  await ends('build')
  await vi.advanceTimersByTimeAsync(300_000)
  await handle.interrupt()
  await told()
  await vi.advanceTimersByTimeAsync(299_000)
  expect(closed).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(closed).toHaveBeenCalledOnce()
})

it('says what still runs to an app that opened since, and not again to one that heard it', async () => {
  const { ends, meet } = await leftRunning()
  await ends('watch')
  expect((await meet()).at(-1)).toMatchObject({ running: [{ id: 'build' }] })
  expect(await meet(99)).toEqual([])
  await ends('build')
  expect((await meet()).filter((one) => 'running' in one)).toEqual([])
})

it('ends an agent on the app’s machine with the app, whatever it runs in the background', async () => {
  const { closed, told } = await leftRunning(true)
  await told()
  expect(closed).toHaveBeenCalledOnce()
})

it('lets go of an agent whose program ended by itself with something in the background', async () => {
  const { handle, closed, told } = await leftRunning()
  handle.simulateError('A fictional crash.', true)
  await told()
  expect(closed).toHaveBeenCalledOnce()
})
