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

function classificationOverALink(dynamic = true, limitMs?: null) {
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
  return {
    mac,
    entered,
    call,
    tools: toolsOnServer(server, 'classification', offered.offered, undefined, limitMs)!,
  }
}

it('keeps a static classification local after the link closes', async () => {
  const remote = classificationOverALink(false)
  remote.mac.close()
  await expect(Promise.resolve(beyondItsRailsOf(remote.tools.tools[0]!, {}))).resolves.toBe(
    'nothing-its-rails-do-not-cover',
  )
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

it('waits as long as a classification takes on a link whose calls wait', async () => {
  const remote = classificationOverALink(true, null)
  const classified = Promise.resolve(beyondItsRailsOf(remote.tools.tools[0]!, {}))
  const settled = vi.fn()
  classified.then(settled, settled)
  try {
    vi.useFakeTimers()
    await remote.entered
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(settled).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
