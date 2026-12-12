import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { beyondItsRailsOf } from '../src/agent-tools'
import { offerTools, toolsOnServer } from '../src/remote/tools'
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
  let finish!: () => void
  const answer = new Promise<'nothing-its-rails-do-not-cover'>((resolve) => {
    finish = () => resolve('nothing-its-rails-do-not-cover')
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
                return answer
              },
            }
          : {}),
        call,
      },
    ],
  })
  return {
    mac,
    entered,
    finish,
    call,
    tools: toolsOnServer(server, 'classification', offered.offered)!,
  }
}

it('keeps a static classification local after the link closes', async () => {
  const remote = classificationOverALink(false)
  remote.mac.close()
  await expect(Promise.resolve(beyondItsRailsOf(remote.tools.tools[0]!, {}))).resolves.toBe(
    'nothing-its-rails-do-not-cover',
  )
})

it.each(['closes', 'waits past two minutes then closes'])(
  'keeps the Codex approval floor when its dynamic classification link %s',
  async (ending) => {
    const remote = classificationOverALink()
    const { handle, transport, events } = await inTurn(remote.tools, 'ask')
    try {
      if (ending !== 'closes') vi.useFakeTimers()
      transport.serverRequest('remote-call', 'item/tool/call', {
        tool: 'spawn_agent',
        arguments: {},
        callId: 'remote-call',
      })
      await remote.entered
      if (ending !== 'closes') {
        await vi.advanceTimersByTimeAsync(120_001)
        expect(events.some((event) => event.type === 'permission_request')).toBe(false)
        expect(transport.responses.some((response) => response.id === 'remote-call')).toBe(false)
        expect(transport.errors.some((response) => response.id === 'remote-call')).toBe(false)
        vi.useRealTimers()
      }
      remote.mac.close()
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

it('keeps a classification waiting while the bridge serves another call, until the link drops', async () => {
  const remote = classificationOverALink()
  try {
    vi.useFakeTimers()
    const classified = Promise.resolve(beyondItsRailsOf(remote.tools.tools[0]!, {}))
    const settled = vi.fn()
    classified.then(settled, settled)
    await remote.entered
    await vi.advanceTimersByTimeAsync(120_001)
    expect(settled).not.toHaveBeenCalled()
    await expect(remote.tools.tools[0]!.call({})).resolves.toEqual({
      text: 'must wait for approval',
    })
    const failed = expect(classified).rejects.toThrow('The server link was interrupted.')
    remote.mac.close()
    await failed
  } finally {
    vi.useRealTimers()
  }
})

it('waits as long as a classification takes and returns its answer', async () => {
  const remote = classificationOverALink()
  const classified = Promise.resolve(beyondItsRailsOf(remote.tools.tools[0]!, {}))
  const settled = vi.fn()
  classified.then(settled, settled)
  try {
    vi.useFakeTimers()
    await remote.entered
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(settled).not.toHaveBeenCalled()
    remote.finish()
    await expect(classified).resolves.toBe('nothing-its-rails-do-not-cover')
  } finally {
    vi.useRealTimers()
  }
})
