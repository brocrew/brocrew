import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, expect, it, vi } from 'vitest'
import { CALL_RECEIPT_TOOL } from '../../../plugins/shared/call-receipts'
import { receiptsForRun } from '../src/main/plugins/receipt-slots'
import { pluginProviderFixture, PLUGIN_MARKER } from './fixtures/plugin-provider-fixture'
import { latch } from './helpers/held-operation'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close()
})

it('cancels during initialize without dispatching or retaining a place', async () => {
  const f = await pluginProviderFixture({ completionReceipts: true })
  cleanup.push(() => f.close())
  const route = await f.route('early')
  const entered = latch()
  const resume = latch()
  const connect = Client.prototype.connect
  const connecting = vi.spyOn(Client.prototype, 'connect').mockImplementationOnce(async function (
    this: Client,
    ...args
  ) {
    entered.open()
    await resume.promise
    return connect.apply(this, args)
  })
  const controller = new AbortController()
  const tool = f.broker.agent.discover(route.agent)[0]!
  const pending = f.broker.agent.call(
    route.agent,
    tool.qualifiedName,
    { profile: 'fern' },
    controller.signal,
  )
  const rejected = expect(pending).rejects.toThrow('was not started')
  try {
    await entered.promise
    controller.abort()
    resume.open()
    await rejected
    await vi.waitFor(() => expect(f.broker.status().awaitingQuiescence).toBe(false))
    expect(f.seen).toHaveLength(0)
  } finally {
    resume.open()
    connecting.mockRestore()
  }
})

it('recovers 65 completed callbacks after losing the domain reply and first receipt', async () => {
  const f = await pluginProviderFixture({ completionReceipts: true })
  cleanup.push(() => f.close())
  const route = await f.route('lost-reply')
  const tool = f.broker.agent.discover(route.agent)[0]!
  const callTool = Client.prototype.callTool
  const lookups: unknown[] = []
  let abort = new AbortController()
  const cleanupReply = latch()
  const terminate = vi
    .spyOn(StreamableHTTPClientTransport.prototype, 'terminateSession')
    .mockImplementationOnce(() => cleanupReply.promise)
  const call = vi.spyOn(Client.prototype, 'callTool').mockImplementation(async function (
    this: Client,
    ...args
  ) {
    const reply = await callTool.apply(this, args)
    if (args[0].name === CALL_RECEIPT_TOOL) {
      lookups.push(args[0].arguments?.id)
      if (lookups.length % 2 === 0) return reply
    } else abort.abort()
    throw new Error('reply lost after completion')
  })
  try {
    for (let i = 0; i < 65; i++) {
      abort = new AbortController()
      await expect(
        f.broker.agent.call(route.agent, tool.qualifiedName, { profile: 'fern' }, abort.signal),
      ).rejects.toThrow('completion is unknown')
      await vi.waitFor(() => expect(lookups).toHaveLength(2 * (i + 1)))
      expect(lookups[2 * i]).toEqual(lookups[2 * i + 1])
      await vi.waitFor(() => expect(f.broker.status().awaitingQuiescence).toBe(false))
    }
    expect(f.seen).toHaveLength(65)
    expect(terminate).toHaveBeenCalled()
  } finally {
    cleanupReply.open()
    terminate.mockRestore()
    call.mockRestore()
  }
  await expect(
    f.broker.agent.call(route.agent, tool.qualifiedName, { profile: 'fern' }),
  ).resolves.toMatchObject({ content: [{ text: PLUGIN_MARKER }] })
}, 30_000)

it('reconciles an unreachable receipt on reattach without accepting a different ticket', async () => {
  const f = await pluginProviderFixture({ completionReceipts: true })
  cleanup.push(() => f.close())
  const route = await f.route('old-route')
  const tool = f.broker.agent.discover(route.agent)[0]!
  let attempts = 0
  const callTool = Client.prototype.callTool
  const call = vi.spyOn(Client.prototype, 'callTool').mockImplementation(async function (
    this: Client,
    ...args
  ) {
    const reply = await callTool.apply(this, args)
    if (args[0].name !== CALL_RECEIPT_TOOL) throw new Error('domain reply lost')
    if (++attempts <= 2)
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ id: { slot: 0, generation: 77 }, state: 'ended' }),
          },
        ],
      }
    return reply
  })
  try {
    await expect(
      f.broker.agent.call(route.agent, tool.qualifiedName, { profile: 'fern' }),
    ).rejects.toThrow('completion is unknown')
    await vi.waitFor(() => expect(f.broker.owner.hasUnreachableReceipt?.()).toBe(true))
    expect(f.broker.status().unknownCalls).toHaveLength(1)
    f.broker.owner.attach('reopened')
    await vi.waitFor(() => expect(f.broker.status().unknownCalls).toHaveLength(0))
    expect(attempts).toBe(3)
    expect(f.seen).toHaveLength(1)
  } finally {
    call.mockRestore()
  }
})

it('retains ticket generations across broker rebinds until the physical run exits', async () => {
  const exit = latch()
  const slots = receiptsForRun(exit.promise)
  const old = slots.acquire()
  const rebound = receiptsForRun(exit.promise)
  expect(rebound).toBe(slots)
  expect(rebound.acquire().slot).not.toBe(old.slot)
  slots.release(old)
  const current = rebound.acquire()
  expect(current).toEqual({ slot: old.slot, generation: old.generation + 1 })
  slots.release(old)
  expect(rebound.acquire().slot).not.toBe(current.slot)
  exit.open()
  await exit.promise
  expect(() => slots.acquire()).toThrow()
})
