import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

/**
 * A turn on a server runs on while its link is down. A model saved meanwhile, such as one a give
 * named as the link dropped, reaches that program when it is met again, before what waited goes in.
 */
it.each([
  ['runs on the saved model', 'fake-codex-b', undefined],
  ['is never told a model saved for another connection', 'fake-codex-a', 'codex:sign-in'],
])('what waited behind a turn that outlived its link %s', async (_, runsOn, savedFor) => {
  const { host, world, start, connection, nextLink, client, close } = fixture('drop')
  const app = host()
  const sink = new RecordingSink('fictional-window')
  const ask = (command: object) => executeRuntimeCommand(app, sink, command)
  try {
    const sessionId = await create(app, sink, connection.id)
    const handle = (await start.mock.results[0]!.value) as FakeSessionHandle
    await ask({ kind: 'send', sessionId, text: 'Keep working.' })
    await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).not.toBeNull())
    await ask({ kind: 'queueMessage', sessionId, text: 'The next words.' })

    client.close()
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    world.store.setModel(sessionId, 'fake-codex-b', savedFor)
    nextLink()
    await ask({ kind: 'look', sessionId, checkStatus: true })
    expect(handle.settings.model.effective).toBe('fake-codex-a')

    const send = vi.spyOn(handle, 'send')
    await ask({ kind: 'interrupt', sessionId })
    if (savedFor === undefined) {
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
      expect(send.mock.calls[0]?.[0]).toContain('The next words.')
    } else await vi.waitFor(() => expect(world.store.theOpenTurn(sessionId)).toBeNull())
    expect(handle.settings.model.requested).toBe(runsOn)
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})
