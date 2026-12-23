import { expect, it } from 'vitest'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

it.each(['codex', 'claude'] as const)(
  'a %s conversation whose folder is gone on its server says to put it back',
  async (provider) => {
    const made = fixture('normal', [], undefined, provider)
    const app = made.host()
    const sink = new RecordingSink('fictional-window')
    try {
      const id = await create(app, sink, made.connection.id, undefined, provider)
      await app.send(id, 'Read the fictional menu.', sink)
      await app.close(id, sink)
      made.removeTheFolder()

      await expect(app.resumeSession(id, sink)).rejects.toThrow(
        'This conversation did not continue: the folder it ran in, /fictional-work, is no longer there. Put that folder back, then send it your message again.',
      )
      // A new conversation can still take another folder.
      await expect(create(app, sink, made.connection.id, undefined, provider)).rejects.toThrow(
        'Pick another.',
      )
    } finally {
      await app.closeAll()
      await made.world.cleanUp()
    }
  },
)
