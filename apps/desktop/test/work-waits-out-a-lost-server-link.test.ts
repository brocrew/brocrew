import { afterEach, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

afterEach(() => {
  vi.restoreAllMocks()
})

/**
 * A message waits for a server conversation's turn to end, and the link breaks as it is handed over.
 * The server refused nothing: the message goes once the server is reached again, without another.
 */
it('sends what waited once the server is back, when its link broke at the handover', async () => {
  const made = fixture('drop')
  const app = made.host()
  const sink = new RecordingSink('fictional-window')
  const id = await create(app, sink, made.connection.id)
  const other = await create(app, sink, made.connection.id)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Keep working.' })
  await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
  const handle = await made.start.mock.results[0]!.value
  await app.queueMessage(id, 'Count the oats.', { ownerId: agentCallerId(other) })
  const turns = () =>
    made.world.store
      .events(id)
      .flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))
  try {
    made.failNextWrite('send')
    handle['machine'].completeTurn('completed')
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    expect(turns()).toEqual(['Keep working.'])

    made.nextLink()
    await app.recheckDisconnectedServers()
    await vi.waitFor(() => expect(turns()).toEqual(['Keep working.', 'Count the oats.']))
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    await handle.close()
    made.close()
    await made.world.cleanUp()
  }
})
