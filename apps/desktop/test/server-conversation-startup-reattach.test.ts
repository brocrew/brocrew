import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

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
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(1))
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
