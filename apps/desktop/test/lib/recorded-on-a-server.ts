import type { RuntimeEvent } from '@brobot2/runtime'
import { vi } from 'vitest'
import { RecordingSink } from './host-fixture'
import { create, fixture } from './a-server-conversation'

/** The row the record holds after `event` arrives in a conversation that runs on a server. */
export async function recordedOnAServer(provider: 'claude' | 'codex', event: RuntimeEvent) {
  const { host, start, connection, world, close } = fixture('normal', [], undefined, provider)
  const app = host()
  const sink = new RecordingSink('fictional-window')
  try {
    const sessionId = await create(app, sink, connection.id, undefined, provider)
    const handle = await start.mock.results[0]!.value
    ;(handle as unknown as { push(event: RuntimeEvent): void }).push(event)
    return await vi.waitFor(() => {
      const row = world.store.events(sessionId).find((one) => one.event.type === event.type)
      if (row === undefined) throw new Error('The event is not recorded yet.')
      return row
    })
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    await (await start.mock.results[0]?.value)?.close()
    close()
    await world.cleanUp()
  }
}
