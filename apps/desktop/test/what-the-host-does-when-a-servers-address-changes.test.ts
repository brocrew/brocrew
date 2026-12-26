import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { RecordingSink } from './lib/host-fixture'
import { create, fixture } from './lib/a-server-conversation'

it('says that an agent is in a turn on the server whose address changes', async () => {
  const given = fixture('drop')
  const app = given.host()
  const sink = new RecordingSink('fictional-window')
  const update = vi
    .spyOn(given.door.connections, 'update')
    .mockResolvedValue({ notMoved: 'nothing-there' } as never)
  /** Whether the change is told that an agent is working. */
  const change = async () => {
    await executeRuntimeCommand(app, sink, {
      kind: 'updateProviderConnection',
      provider: 'codex',
      connectionId: given.connection.id,
      name: given.connection.name,
      description: null,
      fields: { host: 'other-host' },
    })
    return (update.mock.lastCall![1] as { agentsWorking?: () => boolean }).agentsWorking!()
  }
  try {
    const sessionId = await create(app, sink, given.connection.id)
    expect(await change()).toBe(false)

    await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Keep working.' })
    await vi.waitFor(() => expect(given.world.store.theOpenTurn(sessionId)).not.toBeNull())
    expect(await change()).toBe(true)

    await executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId })
    await vi.waitFor(() => expect(given.world.store.theOpenTurn(sessionId)).toBeNull())
    expect(await change()).toBe(false)
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    given.close()
    await given.world.cleanUp()
  }
})

it('asks the server at the new address for its models, not only the old one', async () => {
  const given = fixture('normal')
  const moved = vi.fn()
  const app = given.host(false, {}, { providersMoved: moved })
  const sink = new RecordingSink('fictional-window')
  const { id, name } = given.connection
  // Its models are read by a program started for that.
  const asked = vi.spyOn(given.door, 'launch')
  const models = () => app.modelList('codex', 'brobot', id)
  try {
    await models()
    await models()
    expect(asked).toHaveBeenCalledOnce()

    const records = given.door.recorded()
    moved.mockClear()
    vi.spyOn(given.door.connections, 'update').mockImplementation(async () => {
      vi.spyOn(given.door, 'recorded').mockReturnValue(
        records.map((one) => (one.id === id ? { ...one, sshHost: 'other-host' } : one)),
      )
      return { id } as never
    })
    await executeRuntimeCommand(app, sink, {
      kind: 'updateProviderConnection',
      provider: 'codex',
      connectionId: id,
      name,
      description: null,
      fields: { host: 'other-host' },
    })
    // An open window holds the list it was given until it hears that the lists moved.
    await vi.waitFor(() =>
      expect(moved).toHaveBeenCalledWith({ what: 'models', provider: 'codex' }),
    )
    await models()
    expect(asked).toHaveBeenCalledTimes(2)
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    given.close()
    await given.world.cleanUp()
  }
})
