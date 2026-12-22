import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

// Words wait behind a turn on a server when the person closes the conversation. A stop starts it
// again for them, as one on this Mac does: at once, or once its server is back.
it.each(['in reach', 'out of reach'] as const)(
  'words held when a conversation is stopped with its server %s start it again',
  async (server) => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = fixture('drop')
    const app = made.host(false, { closeDrainTimeoutMs: 200 })
    const sink = new RecordingSink('fictional-window')
    const turns = (id: string) =>
      made.world.store
        .events(id)
        .flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))
    try {
      const id = await create(app, sink, made.connection.id)
      const send = (text: string) =>
        executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text })
      await send('Keep working.')
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
      await send('Next.')
      expect(turns(id)).toEqual(['Keep working.'])

      if (server === 'out of reach') {
        made.loseTheLinkUnnoticed()
        await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      }
      await executeRuntimeCommand(app, sink, { kind: 'close', sessionId: id })
      if (server === 'out of reach') {
        await app.recheckDisconnectedServers()
        expect(turns(id)).toEqual(['Keep working.'])
        made.nextLink()
        await app.recheckDisconnectedServers()
      }

      await vi.waitFor(() => expect(turns(id)).toEqual(['Keep working.', 'Next.']))
      expect(made.resume).toHaveBeenCalledOnce()
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
      warned.mockRestore()
    }
  },
  30_000,
)
