import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { deferredRelease } from './helpers/test-timing'

afterEach(() => vi.useRealTimers())

async function beforeRestart(ended = false) {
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
  const handle = await f.start.mock.results[0]!.value
  const sent = vi.spyOn(handle, 'send')
  if (ended) await executeRuntimeCommand(original, sink, { kind: 'close', sessionId: id })
  await original.recordOpenForQuit()
  await original.closeAll()
  let restarted: RuntimeHost | undefined
  return {
    ...f,
    id,
    sent,
    restart: () => (restarted = f.host(true)),
    done: async () => {
      await restarted?.recordOpenForQuit()
      await restarted?.closeAll()
      await handle.close()
      f.close()
      await f.world.cleanUp()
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
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.resume).not.toHaveBeenCalled()
    expect(f.sent).not.toHaveBeenCalled()
    expect(f.turns.running()).toBe(1)
    expect(
      f.world.store.events(f.id).filter(({ event }) => event.type === 'user_turn'),
    ).toHaveLength(1)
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
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.resume).not.toHaveBeenCalled()
    expect(f.sent).not.toHaveBeenCalled()
  } finally {
    await f.done()
  }
})

it('leaves an ended server conversation alone at startup and on later retry ticks', async () => {
  const f = await beforeRestart(true)
  try {
    const link = f.nextLink()
    const ask = vi.spyOn(link, 'ask')
    const app = f.restart()
    await app.recheckDisconnectedServers()
    vi.advanceTimersByTime(60_000)
    expect(ask).not.toHaveBeenCalled()
    expect(f.world.store.recordedOne(f.id)?.status).toBe('ended')
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.sent).not.toHaveBeenCalled()
  } finally {
    await f.done()
  }
})

it('keeps retrying when wake overlaps a startup check that then fails', async () => {
  const f = await beforeRestart()
  const reply = deferredRelease()
  try {
    f.nextLink()
    const reconnected = vi.fn(async () => {
      if (reconnected.mock.calls.length === 1) {
        await reply.promise
        throw new Error('Fictional link interruption during reattachment.')
      }
    })
    f.holdReconnectReply(reconnected)
    const app = f.restart()
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce())
    await app.recheckDisconnectedServers()
    const later = new RecordingSink('later-window')
    const checked = app.checkServerStatus(f.id, later)
    reply.release()
    await checked
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1))
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledTimes(2))
    await vi.waitFor(async () => {
      expect((await app.checkServerStatus(f.id, later)).liveness.state).toBe('live')
    })
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.sent).not.toHaveBeenCalled()
  } finally {
    reply.release()
    await f.done()
  }
})

it('lets Check again claim the startup reattachment already in flight', async () => {
  const f = await beforeRestart()
  const reply = deferredRelease()
  try {
    f.nextLink()
    const reconnected = vi.fn(async () => {
      await reply.promise
    })
    f.holdReconnectReply(reconnected)
    const app = f.restart()
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce())
    const later = new RecordingSink('later-window')
    const checked = app.checkServerStatus(f.id, later)
    reply.release()
    expect((await checked).liveness.state).toBe('live')
    expect((await app.checkServerStatus(f.id, later)).liveness.state).toBe('live')
    await expect(
      executeRuntimeCommand(app, later, { kind: 'interrupt', sessionId: f.id }),
    ).resolves.toBeUndefined()
    expect(reconnected).toHaveBeenCalledOnce()
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.sent).not.toHaveBeenCalled()
  } finally {
    reply.release()
    await f.done()
  }
})

it('does not attach a window that leaves while its startup check is waiting', async () => {
  const f = await beforeRestart()
  const reply = deferredRelease()
  try {
    f.nextLink()
    const reconnected = vi.fn(async () => {
      await reply.promise
    })
    f.holdReconnectReply(reconnected)
    const app = f.restart()
    await vi.waitFor(() => expect(reconnected).toHaveBeenCalledOnce())
    const leaving = new RecordingSink('departing-window')
    const checked = app.checkServerStatus(f.id, leaving).then(
      () => 'attached',
      () => 'departed',
    )
    leaving.alive = false
    await app.closeSessionsForOwner(leaving.ownerId, 'it-comes-back')
    reply.release()
    expect(await checked).toBe('departed')
    const later = new RecordingSink('later-window')
    expect((await app.checkServerStatus(f.id, later)).liveness.state).toBe('live')
    await expect(
      executeRuntimeCommand(app, later, { kind: 'interrupt', sessionId: f.id }),
    ).resolves.toBeUndefined()
    expect(reconnected).toHaveBeenCalledOnce()
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.sent).not.toHaveBeenCalled()
  } finally {
    reply.release()
    await f.done()
  }
})
