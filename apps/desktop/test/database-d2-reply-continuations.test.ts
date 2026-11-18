import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newWorkId } from '../src/main/db/ids'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('a reply owns its admitted native receipt and remaining delivery through close', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string
  let piece: string
  let file: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    owner = await world.open(host)
    piece = give(owner, null)
    file = join(world.work, 'fictional-reply.md')
    writeFileSync(file, 'A fictional report kept with the reply.')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  function give(parentOwner: string, giver: string | null): string {
    const root = world.store.rootOf(parentOwner)!
    const number = world.store.numberUnder(root.piece)
    const id = newWorkId()
    world.store.recordGive(
      {
        piece: id,
        parent: root.piece,
        number,
        owner,
        givenBy: giver,
        title: 'A fictional piece',
        brief: 'Reply with the fictional report.',
        folder: null,
        inputs: [],
      },
      world.store.nextOrdinal(owner),
      {
        type: 'work_given',
        piece: id,
        label: `${root.label}.${number}`,
        parent: root.piece,
        givenBy: giver,
        title: 'A fictional piece',
        brief: 'Reply with the fictional report.',
        definitionOfDone: 'A fictional reply is recorded.',
      },
      1,
    )
    return id
  }

  const reply = () =>
    host.replyToParent(
      {
        piece,
        outcome: 'done',
        summary: 'A fictional completed reply.',
        resourcePaths: [file],
        needsUserAction: false,
      },
      { ownerId: agentCallerId(owner) },
    )
  const replies = () => world.ledger(owner).filter((one) => one.type === 'work_replied')

  it('publishes only its acknowledged reply with the actual returned resource and document ids', async () => {
    const entered = world.gate()
    const acknowledged = world.gate()
    const keep = world.database.work.recordWorkReply.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordWorkReply').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      entered.release()
      await acknowledged.promise
      return result
    })
    const shown = () => world.window.messages.filter(({ event }) => event.type === 'work_replied')
    const replying = reply()
    try {
      await entered.promise
      const resources = world.store.resourcesOf(piece)
      expect(resources).toHaveLength(1)
      expect(replies()).toHaveLength(1)
      expect(shown()).toEqual([])
      acknowledged.release()
      expect(await replying).toMatchObject({
        ok: true,
        delivered: null,
        resources: [resources[0]!.resource],
        resultDocument: resources[0]!.resource,
      })
      expect(shown()).toHaveLength(1)
    } finally {
      acknowledged.release()
      await Promise.allSettled([replying])
    }
  })

  it('checks the current piece at its queued turn before keeping any reply resources', async () => {
    const barrier = world.gate()
    const first = world.database.completions.accept(() => barrier.promise, () => undefined)
    const keep = vi.spyOn(world.database.work, 'recordWorkReply')
    const replying = reply()
    try {
      world.store.append(owner, world.store.nextOrdinal(owner), {
        type: 'work_closed', piece, by: owner,
      }, 2)
      barrier.release()
      expect(await replying).toMatchObject({ ok: false })
      expect(keep).not.toHaveBeenCalled()
      expect(replies()).toEqual([])
      expect(world.store.resourcesOf(piece)).toEqual([])
    } finally {
      barrier.release()
      await Promise.allSettled([first, replying])
    }
  })

  it('finishes a reply already admitted behind an earlier receipt before tearing down its life', async () => {
    const barrier = world.gate()
    const first = world.database.completions.accept(() => barrier.promise, () => undefined)
    const keep = vi.spyOn(world.database.work, 'recordWorkReply')
    const replying = reply()
    const quitting = host.closeAll().then(() => world.closeDatabase())
    try {
      expect(host.closing).toBe(true)
      expect(keep).not.toHaveBeenCalled()
      expect(world.db.open).toBe(true)
      barrier.release()
      expect(await replying).toMatchObject({ ok: true, delivered: null })
      await quitting
      expect(world.db.open).toBe(false)
      host = await world.restart()
      expect(replies()).toHaveLength(1)
      expect(world.store.resourcesOf(piece)).toHaveLength(1)
    } finally {
      barrier.release()
      await Promise.allSettled([first, replying, quitting])
    }
  })

  it('keeps the writer open through a committed reply whose delivery is still held at quit', async () => {
    const giver = await world.open(host, 'giver')
    piece = give(giver, giver)
    const entered = world.gate()
    const deliver = world.gate()
    const delivery = host as unknown as { deliverReply(...args: unknown[]): Promise<unknown> }
    const original = delivery.deliverReply.bind(delivery)
    vi.spyOn(delivery, 'deliverReply').mockImplementationOnce(async (...args) => {
      entered.release()
      await deliver.promise
      return original(...args)
    })
    const replying = reply()
    await entered.promise
    let closed = false
    const quitting = host.closeAll().then(async () => {
      await world.closeDatabase()
      closed = true
    })
    try {
      expect(host.closing).toBe(true)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      deliver.release()
      expect(await replying).toMatchObject({ ok: true })
      await quitting
      expect(world.db.open).toBe(false)
      host = await world.restart()
      expect(replies()).toHaveLength(1)
      expect(
        world.ledger(giver).some(
          (event) =>
            event.type === 'message_queued' && event.text.includes('A fictional completed reply.'),
        ),
      ).toBe(true)
    } finally {
      deliver.release()
      await Promise.allSettled([replying, quitting])
    }
  })

  it('retains native rollback and cause while a later independent reply gets its own attempt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    world.db.exec(`CREATE TRIGGER fictional_reply_resource_failure BEFORE INSERT ON work_resource
      BEGIN SELECT RAISE(ABORT, 'fictional reply resource failure'); END`)
    await expect(reply()).rejects.toMatchObject({
      name: 'RecordWriteFailed',
      cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(replies()).toEqual([])
    expect(world.store.resourcesOf(piece)).toEqual([])
    world.db.exec('DROP TRIGGER fictional_reply_resource_failure')
    expect(await reply()).toMatchObject({ ok: true })
    expect(replies()).toHaveLength(1)
    expect(world.store.resourcesOf(piece)).toHaveLength(1)
  })
})
