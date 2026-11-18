import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

const request = {
  title: 'A fictional personal result',
  brief: 'Read the fictional notes and record the result.',
  definition_of_done: 'The fictional result has been recorded.',
}

describe('personal work owns its queued decision, native receipt and remaining notice', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string
  let file: string
  let turn: ReturnType<McpRequestWorld['gate']>

  beforeEach(async () => {
    world = mcpRequestWorld()
    turn = world.gate()
    world.turnWait = turn.promise
    host = await world.host()
    owner = await world.open(host)
    file = join(world.work, 'fictional-personal.md')
    writeFileSync(file, 'Fictional personal input.')
    await host.send(owner, 'Please take on this fictional personal request.', world.window)
    await vi.waitFor(() => expect(world.handles.get('writer')?.status()).toBe('working'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  const take = (piece?: string) =>
    host.takeOnWork(
      { ...request, inputs: [file], ...(piece === undefined ? {} : { piece }) },
      { ownerId: agentCallerId(owner) },
    )
  const given = () => world.ledger(owner).filter((one) => one.type === 'work_given')

  function holdReceipt() {
    const entered = world.gate()
    const acknowledged = world.gate()
    const keep = world.database.work.recordPersonalWork.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordPersonalWork').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      entered.release()
      await acknowledged.promise
      return result
    })
    return { entered, acknowledged }
  }

  it('publishes the actual piece and input only after the native receipt is acknowledged', async () => {
    const held = holdReceipt()
    const shown = () => world.window.messages.filter(({ event }) => event.type === 'work_given')
    const taking = take()
    try {
      await held.entered.promise
      const event = given()[0]!
      expect(world.store.resourcesOf(event.piece)).toHaveLength(1)
      expect(shown()).toEqual([])
      held.acknowledged.release()
      expect(await taking).toMatchObject({ ok: true, piece: event.piece, label: event.label })
      expect(shown()).toHaveLength(1)
      expect(world.store.piecesOwnedBy(owner).find((row) => row.piece === event.piece)).toMatchObject({
        definitionOfDone: request.definition_of_done,
      })
    } finally {
      held.acknowledged.release()
      await Promise.allSettled([taking])
    }
  })

  it('reads the named parent at its queued turn rather than using its previous ownership', async () => {
    const other = 'fictional-other-owner'
    world.store.create({
      id: other, provider: 'claude', profileId: 'other', cwd: world.work,
      approvalMode: 'auto', parentSessionId: owner,
    })
    const parent = world.store.rootOf(owner)!
    const barrier = world.gate()
    const first = world.database.completions.accept(() => barrier.promise, () => undefined)
    const record = vi.spyOn(world.database.work, 'recordPersonalWork')
    const taking = take(parent.piece)
    try {
      world.db.prepare('UPDATE work SET owner_session_id = ? WHERE id = ?').run(other, parent.piece)
      barrier.release()
      expect(await taking).toMatchObject({ ok: false, rail: 'malformed-request' })
      expect(record).not.toHaveBeenCalled()
      expect(given()).toEqual([])
    } finally {
      barrier.release()
      await Promise.allSettled([first, taking])
    }
  })

  it('does not use a personal turn that ended while the command waited for its queued turn', async () => {
    const barrier = world.gate()
    const first = world.database.completions.accept(() => barrier.promise, () => undefined)
    const record = vi.spyOn(world.database.work, 'recordPersonalWork')
    const taking = take()
    try {
      world.turnWait = null
      turn.release()
      await vi.waitFor(() => expect(world.handles.get('writer')?.status()).not.toBe('working'))
      barrier.release()
      expect(await taking).toMatchObject({ ok: false, rail: 'no-work-of-your-own' })
      expect(record).not.toHaveBeenCalled()
      expect(given()).toEqual([])
    } finally {
      turn.release()
      barrier.release()
      await Promise.allSettled([first, taking])
    }
  })

  it('joins a committed personal-work receipt at quit before closing the writer', async () => {
    const held = holdReceipt()
    const taking = take()
    await held.entered.promise
    world.turnWait = null
    turn.release()
    let closed = false
    const quitting = host.closeAll().then(async () => {
      await world.closeDatabase()
      closed = true
    })
    try {
      expect(host.closing).toBe(true)
      await expect(take()).rejects.toMatchObject({ unavailable: 'shutting-down' })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      held.acknowledged.release()
      const result = await taking
      expect(result).toMatchObject({ ok: true })
      await quitting
      host = await world.restart()
      expect(given()).toHaveLength(1)
      if (!result.ok) throw new Error('fictional personal work was refused')
      expect(world.store.resourcesOf(result.piece)).toHaveLength(1)
    } finally {
      held.acknowledged.release()
      await Promise.allSettled([taking, quitting])
    }
  })

  it('keeps the writer open through the original best-effort giver notice after the receipt', async () => {
    const giver = await world.open(host, 'giver')
    world.db.prepare('UPDATE provider_session SET parent_session_id = ? WHERE id = ?').run(giver, owner)
    const entered = world.gate()
    const delivered = world.gate()
    const queue = host.queueMessage.bind(host)
    let notice: 'sent' | 'held' | null = null
    vi.spyOn(host, 'queueMessage').mockImplementationOnce(async (...args) => {
      const result = await queue(...args)
      notice = result.outcome === 'sent' ? 'sent' : 'held'
      entered.release()
      await delivered.promise
      return result
    })
    const taking = take()
    await entered.promise
    world.turnWait = null
    turn.release()
    let closed = false
    const quitting = host.closeAll().then(async () => {
      await world.closeDatabase()
      closed = true
    })
    try {
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      delivered.release()
      expect(notice).not.toBeNull()
      expect(await taking).toMatchObject({ ok: true, notice })
      await quitting
      host = await world.restart()
      expect(given()).toHaveLength(1)
      expect(JSON.stringify(world.ledger(giver))).toContain(request.title)
    } finally {
      delivered.release()
      await Promise.allSettled([taking, quitting])
    }
  })

  it('keeps the native failure raw and rolls back before a later independent take succeeds', async () => {
    const cause = new Error('fictional personal-work insert failure')
    vi.spyOn(world.store, 'recordGive').mockImplementationOnce(() => { throw cause })
    await expect(take()).rejects.toBe(cause)
    expect(given()).toEqual([])
    const result = await take()
    expect(result).toMatchObject({ ok: true })
    expect(given()).toHaveLength(1)
    if (!result.ok) throw new Error('fictional personal work was refused')
    expect(world.store.resourcesOf(result.piece)).toHaveLength(1)
  })
})
