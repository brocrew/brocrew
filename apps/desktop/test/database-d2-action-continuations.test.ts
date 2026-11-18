import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('an action waits for its resource receipt before asking the person', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string
  let piece: string
  let file: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    owner = await world.open(host)
    piece = world.store.rootOf(owner)!.piece
    file = join(world.work, 'fictional-action.md')
    writeFileSync(file, 'A fictional file for the requested action.')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  const ask = () =>
    host.requestAnAction(
      { piece, action: 'Read this fictional file.', files: [file] },
      { ownerId: agentCallerId(owner) },
    )
  const questions = () => world.ledger(owner).filter((one) => one.type === 'question_asked')

  function holdReceipt() {
    const entered = world.gate()
    const acknowledged = world.gate()
    const keep = world.database.work.keepWorkResources.bind(world.database.work)
    vi.spyOn(world.database.work, 'keepWorkResources').mockImplementationOnce(async (input) => {
      const rows = await keep(input)
      entered.release()
      await acknowledged.promise
      return rows
    })
    return { entered, acknowledged }
  }

  it('keeps the action hidden until its committed resource batch is acknowledged', async () => {
    const held = holdReceipt()
    const asking = ask()
    try {
      await held.entered.promise
      const resources = world.store.resourcesOf(piece)
      expect(resources).toHaveLength(1)
      expect(questions()).toEqual([])
      held.acknowledged.release()
      expect(await asking).toMatchObject({ ok: true, went: 'a-person' })
      expect(questions()).toMatchObject([
        { action: { files: [{ resource: resources[0]!.resource, name: 'fictional-action.md' }] } },
      ])
    } finally {
      held.acknowledged.release()
      await Promise.allSettled([asking])
    }
  })

  it('joins an accepted save at quit and raises no question from its late acknowledgement', async () => {
    const held = holdReceipt()
    const asking = ask()
    await held.entered.promise
    let closed = false
    const quitting = host.closeAll().then(async () => {
      await world.closeDatabase()
      closed = true
    })
    try {
      expect(host.closing).toBe(true)
      await expect(ask()).rejects.toMatchObject({ unavailable: 'shutting-down' })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      held.acknowledged.release()
      expect(await asking).toMatchObject({ ok: false })
      await quitting
      expect(world.db.open).toBe(false)
      host = await world.restart()
      expect(questions()).toEqual([])
      expect(world.store.resourcesOf(piece)).toHaveLength(1)
    } finally {
      held.acknowledged.release()
      await Promise.allSettled([asking, quitting])
    }
  })

  it('reports the original native failure and gives a later action its own save attempt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    world.db.exec(`CREATE TRIGGER fictional_action_resource_failure BEFORE INSERT ON work_resource
      BEGIN SELECT RAISE(ABORT, 'fictional action resource failure'); END`)
    await expect(ask()).rejects.toMatchObject({
      name: 'RecordWriteFailed',
      cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(world.store.resourcesOf(piece)).toEqual([])
    expect(questions()).toEqual([])
    world.db.exec('DROP TRIGGER fictional_action_resource_failure')
    expect(await ask()).toMatchObject({ ok: true })
    expect(world.store.resourcesOf(piece)).toHaveLength(1)
    expect(questions()).toHaveLength(1)
  })
})
