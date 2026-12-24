import { expect, it } from 'vitest'
import { removeProviderConnection } from '../src/main/connections/records'
import { RecordingSink } from './lib/host-fixture'
import { create, fixture } from './lib/a-server-conversation'

it('says an agent has worked on a server, also once that server is removed, and says it of no other', async () => {
  const given = fixture('normal')
  const app = given.host()
  const sink = new RecordingSink('fictional-window')
  try {
    expect(app.agentMemory('brobot')).not.toHaveProperty('alsoOnServers')
    await create(app, sink, given.connection.id)
    expect(app.agentMemory('brobot').alsoOnServers).toBe(true)
    expect(app.agentMemory('fern')).not.toHaveProperty('alsoOnServers')
    await removeProviderConnection(
      given.world.db,
      { remove: async () => false },
      { provider: 'codex', connectionId: given.connection.id },
    )
    expect(app.agentMemory('brobot').alsoOnServers).toBe(true)
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    given.close()
    await given.world.cleanUp()
  }
})
