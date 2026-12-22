import { expect, it, vi } from 'vitest'
import { FakeProcessExit, FakeRuntime } from '@brobot2/runtime/testing'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

// A fictional Codex conversation on a server that cannot be reached when the app stops it for
// being idle. Its program there may or may not still run; only the server can say.
it.each(['the same server', 'a restarted server'] as const)(
  'a conversation stopped while its server was out of reach carries on once %s is back',
  async (back) => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = fixture('normal')
    const exits: FakeProcessExit[] = []
    const withItsExit = async (launched: Promise<Awaited<ReturnType<FakeRuntime['start']>>>) => {
      const handle = await launched
      const exit = new FakeProcessExit()
      exits.push(exit)
      const close = handle.close.bind(handle)
      handle.close = async (...args) => {
        await close(...args)
        exit.confirm()
      }
      handle.awaitProcessExit = () => exit.exited
      return handle
    }
    made.start.mockImplementation((options) =>
      withItsExit(FakeRuntime.prototype.start.call(made.fake, options)),
    )
    made.resume.mockImplementation((ref, options) =>
      withItsExit(FakeRuntime.prototype.resume.call(made.fake, ref, options)),
    )
    const app = made.host(false, { idleStopAfterMs: 300, closeDrainTimeoutMs: 200 })
    const sink = new RecordingSink('fictional-window')
    const id = await create(app, sink, made.connection.id)
    try {
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Before.' })
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
      made.client.close()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      // Idle for longer than the stop's countdown while the server cannot be reached.
      await vi.waitFor(() => expect(app.sessionIds).not.toContain(id), { timeout: 5_000 })

      made.nextLink(back === 'a restarted server')
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'After.' })
      const turns = () =>
        made.world.store.events(id).filter(({ event }) => event.type === 'user_turn')
      await vi.waitFor(() => expect(turns()).toHaveLength(2), { timeout: 3_000 }).catch(() => {})
      expect(warned.mock.calls.flat().join('\n')).not.toMatch(
        /refusing the reopen|has not confirmed/,
      )
      expect(turns()).toHaveLength(2)
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
      expect(made.resume).toHaveBeenCalledOnce()
      // One program on its transcript at a time: the first one ended before the second began.
      expect(made.turns.running()).toBeLessThanOrEqual(1)
    } finally {
      for (const exit of exits) exit.confirm()
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
      warned.mockRestore()
    }
  },
  30_000,
)
