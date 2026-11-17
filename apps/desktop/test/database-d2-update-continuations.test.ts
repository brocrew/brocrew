import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { WorkCommands } from '../src/main/database/work'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { deferred } from './helpers/mcp-server-request-world'

describe('update-work publishes its committed prefix after acknowledgment, even on later failure', () => {
  let world: AServiceWorld
  let work: WorkCommands
  let host: RuntimeHost
  let owner: string
  let piece: string
  let file: string

  beforeEach(async () => {
    world = aServiceWorld()
    world.anAgent('owner', 'normal')
    work = createSqliteWorkCommands(world.store, () => world.clock++)
    host = await world.aHost({ servicesOn: false, work })
    owner = await world.aPersonOpens(host, 'owner')
    piece = world.store.rootOf(owner)!.piece
    file = join(world.folder, 'fictional-update.md')
    writeFileSync(file, 'Fictional resource for the update command.')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanUp()
  })

  function update() {
    return host.updateWork({
      piece, title: 'Title from this update', status: 'Status from this update',
      on: null, brief: null, close: false, resources: [file],
    }, { ownerId: agentCallerId(owner) })
  }

  it('shows the exact earlier rows before rejecting the failed resource cut', async () => {
    world.db.exec(`CREATE TRIGGER fictional_resource_failure BEFORE INSERT ON work_resource
      BEGIN SELECT RAISE(ABORT, 'fictional update resource failure'); END`)
    const entered = deferred()
    const ack = deferred()
    const record = work.recordWorkUpdate.bind(work)
    vi.spyOn(work, 'recordWorkUpdate').mockImplementationOnce(async (input) => {
      try {
        const result = await record(input)
        entered.release()
        await ack.promise
        return result
      } catch (error) {
        entered.release()
        await ack.promise
        throw error
      }
    })
    const messagesBefore = world.window.messages.length
    const updating = update()
    const rejected = expect(updating).rejects.toThrow('fictional update resource failure')
    try {
      await entered.promise
      expect(world.store.events(owner).map((row) => row.event.type).slice(-2))
        .toEqual(['work_retitled', 'work_status_set'])
      expect(world.window.messages.slice(messagesBefore).filter((row) =>
        row.event.type === 'work_retitled' || row.event.type === 'work_status_set')).toEqual([])
    } finally { ack.release() }
    await rejected
    expect(world.window.messages.slice(messagesBefore).filter((row) =>
      row.event.type === 'work_retitled' || row.event.type === 'work_status_set')
      .map((row) => row.event.type)).toEqual(['work_retitled', 'work_status_set'])
    expect(world.store.resourcesOf(piece)).toEqual([])
  })

  it('ends the live update on status failure and gives a later independent update its own attempt', async () => {
    world.db.exec(`CREATE TRIGGER fictional_status_failure BEFORE INSERT ON events
      WHEN NEW.type = 'work_status_set'
      BEGIN SELECT RAISE(ABORT, 'fictional update status failure'); END`)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const append = vi.spyOn(world.store, 'append')
    const messagesBefore = world.window.messages.length
    await expect(update()).rejects.toMatchObject({
      name: 'RecordWriteFailed', cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(world.store.resourcesOf(piece)).toEqual([])
    expect(append.mock.calls.filter((call) => call[2].type === 'work_status_set')).toHaveLength(1)
    const messages = world.window.messages.slice(messagesBefore)
    expect(messages.filter((row) => row.event.type === 'work_status_set')).toEqual([])
    expect(messages.filter((row) => row.event.type === 'work_retitled')).toHaveLength(1)
    expect(messages.filter((row) => row.event.type === 'error' &&
      row.event.message.includes('could not save the change'))).toHaveLength(1)
    world.db.exec('DROP TRIGGER fictional_status_failure')
    expect(await update()).toMatchObject({ ok: true, kept: [{ role: 'made' }] })
    expect(world.store.resourcesOf(piece)).toHaveLength(1)
    expect(append.mock.calls.filter((call) => call[2].type === 'work_status_set')).toHaveLength(2)
  })
})
