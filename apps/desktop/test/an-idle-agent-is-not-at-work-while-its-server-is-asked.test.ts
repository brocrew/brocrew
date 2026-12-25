import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

it.each(
  (['codex', 'claude'] as const).flatMap((provider) => [
    { provider, was: 'idle', says: 'idle' },
    { provider, was: 'at work', says: 'active' },
    { provider, was: 'at work by itself', says: 'active' },
  ]),
)(
  'BroCrew was reopened and its server has not answered yet: $provider, $was, says $says',
  async ({ provider, was, says }) => {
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
    if (was === 'at work by itself') {
      // As when a command it left running ended: it works, and no turn of ours is open.
      handle['machine'].beginTurn()
      handle['push']({ type: 'assistant_delta', text: 'The build is done.' })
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
      expect(await state()).toBe(says)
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
