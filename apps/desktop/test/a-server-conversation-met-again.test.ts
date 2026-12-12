import { expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { RecordingSink } from './lib/host-fixture'
import { A_ROUTE, create, fixture } from './lib/a-server-conversation'

/** A server conversation whose link was lost in its turn, met again on a new link. */
async function metAgain(
  given: ReturnType<typeof fixture>,
  app: RuntimeHost,
  sink: RecordingSink,
  launch?: Parameters<typeof create>[3],
) {
  const sessionId = await create(app, sink, given.connection.id, launch)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
  await vi.waitFor(() => expect(given.world.store.theOpenTurn(sessionId)).not.toBeNull())
  const handle = await given.start.mock.results[0]!.value
  expect(given.pluginsLetGo).not.toHaveBeenCalled()
  given.client.close()
  await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
  // The handle whose link was lost lets its plugins go: whoever meets it again brings its own.
  expect(given.pluginsLetGo).toHaveBeenCalledOnce()
  given.nextLink()
  expect(
    await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true }),
  ).toMatchObject({ liveness: { state: 'live' } })
  // The turn that was running when it was met again goes on, on the handle it was met on.
  expect(given.turns.running()).toBe(1)
  expect(given.resume).not.toHaveBeenCalled()
  return { sessionId, handle }
}

it('closes a conversation met again once it is idle, and reopens it with its plugins for the next message', async () => {
  const given = fixture('drop', [A_ROUTE])
  const { world, start, resume, turns } = given
  const app = given.host()
  const sink = new RecordingSink('fictional-window')
  try {
    const { sessionId, handle } = await metAgain(given, app, sink)
    await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).toBeNull())
    expect(world.store.lastEndedTurn(sessionId)?.how).toBe('it-was-stopped')
    const turnEnded = world.store.events(sessionId).length
    await vi.waitFor(() => expect(handle.status()).toBe('ended'))
    expect(turns.running()).toBe(0)
    expect(resume).not.toHaveBeenCalled()
    // The close adds nothing to what a person reads, as the app's other closes of its own do not.
    expect(world.store.events(sessionId).slice(turnEnded)).toEqual([])
    // Its next message reopens it the ordinary way, with its profile's plugins as they are then.
    const sentNext = await executeRuntimeCommand(app, sink, {
      kind: 'startAndSend',
      sessionId,
      text: 'Go on.',
    })
    expect(sentNext).not.toHaveProperty('notSent')
    expect(resume).toHaveBeenCalledExactlyOnceWith(
      handle.ref,
      expect.objectContaining({
        managedPluginMcp: [expect.objectContaining({ name: 'plugin-chrome', url: A_ROUTE.url })],
      }),
    )
    expect(start).toHaveBeenCalledOnce()
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    given.close()
    await world.cleanUp()
  }
})

it('keeps a message that goes in while a conversation met again is being closed, and starts it with that message', async () => {
  const given = fixture('drop', [A_ROUTE])
  const { world, resume } = given
  const app = given.host()
  const sink = new RecordingSink('fictional-window')
  const closing = deferredRelease()
  const answered = deferredRelease()
  try {
    const { sessionId } = await metAgain(given, app, sink)
    given.holdCloseReply(() => {
      closing.release()
      return answered.promise
    })
    await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
    // Its host has closed it, and the app has not heard so yet.
    await closing.promise
    const sending = executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Go on.' })
    answered.release()
    await sending
    await vi.waitFor(() => expect(resume).toHaveBeenCalledOnce())
    await vi.waitFor(() =>
      expect(
        world.store
          .events(sessionId)
          .some(({ event }) => event.type === 'assistant_message' && event.text.includes('Go on.')),
      ).toBe(true),
    )
  } finally {
    answered.release()
    await app.recordOpenForQuit()
    await app.closeAll()
    given.close()
    await world.cleanUp()
  }
})

type MetAgain = Awaited<ReturnType<typeof metAgain>>

/** The last thing a conversation met again may wait for once idle, and what clears it. */
const LAST_HOLDS: readonly {
  what: string
  launch?: Parameters<typeof create>[3]
  hold(handle: MetAgain['handle']): void
  clear(
    handle: MetAgain['handle'],
    app: RuntimeHost,
    sink: RecordingSink,
    sessionId: string,
  ): Promise<unknown> | void
}[] = [
  {
    what: 'its background work ends',
    hold: (handle) => handle.simulateBackgroundWork(),
    clear: (handle) => handle.simulateBackgroundWork({ running: [] }),
  },
  {
    what: 'its planning is ended without words',
    launch: { planMode: true },
    hold: () => {},
    clear: (_handle, app, sink, sessionId) =>
      executeRuntimeCommand(app, sink, { kind: 'endPlanMode', sessionId }),
  },
]

it.each(LAST_HOLDS)(
  'closes a conversation met again when $what, the last thing it waited for, with no turn after',
  async ({ launch, hold, clear }) => {
    const given = fixture('drop', [A_ROUTE])
    const app = given.host()
    const sink = new RecordingSink('fictional-window')
    try {
      const { sessionId, handle } = await metAgain(given, app, sink, launch)
      hold(handle)
      await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
      await vi.waitFor(() => expect(given.world.store.theOpenTurn(sessionId)).toBeNull())
      await vi.waitFor(() => expect(handle.status()).toBe('idle'))
      // Idle, and something of its own still holds it: a close would cut that short, so it waits.
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(handle.status()).toBe('idle')
      await clear(handle, app, sink, sessionId)
      await vi.waitFor(() => expect(handle.status()).toBe('ended'))
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      given.close()
      await given.world.cleanUp()
    }
  },
)

it('reads a conversation met again as gone when its server has started again', async () => {
  const given = fixture('drop')
  const app = given.host()
  const sink = new RecordingSink('fictional-window')
  try {
    const { sessionId } = await metAgain(given, app, sink)
    given.nextLink(true)
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    expect(
      await executeRuntimeCommand(app, sink, { kind: 'look', sessionId, checkStatus: true }),
    ).toMatchObject({ liveness: { state: 'ended', detail: 'Server session is gone.' } })
    expect(given.start).toHaveBeenCalledOnce()
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    given.close()
    await given.world.cleanUp()
  }
})
