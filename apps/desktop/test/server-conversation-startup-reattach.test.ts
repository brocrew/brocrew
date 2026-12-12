import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { deferredRelease } from './helpers/test-timing'

afterEach(() => vi.useRealTimers())

async function beforeRestart({ ended = false, second = false } = {}) {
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
    done: async () => {
      await restarted?.recordOpenForQuit()
      await restarted?.closeAll()
      await Promise.all(handles.map((one) => one.close()))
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
    expect(f.start).toHaveBeenCalledOnce()
    expect(f.resume).not.toHaveBeenCalled()
    expect(f.sent).not.toHaveBeenCalled()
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
    expect(f.start).toHaveBeenCalledTimes(2)
    expect(f.resume).not.toHaveBeenCalled()
    expect(f.sent).not.toHaveBeenCalled()
    expect(f.otherSent).not.toHaveBeenCalled()
  } finally {
    reply.release()
    await f.done()
  }
})
