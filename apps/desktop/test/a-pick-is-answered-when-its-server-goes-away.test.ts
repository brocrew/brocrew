import { expect, it, vi } from 'vitest'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

/**
 * The window holds sends until a pick is answered. A server that goes away while its model list is
 * being read has to answer it: nothing here ends the read or the pick but the lost transport.
 */
it('answers a pick whose server went away while its list was being read', async () => {
  const { host, world, connection, theServerEnd, theServerGoesAway, close } = fixture('normal')
  const app = host()
  const sink = new RecordingSink('webContents:1')
  try {
    const sessionId = await create(app, sink, connection.id)
    // A server conversation's list is asked of the server itself, which here never answers.
    const listing = vi.fn(() => new Promise<never>(() => {}))
    theServerEnd().handle('models', listing)
    let outcome = 'still waiting'
    const pick = app
      .setSessionSetting(sessionId, { kind: 'model', model: 'fake-codex-b' }, sink)
      .then(
        () => (outcome = 'answered'),
        () => (outcome = 'refused'),
      )
    await vi.waitFor(() => expect(listing).toHaveBeenCalled())
    expect(outcome).toBe('still waiting')

    theServerGoesAway()

    await vi.waitFor(() => expect(outcome).not.toBe('still waiting'), { timeout: 5_000 })
    await pick
    console.info(`the pick was ${outcome}`)
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    close()
    await world.cleanUp()
  }
})
