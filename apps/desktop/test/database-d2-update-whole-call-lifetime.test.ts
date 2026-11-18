import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newWorkId } from '../src/main/db/ids'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('update-work owns its postcommit delivery through quit', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string
  let giver: string
  let piece: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    owner = await world.open(host)
    giver = await world.open(host, 'giver')
    const root = world.store.rootOf(giver)!
    const number = world.store.numberUnder(root.piece)
    piece = newWorkId()
    world.store.recordGive(
      {
        piece,
        parent: root.piece,
        number,
        owner,
        givenBy: giver,
        title: 'A fictional update',
        brief: 'Read the fictional notes.',
        folder: null,
        inputs: [],
      },
      world.store.nextOrdinal(owner),
      {
        type: 'work_given',
        piece,
        label: `${root.label}.${number}`,
        parent: root.piece,
        givenBy: giver,
        title: 'A fictional update',
        brief: 'Read the fictional notes.',
        definitionOfDone: 'The fictional result is recorded.',
      },
      1,
    )
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  const update = () =>
    host.updateWork(
      {
        piece,
        title: null,
        status: null,
        on: null,
        brief: 'Keep the fictional result and its explanation.',
        close: false,
        resources: [],
      },
      { ownerId: agentCallerId(giver) },
    )

  it.each([false, true])('joins the accepted notice before closing the writer (notice rejects=%s)', async (fails) => {
    const entered = world.gate()
    const notice = world.gate()
    const cause = new Error('fictional new-brief delivery failure')
    const delivery = host as unknown as {
      tellItsOwnerItsNewBrief(...args: unknown[]): Promise<unknown>
    }
    const original = delivery.tellItsOwnerItsNewBrief.bind(delivery)
    vi.spyOn(delivery, 'tellItsOwnerItsNewBrief').mockImplementationOnce(async (...args) => {
      entered.release()
      await notice.promise
      if (fails) throw cause
      return original(...args)
    })
    const updating = update()
    const result = fails
      ? expect(updating).rejects.toBe(cause)
      : expect(updating).resolves.toMatchObject({ ok: true, piece, rebriefed: true })
    let closed = false
    let quitting: Promise<void> | undefined
    try {
      await entered.promise
      expect(world.ledger(owner).filter((event) => event.type === 'work_rebriefed')).toHaveLength(1)
      quitting = host.closeAll().then(async () => {
        await world.closeDatabase()
        closed = true
      })
      expect(host.closing).toBe(true)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      notice.release()
      await result
      await quitting
      expect(closed).toBe(true)
      expect(world.db.open).toBe(false)
      host = await world.restart()
      expect(world.ledger(owner).filter((event) => event.type === 'work_rebriefed')).toHaveLength(1)
    } finally {
      notice.release()
      await Promise.allSettled([updating, result, ...(quitting === undefined ? [] : [quitting])])
    }
  })

  it('rejects a fresh update after quit admission before any update write', async () => {
    await host.closeAll()
    const before = world.ledger(owner)
    const append = vi.spyOn(world.store, 'append')
    await expect(update()).rejects.toThrow('BroCrew is shutting down')
    expect(append).not.toHaveBeenCalled()
    expect(world.ledger(owner)).toEqual(before)
  })
})
