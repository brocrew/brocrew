import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { RuntimeHost, RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

type States = Parameters<NonNullable<RuntimeHostDeps['statesMoved']>>[0]

describe('deferred file publications join their admitted native receipt', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string
  let piece: string
  let file: string
  let first: States[]
  let other: States[]

  beforeEach(async () => {
    world = mcpRequestWorld()
    first = []
    other = []
    host = await world.host(undefined, (message) => first.push(message))
    owner = await world.open(host, 'writer')
    await world.host(undefined, (message) => other.push(message))
    piece = world.store.rootOf(owner)!.piece
    file = join(world.work, 'fictional-ordered-publication.md')
    writeFileSync(file, 'A fictional file whose publication waits for the native result.')
    await vi.waitFor(() => expect(world.window.messages.some(({ sessionId, event }) =>
      sessionId === owner && event.type === 'status' && event.state === 'idle')).toBe(true))
    await new Promise<void>((resolve) => setImmediate(resolve))
    await world.database.completions.drain()
    first.length = 0
    other.length = 0
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  function update() {
    return host.updateWork({
      piece, title: null, status: null, on: null, brief: null, close: false, resources: [file],
    }, { ownerId: agentCallerId(owner) })
  }

  function holdResourceReceipt(rejectAfterCommit?: Error) {
    const entered = world.gate()
    const ack = world.gate()
    const keep = world.database.work.keepWorkResources.bind(world.database.work)
    vi.spyOn(world.database.work, 'keepWorkResources').mockImplementationOnce(async (input) => {
      const resources = await keep(input)
      entered.release()
      await ack.promise
      if (rejectAfterCommit !== undefined) throw rejectAfterCommit
      return resources
    })
    return { entered, ack }
  }

  const files = (messages: readonly States[]) => messages.flatMap(({ kept }) => kept)

  it('keeps both same-writer Hosts behind a held native ACK, then publishes the real file once', async () => {
    const held = holdResourceReceipt()
    const updating = update()
    try {
      await held.entered.promise
      const resources = world.store.resourcesOf(piece)
      expect(resources).toHaveLength(1)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(files(first)).toEqual([])
      expect(files(other)).toEqual([])
      held.ack.release()
      expect(await updating).toMatchObject({ ok: true })
      await vi.waitFor(() => {
        expect(files(first).map(({ resourceId }) => resourceId)).toEqual([resources[0]!.resource])
        expect(files(other).map(({ resourceId }) => resourceId)).toEqual([resources[0]!.resource])
      })
    } finally {
      held.ack.release()
      await Promise.allSettled([updating])
    }
  })

  it('publishes a committed prefix after its receipt rejects and leaves later flushes independent', async () => {
    const failure = new Error('fictional failure after the native resource commit')
    const held = holdResourceReceipt(failure)
    const updating = update()
    const rejected = expect(updating).rejects.toBe(failure)
    try {
      await held.entered.promise
      const resources = world.store.resourcesOf(piece)
      expect(resources).toHaveLength(1)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(files(first)).toEqual([])
      expect(files(other)).toEqual([])
      held.ack.release()
      await rejected
      await vi.waitFor(() => {
        expect(files(first).map(({ resourceId }) => resourceId)).toEqual([resources[0]!.resource])
        expect(files(other).map(({ resourceId }) => resourceId)).toEqual([resources[0]!.resource])
      })
      file = join(world.work, 'fictional-next-publication.md')
      writeFileSync(file, 'The independent next operation still publishes its own file.')
      expect(await update()).toMatchObject({ ok: true })
      await vi.waitFor(() => {
        expect(files(first)).toHaveLength(2)
        expect(files(other)).toHaveLength(2)
      })
      expect(new Set(files(first).map(({ resourceId }) => resourceId)).size).toBe(2)
      expect(new Set(files(other).map(({ resourceId }) => resourceId)).size).toBe(2)
    } finally {
      held.ack.release()
      await Promise.allSettled([updating, rejected])
    }
  })
})
