import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

it.each(
  (['codex', 'claude'] as const).flatMap((provider) => [
    { provider, was: 'idle', says: 'idle', met: 'idle' },
    { provider, was: 'at work', says: 'disconnected', met: 'active' },
    { provider, was: 'compacting', says: 'disconnected', met: 'active' },
  ]),
)(
  'BroCrew was reopened and its server has not answered yet: $provider, $was, says $says, then $met',
  async ({ provider, was, says, met }) => {
    const f = fixture(was === 'at work' ? 'drop' : 'normal', [], undefined, provider)
    const original = f.host()
    const sink = new RecordingSink('webContents:1')
    const id = await create(original, sink, f.connection.id, undefined, provider)
    await executeRuntimeCommand(original, sink, { kind: 'send', sessionId: id, text: 'Look up.' })
    const { store } = f.world
    await vi.waitFor(() => {
      const heard = store.events(id).some(({ event }) => event.type === 'user_turn')
      expect({ heard, atWork: store.theOpenTurn(id) !== null }).toEqual({
        heard: true,
        atWork: was === 'at work',
      })
    })
    const handle = (await f.start.mock.results[0]!.value) as FakeSessionHandle
    if (was === 'compacting') {
      // It compacts what it was told: it works, and no turn is open.
      handle['machine'].beginTurn()
      handle['push']({ type: 'assistant_delta', text: 'Compacting.' })
      await vi.waitFor(() =>
        expect(store.newestOfType?.(id, 'status')?.event).toMatchObject({ state: 'working' }),
      )
      expect(store.theOpenTurn(id)).toBeNull()
    }
    await original.recordOpenForQuit()
    await original.closeAll()
    f.nextLink()
    const reply = deferredRelease()
    const asked = vi.fn(() => reply.promise)
    f.holdStatusReply(asked)
    const app = f.host(true)
    const state = async () => {
      const listing = await app.listConversations()
      if ('refused' in listing) throw new Error(listing.refused)
      return listing.resumable.find((one) => one.sessionId === id)?.state?.is
    }
    try {
      await vi.waitFor(() => expect(asked).toHaveBeenCalled())
      expect(await state()).toBe(says)
      reply.release()
      await vi.waitFor(() => expect(app.unclaimedSessions()).toHaveLength(1))
      await vi.waitFor(async () => expect(await state()).toBe(met))
    } finally {
      reply.release()
      await app.recordOpenForQuit()
      await app.closeAll()
      await handle.close()
      f.close()
      await f.world.cleanUp()
    }
  },
)

it.each(['codex', 'claude'] as const)(
  'BroCrew was reopened while its server is away: every agent there says disconnected, %s',
  async (provider) => {
    const f = fixture('normal', [], undefined, provider)
    const original = f.host()
    const sink = new RecordingSink('webContents:1')
    const id = await create(original, sink, f.connection.id, undefined, provider)
    await executeRuntimeCommand(original, sink, { kind: 'send', sessionId: id, text: 'Look up.' })
    f.loseTheLinkUnnoticed()
    await original.recordOpenForQuit()
    await original.closeAll()
    const moved = vi.fn()
    const app = f.host(false, {}, { statesMoved: moved })
    const state = () => app.resumableSessions().find((one) => one.sessionId === id)?.state?.is
    try {
      await vi.waitFor(() => expect(state()).toBe('disconnected'))
      // The windows are told, so their lists follow.
      await vi.waitFor(() =>
        expect(JSON.stringify(moved.mock.calls)).toContain('"is":"disconnected"'),
      )
      f.nextLink()
      await app.recheckDisconnectedServers()
      await vi.waitFor(() => expect(state()).toBe('idle'))
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      f.close()
      await f.world.cleanUp()
    }
  },
)
