import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'
import { RecordingSink } from './lib/host-fixture'

// Copying this machine's Codex sign-in into every profile's home is about this machine. A
// conversation on a server signs in there, so the copy neither stops it nor waits for it.
it('copying the machine sign-in does not stop a conversation running on a server', async () => {
  const made = fixture('normal')
  const app = made.host()
  const sink = new RecordingSink('fictional-window')
  try {
    const id = await create(app, sink, made.connection.id)
    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'A turn.' })
    await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
    await app.reprovisionProviderHomes('codex')
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(app.sessionIds).toContain(id)
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    made.close()
    await made.world.cleanUp()
  }
}, 30_000)

it('a server conversation stopped while out of reach does not hold up the copy or the next start', async () => {
  const f = await stoppedWhileOutOfReach()
  try {
    f.made.nextLink()
    await f.app.reprovisionProviderHomes('codex')
    const sink = new RecordingSink('another-fictional-window')
    const started = create(f.app, sink, f.made.connection.id).then(() => 'started')
    const outcome = await Promise.race([
      started,
      new Promise<string>((resolve) => setTimeout(() => resolve('still waiting'), 3_000)),
    ])
    expect(outcome).toBe('started')
  } finally {
    await f.done()
  }
}, 30_000)
