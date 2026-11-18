import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('MCP preflight keeps its read, decision answer and in-flight mark in order', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let asker: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    asker = await world.open(host)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  async function ask(url: string) {
    const tool = agentToolsFor(host, asker).tools.find((one) => one.name === 'request_mcp_server')!
    const answer = await tool.call({
      name: 'fictional-notes', url, reaches: 'Read fictional notes.', who_gets_it: 'everyone',
    })
    expect(answer.structured).toMatchObject({ outcome: 'ok' })
    return answer.structured!.request as string
  }

  const decide = (requestId: string, approve = true) => executeRuntimeCommand(host, world.window, {
    kind: 'decideMcpServerRequest', requestId, approve,
  })
  const endings = () => world.ledger(asker).filter((event) => event.type === 'mcp_server_request_settled')
  const marks = () => (host as unknown as {
    mcpServerRequestsBeingDecided: Map<string, Promise<unknown>>
  }).mcpServerRequestsBeingDecided

  it('keeps the initial request-read failure raw before any decision mark or later name lookup', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const cause = new Error('fictional initial request read failure')
    vi.spyOn(world.database.work, 'mcpServerRequest').mockRejectedValueOnce(cause)
    const nameRead = vi.spyOn(world.database.work, 'mcpServerNameIsRegistered')
    await expect(decide(id)).rejects.toBe(cause)
    expect(marks().has(id)).toBe(false)
    expect(nameRead).not.toHaveBeenCalled()
    expect(endings()).toEqual([])
    expect(server.requests).toBe(0)
    expect(await decide(id, false)).toMatchObject({ outcome: 'taken' })
    expect(endings()).toMatchObject([{ requestId: id, ending: 'refused' }])
  })

  it.each([true, false])('keeps the original initial gone answer when wasMade=%s', async (wasMade) => {
    const server = await world.server()
    const id = await ask(server.url)
    if (wasMade) expect(await decide(id, false)).toMatchObject({ outcome: 'taken' })
    const requestId = wasMade ? id : 'msreq_never_made'
    const read = vi.spyOn(world.database.work, 'mcpServerRequest')
    const nameRead = vi.spyOn(world.database.work, 'mcpServerNameIsRegistered')
    expect(await decide(requestId)).toEqual({
      outcome: 'refused', stillOpen: false,
      reason: wasMade
        ? 'somebody answered that request first'
        : 'there is no request waiting by that name, so nothing was registered',
    })
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith(requestId)
    expect(nameRead).not.toHaveBeenCalled()
    expect(marks().has(requestId)).toBe(false)
    expect(endings()).toHaveLength(wasMade ? 1 : 0)
    expect(server.requests).toBe(0)
  })

  it('awaits the initial request acknowledgement before marking, looking up the name or discovering', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const entered = world.gate()
    const ack = world.gate()
    const read = world.database.work.mcpServerRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'mcpServerRequest').mockImplementationOnce(async (requestId) => {
      const row = await read(requestId)
      entered.release()
      await ack.promise
      return row
    })
    const nameRead = vi.spyOn(world.database.work, 'mcpServerNameIsRegistered')
    const deciding = decide(id)
    await entered.promise
    try {
      expect(marks().has(id)).toBe(false)
      expect(nameRead).not.toHaveBeenCalled()
      expect(server.requests).toBe(0)
      expect(endings()).toEqual([])
      ack.release()
      expect(await deciding).toMatchObject({ outcome: 'taken' })
      expect(endings()).toMatchObject([{ requestId: id, ending: 'approved' }])
      expect(marks().has(id)).toBe(false)
    } finally {
      ack.release()
      await Promise.allSettled([deciding])
    }
  })

  it('forms the original preflight-read failure, clears its mark and permits the next independent press', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const cause = new Error('fictional preflight registry failure')
    vi.spyOn(world.database.work, 'mcpServerNameIsRegistered').mockRejectedValueOnce(cause)
    expect(await decide(id)).toEqual({
      outcome: 'refused',
      reason: 'BroCrew could not record that decision, so nothing changed: fictional preflight registry failure. Press it again, or refuse it.',
      stillOpen: true,
    })
    expect(server.requests).toBe(0)
    expect(marks().has(id)).toBe(false)
    expect(endings()).toEqual([])
    expect(world.store.externalMcpServers()).toEqual([])
    expect(world.store.mcpServerRequestsWaiting().map((one) => one.requested.requestId)).toEqual([id])
    expect(await decide(id, false)).toMatchObject({ outcome: 'taken', reason: 'Refused. Nothing was registered.' })
    expect(endings()).toMatchObject([{ requestId: id, ending: 'refused' }])
    expect(world.store.mcpServerRequestsWaiting()).toEqual([])
    expect(marks().has(id)).toBe(false)
  })

  it('keeps a held preflight acknowledgement ahead of discovery and a duplicate press', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const entered = world.gate()
    const ack = world.gate()
    const read = world.database.work.mcpServerNameIsRegistered.bind(world.database.work)
    vi.spyOn(world.database.work, 'mcpServerNameIsRegistered').mockImplementationOnce(async (name) => {
      const present = await read(name)
      entered.release()
      await ack.promise
      return present
    })
    const first = decide(id)
    await entered.promise
    const duplicate = decide(id)
    let duplicateFinished = false
    void duplicate.then(() => { duplicateFinished = true })
    try {
      expect(marks().has(id)).toBe(true)
      expect(server.requests).toBe(0)
      expect(endings()).toEqual([])
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(duplicateFinished).toBe(false)
      ack.release()
      expect(await duplicate).toEqual({
        outcome: 'refused',
        reason: 'that request is being decided right now, so this press did nothing',
        stillOpen: true,
      })
      expect(await first).toMatchObject({ outcome: 'taken' })
      expect(endings()).toMatchObject([{ requestId: id, ending: 'approved' }])
      expect(world.store.externalMcpServers()).toMatchObject([{ name: 'fictional-notes' }])
      expect(marks().has(id)).toBe(false)
    } finally {
      ack.release()
      await Promise.allSettled([first, duplicate])
    }
  })
})
