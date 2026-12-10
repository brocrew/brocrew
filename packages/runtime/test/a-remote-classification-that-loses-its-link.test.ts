import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { beyondItsRailsOf } from '../src/agent-tools'
import { offerTools, toolsOnServer } from '../src/remote/tools'
import { startFake, toolOpts } from './fake-claude-query'
import { inTurn } from './helpers/fake-codex-transport'

const links: RemoteLink[] = []
afterEach(() => {
  for (const link of links.splice(0)) link.close()
})

function classificationOverALink(dynamic = true) {
  const outgoing = new PassThrough()
  const incoming = new PassThrough()
  const mac = new RemoteLink(incoming, outgoing)
  const server = new RemoteLink(outgoing, incoming)
  links.push(mac, server)
  let classify!: () => void
  const entered = new Promise<void>((resolve) => {
    classify = resolve
  })
  const call = vi.fn(async () => ({ text: 'must wait for approval' }))
  const offered = offerTools(mac, 'classification', {
    server: 'brobot',
    tools: [
      {
        name: 'spawn_agent',
        description: 'Start another conversation.',
        input: {},
        beyondItsRails: 'nothing-its-rails-do-not-cover',
        ...(dynamic
          ? {
              beyondItsRailsWhen: () => {
                classify()
                return new Promise<'nothing-its-rails-do-not-cover'>(() => {})
              },
            }
          : {}),
        call,
      },
    ],
  })
  return { mac, entered, call, tools: toolsOnServer(server, 'classification', offered.offered)! }
}

it('keeps a static classification local after the link closes', async () => {
  const remote = classificationOverALink(false)
  remote.mac.close()
  await expect(Promise.resolve(beyondItsRailsOf(remote.tools.tools[0]!, {}))).resolves.toBe(
    'nothing-its-rails-do-not-cover',
  )
})

it('keeps the Claude approval floor when its dynamic classification link closes', async () => {
  const remote = classificationOverALink()
  const { fq, handle, consumer, sdkOptions, canUse, events } = await startFake({
    approvalMode: 'ask',
    agentTools: remote.tools,
  })
  try {
    const hook = sdkOptions().hooks!.PreToolUse![0]!.hooks[0]!
    const result = Promise.resolve(
      hook(
        {
          hook_event_name: 'PreToolUse',
          tool_name: 'mcp__brobot__spawn_agent',
          tool_input: {},
        } as never,
        undefined,
        { signal: new AbortController().signal },
      ),
    ).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    )
    await remote.entered
    remote.mac.close()
    expect(await result).toEqual({ value: { continue: true } })
    const decision = canUse('mcp__brobot__spawn_agent', {}, toolOpts('remote-call'))
    await vi.waitFor(() =>
      expect(events.some((event) => event.type === 'permission_request')).toBe(true),
    )
    await handle.respondPermission('remote-call', { outcome: 'deny' })
    expect(await decision).toMatchObject({ behavior: 'deny' })
    expect(remote.call).not.toHaveBeenCalled()
  } finally {
    await handle.close()
    fq.end()
    await consumer
  }
})

it.each(['closes', 'goes silent'])(
  'keeps the Codex approval floor when its dynamic classification link %s',
  async (ending) => {
    const remote = classificationOverALink()
    const { handle, transport, events } = await inTurn(remote.tools, 'ask')
    try {
      if (ending === 'goes silent') vi.useFakeTimers()
      transport.serverRequest('remote-call', 'item/tool/call', {
        tool: 'spawn_agent',
        arguments: {},
        callId: 'remote-call',
      })
      await remote.entered
      if (ending === 'closes') remote.mac.close()
      else {
        await vi.advanceTimersByTimeAsync(120_000)
        vi.useRealTimers()
      }
      await vi.waitFor(() =>
        expect(
          events.some((event) => event.type === 'permission_request') ||
            transport.responses.some((response) => response.id === 'remote-call') ||
            transport.errors.some((response) => response.id === 'remote-call'),
        ).toBe(true),
      )
      expect(events).toContainEqual(expect.objectContaining({ type: 'permission_request' }))
      const card = events.find((event) => event.type === 'permission_request')!
      await handle.respondPermission(card.id, { outcome: 'deny' })
      await vi.waitFor(() =>
        expect(transport.responses.some((response) => response.id === 'remote-call')).toBe(true),
      )
      expect(remote.call).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      await handle.close()
    }
  },
)

it('ends one timed-out classification while the bridge still serves another call', async () => {
  const remote = classificationOverALink()
  try {
    vi.useFakeTimers()
    const classified = Promise.resolve(beyondItsRailsOf(remote.tools.tools[0]!, {}))
    const failed = expect(classified).rejects.toThrow('The BroCrew call was interrupted.')
    await remote.entered
    await vi.advanceTimersByTimeAsync(120_000)
    await failed
    await expect(remote.tools.tools[0]!.call({})).resolves.toEqual({
      text: 'must wait for approval',
    })
  } finally {
    vi.useRealTimers()
  }
})
