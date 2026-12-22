import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeEvent } from '@brobot2/runtime'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { providerIsYetToStart } from '../src/shared/agent-state'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { fakeBridge } from './lib/session-store-double'
import { deferredRelease } from './helpers/test-timing'

afterEach(() => vi.useRealTimers())

async function beforeRestart({
  ended = false,
  second = false,
  onTheTurn = [] as readonly RuntimeEvent[],
} = {}) {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const f = fixture('drop')
  const original = f.host()
  const sink = new RecordingSink('original-window')
  const id = await create(original, sink, f.connection.id)
  await executeRuntimeCommand(original, sink, {
    kind: 'send',
    sessionId: id,
    text: 'Keep working.',
  })
  await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).not.toBeNull())
  const secondId = second ? await create(original, sink, f.connection.id) : undefined
  if (secondId !== undefined) {
    await executeRuntimeCommand(original, sink, {
      kind: 'send',
      sessionId: secondId,
      text: 'Other work.',
    })
    await vi.waitFor(() => expect(f.world.store.theOpenTurn(secondId)).not.toBeNull())
  }
  const handles = await Promise.all(f.start.mock.results.map(({ value }) => value))
  const handle = handles[0]!
  const sent = vi.spyOn(handle, 'send')
  const otherSent = handles[1] === undefined ? undefined : vi.spyOn(handles[1], 'send')
  for (const event of onTheTurn) handle['push'](event)
  await vi.waitFor(() =>
    expect(f.world.store.events(id).map(({ event }) => event)).toEqual(
      expect.arrayContaining(onTheTurn.map((event) => expect.objectContaining(event))),
    ),
  )
  if (ended) await executeRuntimeCommand(original, sink, { kind: 'close', sessionId: id })
  await original.recordOpenForQuit()
  await original.closeAll()
  let restarted: RuntimeHost | undefined
  return {
    ...f,
    id,
    secondId,
    sent,
    otherSent,
    restart: () => (restarted = f.host(true)),
    expectNoNewInput: () => {
      expect(f.start).toHaveBeenCalledTimes(second ? 2 : 1)
      expect(f.resume).not.toHaveBeenCalled()
      expect(sent).not.toHaveBeenCalled()
      if (otherSent !== undefined) expect(otherSent).not.toHaveBeenCalled()
    },
    done: async () => {
      await restarted?.recordOpenForQuit()
      await restarted?.closeAll()
      await Promise.all(handles.map((one) => one.close()))
      f.close()
      await f.world.cleanUp()
    },
  }
}

async function heldStartup(failFirst = false) {
  const f = await beforeRestart()
  const reply = deferredRelease()
  f.nextLink()
  const reconnected = vi.fn(async () => {
    if (reconnected.mock.calls.length !== 1) return
    await reply.promise
    if (failFirst) throw new Error('Fictional link interruption during reattachment.')
  })
  f.holdReconnectReply(reconnected)
  const app = f.restart()
  try {
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce())
  } catch (error) {
    reply.release()
    await f.done()
    throw error
  }
  return {
    ...f,
    app,
    reply,
    reconnected,
    expectControl: async (sink: RecordingSink) => {
      expect((await app.checkServerStatus(f.id, sink)).liveness.state).toBe('live')
      await expect(
        executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId: f.id }),
      ).resolves.toBeUndefined()
    },
    done: async () => {
      reply.release()
      await f.done()
    },
  }
}

it('reattaches an unfinished server conversation at startup without a window, start or send', async () => {
  const f = await beforeRestart()
  try {
    f.nextLink()
    const reconnected = vi.fn(async () => {})
    f.holdReconnectReply(reconnected)
    const app = f.restart()
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce())
    await vi.waitFor(async () => {
      expect((await app.look(f.id, new RecordingSink('later-window'), true)).liveness.state).toBe(
        'live',
      )
    })
    f.expectOriginalTurn(f.id)
    expect(f.sent).not.toHaveBeenCalled()
  } finally {
    await f.done()
  }
})

it('retries an unreachable startup conversation after 30 seconds without starting or sending', async () => {
  const f = await beforeRestart()
  try {
    f.close()
    const app = f.restart()
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1))
    await new Promise<void>((resolve) => setImmediate(resolve))
    f.nextLink()
    const reconnected = vi.fn(async () => {})
    f.holdReconnectReply(reconnected)
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce())
    await vi.waitFor(async () => {
      expect((await app.look(f.id, new RecordingSink('later-window'), true)).liveness.state).toBe(
        'live',
      )
    })
    f.expectNoNewInput()
  } finally {
    await f.done()
  }
})

it('leaves an ended server conversation alone at startup and on later retry ticks', async () => {
  const f = await beforeRestart({ ended: true })
  try {
    const link = f.nextLink()
    const ask = vi.spyOn(link, 'ask')
    const app = f.restart()
    await app.recheckDisconnectedServers()
    vi.advanceTimersByTime(60_000)
    expect(ask).not.toHaveBeenCalled()
    expect(f.world.store.recordedOne(f.id)?.status).toBe('ended')
    f.expectNoNewInput()
  } finally {
    await f.done()
  }
})

it('keeps retrying when wake overlaps a startup check that then fails', async () => {
  const f = await heldStartup(true)
  try {
    await f.app.recheckDisconnectedServers()
    const later = new RecordingSink('later-window')
    const checked = f.app.checkServerStatus(f.id, later)
    f.reply.release()
    await checked
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1))
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(f.reconnected).toHaveBeenCalledTimes(2))
    await vi.waitFor(async () => {
      expect((await f.app.checkServerStatus(f.id, later)).liveness.state).toBe('live')
    })
    f.expectNoNewInput()
  } finally {
    await f.done()
  }
})

it('lets Check again claim the startup reattachment already in flight', async () => {
  const f = await heldStartup()
  try {
    const later = new RecordingSink('later-window')
    const checked = f.app.checkServerStatus(f.id, later)
    f.reply.release()
    expect((await checked).liveness.state).toBe('live')
    await f.expectControl(later)
    expect(f.reconnected).toHaveBeenCalledOnce()
    f.expectNoNewInput()
  } finally {
    await f.done()
  }
})

it('does not attach a window that leaves while its startup check is waiting', async () => {
  const f = await heldStartup()
  try {
    const leaving = new RecordingSink('departing-window')
    const checked = f.app.checkServerStatus(f.id, leaving).then(
      () => 'attached',
      () => 'departed',
    )
    leaving.alive = false
    await f.app.closeSessionsForOwner(leaving.ownerId, 'it-comes-back')
    f.reply.release()
    expect(await checked).toBe('departed')
    const later = new RecordingSink('later-window')
    await f.expectControl(later)
    expect(f.reconnected).toHaveBeenCalledOnce()
    f.expectNoNewInput()
  } finally {
    await f.done()
  }
})

it('retries another conversation while the first startup reply is still held', async () => {
  const f = await beforeRestart({ second: true })
  const reply = deferredRelease()
  try {
    const launch = f.world.store.newestOfType?.(f.secondId!, 'launched')?.event
    if (launch?.type !== 'launched' || !launch.onServer)
      throw new Error('Missing second server turn.')
    const secondKey = launch.onServer.serverSessionKey
    const link = f.nextLink()
    const ask = link.ask.bind(link)
    let secondOnline = false
    const unavailable = vi.fn()
    vi.spyOn(link, 'ask').mockImplementation(
      <T>(op: string, args?: unknown, signal?: AbortSignal): Promise<T> => {
        if (
          op === 'turn.status' &&
          (args as { key?: string })?.key === secondKey &&
          !secondOnline
        ) {
          unavailable()
          return Promise.reject(new Error('The second conversation is temporarily unreachable.'))
        }
        return ask<T>(op, args, signal)
      },
    )
    const reconnected = vi.fn(async () => {
      if (reconnected.mock.calls.length === 1) await reply.promise
    })
    f.holdReconnectReply(reconnected)
    const app = f.restart()
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(unavailable).toHaveBeenCalledOnce())
    await new Promise<void>((resolve) => setImmediate(resolve))
    secondOnline = true
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledTimes(2))
    expect(
      (await app.checkServerStatus(f.secondId!, new RecordingSink('later-window'))).liveness.state,
    ).toBe('live')
    f.expectNoNewInput()
  } finally {
    reply.release()
    await f.done()
  }
})

it('offers Stop on a turn still running on the server once the restarted app has met it again, and Stop ends it there', async () => {
  const f = await beforeRestart()
  const handle = await f.start.mock.results[0]!.value
  const interrupt = vi.spyOn(handle, 'interrupt')
  // A command the turn starts while the app is away: the server keeps it for the next link.
  f.close()
  await new Promise<void>((resolve) => setImmediate(resolve))
  handle['push']({
    type: 'tool_call',
    id: 'still-running',
    name: 'Bash',
    summary: 'a long command',
  })
  await new Promise<void>((resolve) => setImmediate(resolve))
  f.nextLink()
  const app = f.restart()
  const sink = new RecordingSink('later-window')
  try {
    const handed = await app.checkServerStatus(f.id, sink)
    expect(handed).toMatchObject({
      handover: 'attached',
      liveness: { state: 'live' },
      // The turn is running, and the command it is in is still what is being done.
      asHandedOver: {
        status: 'working',
        told: { said: 'an-activity', phase: 'tool', detail: 'Bash' },
      },
    })
    // The composer offers no Stop for a send still on its way in: an idle status under an active agent.
    expect(providerIsYetToStart(handed.asHandedOver!.status, { is: 'active' })).toBe(false)
    await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId: f.id })
    await vi.waitFor(() =>
      expect(sink.events()).toContainEqual(
        expect.objectContaining({ type: 'turn', state: 'interrupted' }),
      ),
    )
    expect(interrupt).toHaveBeenCalledOnce()
    f.expectNoNewInput()
  } finally {
    await f.done()
  }
})

it.each([
  { server: 'still runs the turn', step: 'active', stopped: false },
  { server: 'no longer has the program', step: 'pending', stopped: true },
])(
  'draws the step and the command a turn was on when the app quit as they stand, once its server $server',
  async ({ step, stopped }) => {
    const f = await beforeRestart({
      onTheTurn: [
        { type: 'tool_call', id: 'long-command', name: 'Bash', summary: 'a long command' },
        {
          type: 'plan_update',
          steps: [
            { text: 'Read the notes', status: 'done' },
            { text: 'Write the summary', status: 'active' },
          ],
        },
      ],
    })
    f.nextLink(stopped)
    const app = f.restart()
    const sink = new RecordingSink('later-window')
    try {
      const bridge = fakeBridge()
      bridge.look = async () => app.checkServerStatus(f.id, sink)
      const window = createSessionStore(bridge)
      await window.look(f.id)
      const { items } = window.get(f.id)!.control
      expect(items.find((item) => item.kind === 'plan')).toMatchObject({
        steps: [{ status: 'done' }, { status: step }],
      })
      const command = items.find((item) => item.kind === 'tool')
      expect(command).toMatchObject({ callId: 'long-command', result: null })
      expect(command?.kind === 'tool' && command.unfinished === true).toBe(stopped)
    } finally {
      await f.done()
    }
  },
)
