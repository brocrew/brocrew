import { afterEach, expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function disconnected() {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const made = fixture('drop')
  const app = made.host()
  const sink = new RecordingSink('fictional-window')
  const id = await create(app, sink, made.connection.id)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Keep working.' })
  await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
  const handle = await made.start.mock.results[0]!.value
  const sent = vi.spyOn(handle, 'send')
  const timerBaseline = vi.getTimerCount()
  const warned = vi.spyOn(console, 'warn')
  made.client.close()
  await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
  const done = async () => {
    await app.recordOpenForQuit()
    await app.closeAll()
    await handle.close()
    made.close()
    await made.world.cleanUp()
  }
  return { ...made, app, sink, id, sent, timerBaseline, warned, done }
}

it('reconnects on the next 30-second check after the network returns, without an open window or another send', async () => {
  const f = await disconnected()
  try {
    f.sink.alive = false
    await f.app.closeSessionsForOwner(f.sink.ownerId, 'it-comes-back')
    f.nextLink()
    const reconnects = vi.fn(async () => {})
    f.holdReconnectReply(reconnects)
    vi.advanceTimersByTime(29_999)
    expect(reconnects).not.toHaveBeenCalled()
    expect(f.sent).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    await vi.waitFor(() => expect(reconnects).toHaveBeenCalledOnce())
    await vi.waitFor(async () => {
      expect((await f.app.look(f.id, new RecordingSink('other-window'), true)).liveness.state).toBe(
        'live',
      )
    })
    f.expectOriginalTurn(f.id)
    expect(f.sent).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(f.timerBaseline)
    vi.advanceTimersByTime(60_000)
    expect(reconnects).toHaveBeenCalledOnce()
  } finally {
    await f.done()
  }
})

it('does not stack retries or take the window owner while a person checks during a retry', async () => {
  const f = await disconnected()
  const reply = deferredRelease()
  try {
    f.nextLink()
    const reconnects = vi.fn(async () => {
      await reply.promise
    })
    f.holdReconnectReply(reconnects)
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(reconnects).toHaveBeenCalledOnce())
    await f.app.closeSessionsForOwner(f.sink.ownerId, 'it-comes-back')
    const later = new RecordingSink('later-window')
    f.app.claimSession(f.id, later)
    const oldLiveness = f.sink.liveness.length
    vi.advanceTimersByTime(60_000)
    await expect(f.app.checkServerStatus(f.id, later)).resolves.toMatchObject({
      sessionId: f.id,
      liveness: { state: 'disconnected' },
    })
    expect(reconnects).toHaveBeenCalledOnce()
    reply.release()
    await vi.waitFor(() => expect(later.liveness.at(-1)?.state).toBe('live'))
    expect(f.sink.liveness).toHaveLength(oldLiveness)
    await expect(f.app.checkServerStatus(f.id, later)).resolves.toMatchObject({
      liveness: { state: 'live' },
    })
    await expect(
      executeRuntimeCommand(f.app, later, {
        kind: 'interrupt',
        sessionId: f.id,
      }),
    ).resolves.toBeUndefined()
    expect(f.sent).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(f.timerBaseline)
  } finally {
    reply.release()
    await f.done()
  }
})

it('says in the log which conversation lost its link to the server, and why', async () => {
  const f = await disconnected()
  try {
    const said = f.warned.mock.calls.map((call) => call.join(' '))
    expect(
      said.filter((line) => line.includes(f.id) && line.includes('lost its link')),
    ).toHaveLength(1)
  } finally {
    await f.done()
  }
})

it('rechecks immediately on wake without waiting for the timer', async () => {
  const f = await disconnected()
  try {
    f.nextLink()
    await f.app.recheckDisconnectedServers()
    expect(f.sink.liveness.at(-1)?.state).toBe('live')
    expect(f.sent).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(f.timerBaseline)
  } finally {
    await f.done()
  }
})

it('stops the timer when the disconnected conversation ends', async () => {
  const f = await disconnected()
  try {
    expect(vi.getTimerCount()).toBe(f.timerBaseline + 1)
    await executeRuntimeCommand(f.app, f.sink, { kind: 'close', sessionId: f.id })
    expect(vi.getTimerCount()).toBe(f.timerBaseline)
    vi.advanceTimersByTime(60_000)
    expect(f.sent).not.toHaveBeenCalled()
  } finally {
    await f.done()
  }
})

it.each(['the next check', 'Check again'] as const)(
  'says at %s that the server was removed, and meets the same turn again once it is added again',
  async (when) => {
    const f = await disconnected()
    const { serverFor } = f.door
    const detail = () => f.sink.liveness.at(-1)?.detail
    try {
      Object.assign(f.door, { serverFor: () => undefined, removed: () => f.connection })
      if (when === 'Check again') await f.app.checkServerStatus(f.id, f.sink)
      else vi.advanceTimersByTime(30_000)
      await vi.waitFor(() =>
        expect(detail()).toBe('This server was removed. Start a new conversation to go on.'),
      )
      const told = f.sink.liveness.length
      await f.app.recheckDisconnectedServers()
      expect(f.sink.liveness).toHaveLength(told)

      Object.assign(f.door, { serverFor, removed: () => undefined })
      f.nextLink()
      await f.app.recheckDisconnectedServers()
      expect(f.sink.liveness.at(-1)).toMatchObject({ state: 'live' })
      expect(detail()).toBeUndefined()
      f.expectOriginalTurn(f.id)
      expect(f.sent).not.toHaveBeenCalled()
    } finally {
      await f.done()
    }
  },
)

it('no longer says so once the server is added again but cannot be reached', async () => {
  const f = await disconnected()
  const { serverFor } = f.door
  try {
    Object.assign(f.door, { serverFor: () => undefined, removed: () => f.connection })
    await f.app.recheckDisconnectedServers()
    expect(f.sink.liveness.at(-1)?.detail).toContain('was removed')

    Object.assign(f.door, { serverFor, removed: () => undefined })
    await f.app.recheckDisconnectedServers()
    expect(f.sink.liveness.at(-1)?.state).toBe('disconnected')
    expect(f.sink.liveness.at(-1)?.detail ?? '').not.toContain('was removed')
  } finally {
    await f.done()
  }
})
