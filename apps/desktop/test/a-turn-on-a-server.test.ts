import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { createRemoteRuntime, turnOperations } from '@brobot2/runtime/remote'
import { FakeProcessExit, FakeRuntime } from '@brobot2/runtime/testing'
import { answerRefusalOf, ResumeError, TurnInProgress } from '@brobot2/runtime'
import type { RuntimeEvent, SessionHandle, StartOptions } from '@brobot2/runtime'
import { codexAround } from './lib/a-codex-runtime-around'

const links: RemoteLink[] = []
afterEach(() => {
  for (const link of links.splice(0)) link.close()
})

function pair() {
  const outbound = new PassThrough()
  const inbound = new PassThrough()
  const client = new RemoteLink(inbound, outbound)
  const server = new RemoteLink(outbound, inbound)
  links.push(client, server)
  return { client, server, outbound, inbound }
}

it('multiplexes both directions, even with matching ids, and fails pending calls on close', async () => {
  const { client, server, inbound } = pair()
  client.handle('echo', (args) => ({ from: 'Mac', args }))
  server.handle('echo', (args) => ({ from: 'server', args }))
  inbound.write('a login greeting\n')
  expect(await Promise.all([client.ask('echo', 1), server.ask('echo', 2)])).toEqual([
    { from: 'server', args: 1 },
    { from: 'Mac', args: 2 },
  ])
  server.handle('held', () => new Promise(() => {}))
  const held = client.ask('held')
  client.close(new Error('link interrupted'))
  await expect(held).rejects.toThrow('link interrupted')
})

const folder = { cwd: '/srv/work', providerHome: '/srv/brocrew/profiles/robin/codex' }

it.each(['without closing', 'on link close'])(
  'keeps a silent BroCrew call waiting beyond 120 seconds (%s)',
  async (ending) => {
    const { client, server } = pair()
    const fake = new FakeRuntime('codex')
    let tool!: NonNullable<StartOptions['agentTools']>['tools'][number]
    turnOperations({
      runtimeFor: () => ({
        provider: 'codex',
        start: (options) => {
          tool = options.agentTools!.tools[0]!
          return fake.start(options)
        },
        resume: fake.resume.bind(fake),
        listModels: fake.listModels.bind(fake),
      }),
    }).bind(server)
    const call = vi.fn(async () => ({ text: 'next read' }))
    call.mockImplementationOnce(() => new Promise<never>(() => {}))
    await createRemoteRuntime('codex', client).start({
      ...folder,
      agentTools: {
        server: 'brobot',
        tools: [
          {
            name: 'read',
            description: 'Read a work item.',
            input: {},
            beyondItsRails: 'nothing-its-rails-do-not-cover',
            call,
          },
        ],
      },
    })
    vi.useFakeTimers()
    try {
      const closed = vi.fn()
      server.onClose(closed)
      const answer = vi.fn()
      void tool.call({}).then(answer)
      await vi.advanceTimersByTimeAsync(119_999)
      expect(call).toHaveBeenCalledOnce()
      expect(answer).not.toHaveBeenCalled()
      expect(closed).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2)
      expect(answer).not.toHaveBeenCalled()
      expect(server['pending'].size).toBe(1)
      if (ending === 'on link close') server.close()
      await vi.advanceTimersByTimeAsync(0)
      if (ending === 'on link close') {
        expect(answer).toHaveBeenCalledWith({ text: 'The BroCrew call was interrupted.' })
        expect(closed).toHaveBeenCalledOnce()
      } else {
        expect(answer).not.toHaveBeenCalled()
        expect(closed).not.toHaveBeenCalled()
      }
      const nextAnswer = vi.fn()
      void tool.call({}).then(nextAnswer)
      await vi.advanceTimersByTimeAsync(0)
      if (ending === 'on link close') {
        expect(nextAnswer).toHaveBeenCalledWith({ text: 'The BroCrew call was interrupted.' })
        expect(call).toHaveBeenCalledOnce()
      } else {
        expect(nextAnswer).toHaveBeenCalledWith({ text: 'next read' })
        expect(call).toHaveBeenCalledTimes(2)
        expect(answer).not.toHaveBeenCalled()
        server.close()
        await vi.advanceTimersByTimeAsync(0)
        expect(answer).toHaveBeenCalledWith({ text: 'The BroCrew call was interrupted.' })
      }
      expect(server['pending'].size).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  },
)

it.each(['allow', 'deny'] as const)(
  'streams a server turn and forwards %s to its original card',
  async (outcome) => {
    const { client, server } = pair()
    const fake = new FakeRuntime('codex')
    const turns = turnOperations({ runtimeFor: () => fake })
    turns.bind(server)
    const runtime = createRemoteRuntime('codex', client)
    const session = await runtime.start({ ...folder, approvalMode: 'ask' })
    const events: RuntimeEvent[] = []
    const completed = (async () => {
      for await (const event of session.events()) {
        events.push(event)
        if (event.type === 'permission_request') {
          await session.respondPermission(event.id, { outcome })
        }
        if (event.type === 'turn') return event
      }
      throw new Error('stream ended before its turn')
    })()
    const accepted = vi.fn()
    await session.send('hello server', { kind: 'person' }, accepted)
    await completed
    expect(accepted).toHaveBeenCalledOnce()
    expect(
      events
        .filter((e) => e.type === 'assistant_delta')
        .map((e) => e.text)
        .join(''),
    ).toBe('hello server')
    expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ ok: outcome === 'allow' })
    expect(session.ref?.cwd).toBe('/srv/work')
    expect(turns.running()).toBe(0)
    await session.close()
  },
)

it('stops a running server turn, resumes its ref, and applies the next settings', async () => {
  const { client, server } = pair()
  const fake = new FakeRuntime('codex')
  let owned: SessionHandle | undefined
  turnOperations({
    runtimeFor: () => ({
      ...fake,
      provider: 'codex',
      start: async (opts) => {
        const handle = await fake.start(opts)
        handle.holdNextTurn()
        vi.spyOn(handle, 'send')
        owned = handle
        return handle
      },
      resume: fake.resume.bind(fake),
      listModels: fake.listModels.bind(fake),
    }),
  }).bind(server)
  const runtime = createRemoteRuntime('codex', client)
  const session = await runtime.start({ ...folder, approvalMode: 'auto' })
  const ref = session.ref!
  await session.send('wait')
  expect(owned?.send).toHaveBeenCalledWith('wait', undefined, expect.any(Function))
  expect(owned?.status()).toBe('working')
  await session.interrupt()
  expect(owned?.status()).toBe('idle')
  await session.close()
  const resumed = await runtime.resume(ref, {
    providerHome: folder.providerHome,
    approvalMode: 'auto',
  })
  expect(resumed.ref).toEqual(ref)
  await resumed.setModel('stand-in-next')
  expect(resumed.settings.model.requested).toBe('stand-in-next')
  await resumed.setModel(undefined)
  expect(resumed.settings.model.requested).toBeUndefined()
  await resumed.close()
})

it('calls BroCrew tools and their argument-sensitive classification back on the Mac', async () => {
  const { client, server, outbound } = pair()
  let wire = ''
  outbound.on('data', (chunk) => {
    wire += chunk
  })
  const called = vi.fn(async (args) => ({ text: `read ${args.name}` }))
  const classified = vi.fn(() => 'nothing-its-rails-do-not-cover' as const)
  const fake = new FakeRuntime('codex')
  let received: StartOptions | undefined
  turnOperations({
    runtimeFor: () =>
      codexAround(fake, async (opts) => {
        received = opts
        return fake.start(opts)
      }),
  }).bind(server)
  const session = await createRemoteRuntime('codex', client).start({
    ...folder,
    agentTools: {
      server: 'brobot',
      tools: [
        {
          name: 'read',
          description: 'Read a work item.',
          input: { name: z.string() },
          beyondItsRails: 'it-starts-something-outside-this-app',
          beyondItsRailsWhen: classified,
          call: called,
        },
      ],
    },
    sharedSkillsRoot: '/Users/fictional/mac-skills',
    workFolders: ['/Users/fictional/mac-work'],
    externalMcp: { servers: [] },
  })
  const tool = received!.agentTools!.tools[0]!
  vi.useFakeTimers()
  try {
    expect(await tool.beyondItsRailsWhen!({ name: 'draft' })).toBe('nothing-its-rails-do-not-cover')
    expect(await tool.call({ name: 'draft' })).toEqual({ text: 'read draft' })
    expect(server['pending'].size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
  expect(called).toHaveBeenCalledOnce()
  expect(classified).toHaveBeenCalledOnce()
  session.setWorkFolders(['/Users/fictional/later-grant'])
  await session.setModel('next-model')
  expect(wire).not.toContain('/Users/')
  expect(z.toJSONSchema(z.looseObject(tool.input)).properties).toEqual({ name: { type: 'string' } })
  await session.close()
})

it('retains a refused answer, a busy send and a missing resume as their existing error types', async () => {
  const { client, server } = pair()
  const fake = new FakeRuntime('codex')
  turnOperations({ runtimeFor: () => fake }).bind(server)
  const runtime = createRemoteRuntime('codex', client)
  const session = await runtime.start({ ...folder, approvalMode: 'ask' })
  const refused = await session
    .respondPermission('missing', { outcome: 'allow' })
    .catch((error) => error)
  expect(answerRefusalOf(refused)).toBe('not-pending')
  await session.send('held on its card')
  await expect(session.send('overlap')).rejects.toBeInstanceOf(TurnInProgress)
  await session.close()
  await expect(
    runtime.resume(
      { provider: 'codex', cwd: folder.cwd, sessionId: 'never-issued', rotation: 0 },
      { providerHome: folder.providerHome },
    ),
  ).rejects.toMatchObject({ name: 'ResumeError', noSuchSession: true })
  await expect(
    runtime.resume(
      { provider: 'codex', cwd: folder.cwd, sessionId: 'never-issued', rotation: 0 },
      { providerHome: folder.providerHome },
    ),
  ).rejects.toBeInstanceOf(ResumeError)
})

it('pairs delayed input acceptance with its own send when a second send is refused', async () => {
  const { client, server } = pair()
  const fake = new FakeRuntime('codex')
  let accept!: () => void
  turnOperations({
    runtimeFor: () =>
      codexAround(fake, async (options) => {
        const handle = await fake.start(options)
        handle.holdNextTurn()
        const send = handle.send.bind(handle)
        handle.send = async (text, origin, accepted) => {
          await send(text, origin)
          accept = accepted!
        }
        return handle
      }),
  }).bind(server)
  const session = await createRemoteRuntime('codex', client).start(folder)
  const first = vi.fn()
  const second = vi.fn()
  await session.send('first', undefined, first)
  await expect(session.send('second', undefined, second)).rejects.toBeInstanceOf(TurnInProgress)
  accept()
  await vi.waitFor(() => expect(first).toHaveBeenCalledOnce())
  expect(second).not.toHaveBeenCalled()
  await session.close()
})

it('returns the folder readings made after the server runtime starts', async () => {
  const { client, server } = pair()
  const fake = new FakeRuntime('codex')
  const afterStart = vi.fn(() => ({
    config: { files: ['server-created.toml'] },
    memoryNotes: { dir: '/srv/notes', names: ['first.md'] },
    savedMethods: ['server-method'],
  }))
  turnOperations({ runtimeFor: () => fake, afterStart }).bind(server)
  const started = vi.fn()
  const session = await createRemoteRuntime('codex', client, { onStarted: started }).start(folder)
  expect(afterStart).toHaveBeenCalledOnce()
  expect(started).toHaveBeenCalledWith(afterStart.mock.results[0]!.value)
  await session.close()
})

it('keeps the process exit receipt available after the remote handle closes', async () => {
  const { client, server } = pair()
  const exit = new FakeProcessExit()
  const fake = new FakeRuntime('codex', { exit })
  let exitReads: ReturnType<typeof vi.fn> | undefined
  turnOperations({
    runtimeFor: () =>
      codexAround(fake, async (options) => {
        const handle = await fake.start(options)
        exitReads = vi.spyOn(handle, 'awaitProcessExit')
        return handle
      }),
  }).bind(server)
  const session = await createRemoteRuntime('codex', client).start(folder)
  const exited = session.awaitProcessExit!()!
  let confirmed = false
  void exited.then(() => {
    confirmed = true
  })
  await session.setModel('changed')
  await session.setReasoningEffort('high')
  await session.close()
  expect(exitReads).toHaveBeenCalledTimes(2)
  expect(confirmed).toBe(false)
  expect(session.awaitProcessExit!()).toBe(exited)
  exit.confirm()
  await exited
  expect(confirmed).toBe(true)
})

it('reads current command tails and whole tool answers from the server on demand', async () => {
  const { client, server } = pair()
  const fake = new FakeRuntime('codex')
  let text = 'first output'
  turnOperations({
    runtimeFor: () =>
      codexAround(fake, async (options) =>
        Object.assign(await fake.start(options), {
          commandOutput: (id: string) =>
            id === 'command' ? { text, dropped: 0, closed: false } : null,
          toolAnswer: (id: string) =>
            id === 'tool'
              ? { parts: [{ text: 'whole answer', dropped: 0 }], partsDropped: 0 }
              : null,
        }),
      ),
  }).bind(server)
  const session = await createRemoteRuntime('codex', client).start(folder)
  expect(await session.commandOutput!('command')).toMatchObject({ text: 'first output' })
  text = 'new output'
  expect(await session.commandOutput!('command')).toMatchObject({ text: 'new output' })
  expect(await session.commandOutput!('missing')).toBeNull()
  expect(await session.toolAnswer!('tool')).toEqual({
    parts: [{ text: 'whole answer', dropped: 0 }],
    partsDropped: 0,
  })
  await session.close()
})
