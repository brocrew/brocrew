import { expect, vi } from 'vitest'
import { FakeProcessExit, FakeRuntime } from '@brobot2/runtime/testing'
import { executeRuntimeCommand } from '../../src/main/runtime/ipc'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { create, fixture } from './a-server-conversation'
import { RecordingSink } from './host-fixture'

/**
 * A fictional conversation that ran one turn, lost its link to its server and was then stopped
 * for being idle while the server could not be reached. Each program the server runs for it has
 * an exit that only its close confirms; `steps` records each one running and exiting.
 * `unnoticed`: the server never noticed the lost link, so its program there is still running.
 * `watching` runs after its first turn, while the link is still up, so a window can open it.
 */
export async function stoppedWhileOutOfReach(
  unnoticed = false,
  {
    provider = 'codex',
    watching,
  }: {
    provider?: 'codex' | 'claude'
    watching?: (app: RuntimeHost, sink: RecordingSink, id: string) => Promise<void>
  } = {},
) {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const made = fixture('normal', [], undefined, provider)
  const steps: string[] = []
  const exits: FakeProcessExit[] = []
  const withItsExit = async (launched: Promise<Awaited<ReturnType<FakeRuntime['start']>>>) => {
    const handle = await launched
    const exit = new FakeProcessExit()
    const n = exits.push(exit)
    steps.push(`program ${n} runs`)
    const close = handle.close.bind(handle)
    handle.close = async (...args) => {
      await close(...args)
      steps.push(`program ${n} exits`)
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
  const id = await create(app, sink, made.connection.id, undefined, provider)
  const done = async () => {
    for (const exit of exits) exit.confirm()
    await app.recordOpenForQuit()
    await app.closeAll()
    made.close()
    await made.world.cleanUp()
    warned.mockRestore()
  }
  try {
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Before.' })
    await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
    await watching?.(app, sink, id)
    if (unnoticed) made.loseTheLinkUnnoticed()
    else made.client.close()
    // The idle stop can follow at once, so the window may already have been told it ended.
    await vi.waitFor(() =>
      expect(sink.liveness.map(({ state }) => state)).toContain('disconnected'),
    )
    // Idle for longer than the stop's countdown while the server cannot be reached.
    await vi.waitFor(() => expect(app.sessionIds).not.toContain(id), { timeout: 5_000 })
  } catch (error) {
    await done()
    throw error
  }
  return {
    made,
    app,
    sink,
    id,
    steps,
    exits,
    warned,
    done,
    send: (text: string) => executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text }),
    turns: () => made.world.store.events(id).filter(({ event }) => event.type === 'user_turn'),
  }
}
