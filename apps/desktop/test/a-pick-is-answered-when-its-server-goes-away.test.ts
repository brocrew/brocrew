import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { agentHostModels } from '../src/main/remote-server/check'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

/**
 * The window holds sends until a pick is answered. A server's model list is read over an ssh run of
 * its own, so a server that goes away mid-read ends that ssh, which has to answer the pick.
 */

const asked: EventEmitter[] = []
vi.mock('../src/main/remote-server/ssh', async (original) => ({
  ...(await original<object>()),
  // An ssh that carries the question and hears nothing back.
  spawnSsh: () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => true,
    })
    asked.push(child)
    return child
  },
}))

it('answers a pick whose server went away while its list was being read', async () => {
  const { host, door, world, connection, close } = fixture('normal')
  // A server connection lists its models as the app's own server kind does: by asking the server.
  const launch = door.launch.bind(door)
  vi.spyOn(door, 'launch').mockImplementation(async (connectionId, profileId, owned) => {
    const launched = await launch(connectionId, profileId, owned)
    if (connectionId !== connection.id) return launched
    const target = { host: 'fictional-host', connection: connection.id, provider: 'codex' as const }
    launched.runtime.listModels = (context) =>
      agentHostModels(target, { signal: context.signal })
    return launched
  })
  const app = host()
  const sink = new RecordingSink('webContents:1')
  try {
    const sessionId = await create(app, sink, connection.id)
    expect(asked).toHaveLength(0)
    let outcome = 'still waiting'
    const pick = app
      .setSessionSetting(sessionId, { kind: 'model', model: 'fake-codex-b' }, sink)
      .then(
        () => (outcome = 'answered'),
        (why: unknown) => (outcome = `refused: ${String(why)}`),
      )
    await vi.waitFor(() => expect([outcome, asked.length]).toEqual(['still waiting', 1]))

    // ssh exits 255 when its server is gone.
    asked[0]!.emit('close', 255)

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
