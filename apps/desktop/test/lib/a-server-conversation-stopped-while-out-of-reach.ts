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
    resumeTimeoutMs,
    watching,
  }: {
    provider?: 'codex' | 'claude'
    resumeTimeoutMs?: number
    watching?: (
      app: RuntimeHost,
      sink: RecordingSink,
      id: string,
      made: ReturnType<typeof fixture>,
    ) => Promise<void>
  } = {},
) {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const idle = heldIdleStops()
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
  const app = made.host(false, {
    idleStopAfterMs: IDLE_STOP_MS,
    closeDrainTimeoutMs: 200,
    startGapMs: 10,
    ...(resumeTimeoutMs === undefined ? {} : { resumeTimeouts: { [provider]: resumeTimeoutMs } }),
  })
  const sink = new RecordingSink('fictional-window')
  const id = await create(app, sink, made.connection.id, undefined, provider)
  const done = async () => {
    for (const exit of exits) exit.confirm()
    await app.recordOpenForQuit()
    await app.closeAll()
    made.close()
    await made.world.cleanUp()
    idle.restore()
    warned.mockRestore()
  }
  try {
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Before.' })
    await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
    await watching?.(app, sink, id, made)
    if (unnoticed) made.loseTheLinkUnnoticed()
    else made.client.close()
    await vi.waitFor(() =>
      expect(sink.liveness.map(({ state }) => state)).toContain('disconnected'),
    )
    // Its idle countdown runs out only now, while the server cannot be reached.
    await vi.waitFor(
      () => {
        idle.runOut()
        expect(app.sessionIds).not.toContain(id)
      },
      { timeout: 5_000 },
    )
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

/** The idle stop's countdown, recognised by this length and run out only when a test says so. */
const IDLE_STOP_MS = 24 * 60 * 60_000

/**
 * Holds every idle-stop countdown until {@link runOut}: on a slow runner a real short one ran out
 * before the link was lost, and the conversation stopped while its server was still reachable.
 */
function heldIdleStops() {
  const countdowns = new Map<unknown, () => void>()
  const set = globalThis.setTimeout
  const clear = globalThis.clearTimeout
  const setting = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    run: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    const countdown = set(run, ms, ...args)
    if (ms === IDLE_STOP_MS) countdowns.set(countdown, () => run(...args))
    return countdown
  }) as typeof setTimeout)
  const clearing = vi.spyOn(globalThis, 'clearTimeout').mockImplementation(((
    countdown?: Parameters<typeof clearTimeout>[0],
  ) => {
    countdowns.delete(countdown)
    clear(countdown)
  }) as typeof clearTimeout)
  return {
    runOut: () => {
      for (const [countdown, run] of [...countdowns]) {
        countdowns.delete(countdown)
        clear(countdown as Parameters<typeof clearTimeout>[0])
        run()
      }
    },
    restore: () => {
      setting.mockRestore()
      clearing.mockRestore()
    },
  }
}
