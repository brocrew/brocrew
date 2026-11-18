import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('manual MCP registration keeps each request acknowledgement and publication frontier', () => {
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

  function request(requestId: string) {
    world.store.append(asker, world.store.nextOrdinal(asker), {
      type: 'mcp_server_requested', requestId, name: 'fictional-notes',
      url: 'http://localhost:8765/mcp', reaches: 'Read fictional notes.',
      whoGetsIt: 'everyone', requestedBy: 'writer',
    }, 500)
  }

  const endings = () => world.ledger(asker).filter((one) => one.type === 'mcp_server_request_settled')
  const shown = () => world.window.messages.filter(({ event }) => event.type === 'mcp_server_request_settled')
  const add = (url: string) => host.registerExternalMcpServer({ name: 'fictional-notes', url, reach: 'everyone' })

  function notices() {
    const seam = host as unknown as { tellTheAsker(conversation: string, text: string): boolean }
    return vi.spyOn(seam, 'tellTheAsker')
  }

  it('does not start a request settlement or publication before the registration acknowledgement', async () => {
    request('msreq_first')
    const server = await world.server()
    const entered = world.gate()
    const ack = world.gate()
    const register = world.database.work.registerManualMcpServer.bind(world.database.work)
    vi.spyOn(world.database.work, 'registerManualMcpServer').mockImplementation(async (input) => {
      const done = await register(input)
      entered.release()
      await ack.promise
      return done
    })
    const settle = vi.spyOn(world.database.work, 'recordMcpSettlement')
    const nameRead = vi.spyOn(world.database.work, 'mcpServerNameIsRegistered')
    const notice = notices()
    const adding = add(server.url)
    await entered.promise
    try {
      expect(world.store.externalMcpServers()).toMatchObject([{ name: 'fictional-notes' }])
      expect(settle).not.toHaveBeenCalled()
      expect(endings()).toEqual([])
      expect(shown()).toEqual([])
      expect(notice).not.toHaveBeenCalled()
      ack.release()
      expect(await adding).toMatchObject({ name: 'fictional-notes' })
      expect(endings()).toMatchObject([{ requestId: 'msreq_first', ending: 'superseded' }])
      expect(shown()).toHaveLength(1)
      expect(notice).toHaveBeenCalledTimes(1)
      expect(nameRead).not.toHaveBeenCalled()
    } finally {
      ack.release()
      await Promise.allSettled([adding])
    }
  })

  it('publishes and attempts the first notice before starting the next native request', async () => {
    request('msreq_first')
    request('msreq_second')
    const ids = world.store.mcpServerRequestsWaiting().map((one) => one.requested.requestId)
    const server = await world.server()
    const entered = world.gate()
    const ack = world.gate()
    const trace: string[] = []
    const settle = world.database.work.recordMcpSettlement.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMcpSettlement').mockImplementation(async (input) => {
      trace.push(`native:${input.waiting.requested.requestId}`)
      const done = await settle(input)
      if (input.waiting.requested.requestId === ids[0]) {
        entered.release()
        await ack.promise
      }
      return done
    })
    const send = world.window.send.bind(world.window)
    vi.spyOn(world.window, 'send').mockImplementation((message) => {
      if (message.event.type === 'mcp_server_request_settled') trace.push(`publish:${message.event.requestId}`)
      send(message)
    })
    const seam = host as unknown as { tellTheAsker(conversation: string, text: string): boolean }
    const realTell = seam.tellTheAsker.bind(seam)
    vi.spyOn(seam, 'tellTheAsker').mockImplementation((conversation, text) => {
      trace.push(`notice:${ids.find((id) => text.includes(id))}`)
      return realTell(conversation, text)
    })
    const adding = add(server.url)
    await entered.promise
    try {
      expect(trace).toEqual([`native:${ids[0]}`])
      expect(endings()).toHaveLength(1)
      ack.release()
      await adding
      expect(trace).toEqual([
        `native:${ids[0]}`, `publish:${ids[0]}`, `notice:${ids[0]}`,
        `native:${ids[1]}`, `publish:${ids[1]}`, `notice:${ids[1]}`,
      ])
    } finally {
      ack.release()
      await Promise.allSettled([adding])
    }
  })

  it('still attempts the notice and later request after the first publication throws', async () => {
    request('msreq_first')
    request('msreq_second')
    const ids = world.store.mcpServerRequestsWaiting().map((one) => one.requested.requestId)
    const server = await world.server()
    const cause = new Error('fictional manual publication failure')
    const send = world.window.send.bind(world.window)
    let failed = false
    vi.spyOn(world.window, 'send').mockImplementation((message) => {
      if (!failed && message.event.type === 'mcp_server_request_settled') {
        failed = true
        throw cause
      }
      send(message)
    })
    const notice = notices()
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await add(server.url)).toMatchObject({ name: 'fictional-notes' })
    expect(endings()).toHaveLength(2)
    expect(notice.mock.calls.map(([, text]) => ids.find((id) => text.includes(id)))).toEqual(ids)
    expect(warning).toHaveBeenCalledWith(
      `runtime host settled MCP server request ${ids[0]} but could not show it: fictional manual publication failure`,
    )
    expect(world.store.mcpServerRequestsWaiting()).toEqual([])
  })

  it('keeps registration and later requests when one settlement rolls back, then permits its next attempt', async () => {
    request('msreq_first')
    request('msreq_second')
    const ids = world.store.mcpServerRequestsWaiting().map((one) => one.requested.requestId)
    const server = await world.server()
    const cause = new Error('fictional manual append failure')
    vi.spyOn(world.store, 'append').mockImplementationOnce(() => { throw cause })
    const notice = notices()
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const row = await add(server.url)
    expect(world.store.externalMcpServers()).toEqual([row])
    expect(endings()).toMatchObject([{ requestId: ids[1], ending: 'superseded' }])
    expect(world.store.mcpServerRequestsWaiting().map((one) => one.requested.requestId)).toEqual([ids[0]])
    expect(notice).toHaveBeenCalledTimes(1)
    expect(warning).toHaveBeenCalledWith(
      `runtime host registered fictional-notes but could not take down request ${ids[0]}: fictional manual append failure`,
    )
    world.store.removeExternalMcpServer(row.id)
    await add(server.url)
    expect(endings()).toHaveLength(2)
    expect(world.store.mcpServerRequestsWaiting()).toEqual([])
    expect(notice).toHaveBeenCalledTimes(2)
  })

  it('returns the registered row and original warning after waiting selection fails', async () => {
    request('msreq_first')
    const server = await world.server()
    const cause = new Error('fictional manual waiting read failure')
    vi.spyOn(world.store, 'mcpServerRequestsWaiting').mockImplementationOnce(() => { throw cause })
    const settle = vi.spyOn(world.database.work, 'recordMcpSettlement')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const row = await add(server.url)
    expect(world.store.externalMcpServers()).toEqual([row])
    expect(settle).not.toHaveBeenCalled()
    expect(endings()).toEqual([])
    expect(warning).toHaveBeenCalledWith(
      'runtime host registered fictional-notes but could not read the requests it takes down: fictional manual waiting read failure',
    )
    host = await world.restart()
    expect(world.store.externalMcpServers()).toEqual([row])
    expect(world.store.mcpServerRequestsWaiting()).toHaveLength(1)
  })

  it.each([false, true])('does not hold registration on starting arrival; removed=%s uses fresh name facts', async (removed) => {
    request('msreq_first')
    const server = await world.server()
    await host.close(asker, world.window)
    const arrival = world.gate()
    world.startWait = arrival.promise
    const starting = host.resumeSession(asker, world.window)
    await expect.poll(() => world.launches.length).toBe(2)
    const settle = vi.spyOn(world.database.work, 'recordMcpSettlement')
    try {
      const row = await add(server.url)
      expect(endings()).toEqual([])
      expect(settle).toHaveBeenCalledTimes(1)
      expect(settle.mock.calls[0]![0].asker).toEqual({ is: 'starting' })
      if (removed) world.store.removeExternalMcpServer(row.id)
      const waiting = vi.spyOn(world.store, 'mcpServerRequestsWaiting')
      if (removed) waiting.mockImplementation(() => { throw new Error('absent name must skip request lookup') })
      world.startWait = null
      arrival.release()
      await starting
      const seam = host as unknown as { workCommandsInFlight: Set<Promise<unknown>> }
      await expect.poll(() => seam.workCommandsInFlight.size).toBe(0)
      if (removed) {
        expect(settle).toHaveBeenCalledTimes(1)
        expect(waiting).not.toHaveBeenCalled()
        expect(endings()).toEqual([])
      } else {
        expect(settle).toHaveBeenCalledTimes(2)
        expect(settle.mock.calls[1]![0].asker.is).toBe('ready')
        expect(endings()).toMatchObject([{ requestId: 'msreq_first', ending: 'superseded' }])
      }
    } finally {
      world.startWait = null
      arrival.release()
      await Promise.allSettled([starting])
    }
  })

  it.each(['registry', 'waiting'] as const)(
    'keeps the deferred name-first %s failure boundary and original warning',
    async (failedAt) => {
      request('msreq_first')
      const server = await world.server()
      await host.close(asker, world.window)
      const arrival = world.gate()
      world.startWait = arrival.promise
      const starting = host.resumeSession(asker, world.window)
      await expect.poll(() => world.launches.length).toBe(2)
      try {
        const row = await add(server.url)
        const cause = new Error(`fictional deferred ${failedAt} failure`)
        const trace: string[] = []
        const readName = world.database.work.mcpServerNameIsRegistered.bind(world.database.work)
        vi.spyOn(world.database.work, 'mcpServerNameIsRegistered').mockImplementation(async (name) => {
          trace.push('registry')
          if (failedAt === 'registry') throw cause
          const registered = await readName(name)
          trace.push('registry-ack')
          return registered
        })
        const record = world.database.work.recordMcpSettlement.bind(world.database.work)
        const settle = vi.spyOn(world.database.work, 'recordMcpSettlement').mockImplementation((input) => {
          trace.push('settle')
          expect(input.asker.is).toBe('ready')
          return record(input)
        })
        const waiting = vi.spyOn(world.store, 'mcpServerRequestsWaiting').mockImplementationOnce(() => {
          trace.push('waiting')
          throw cause
        })
        const notice = notices()
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        world.startWait = null
        arrival.release()
        await starting
        const seam = host as unknown as { workCommandsInFlight: Set<Promise<unknown>> }
        await expect.poll(() => seam.workCommandsInFlight.size).toBe(0)
        expect(trace).toEqual(failedAt === 'registry'
          ? ['registry']
          : ['registry', 'registry-ack', 'settle', 'waiting'])
        expect(settle).toHaveBeenCalledTimes(failedAt === 'registry' ? 0 : 1)
        expect(waiting).toHaveBeenCalledTimes(failedAt === 'registry' ? 0 : 1)
        expect(notice).not.toHaveBeenCalled()
        expect(endings()).toEqual([])
        expect(world.store.externalMcpServers()).toEqual([row])
        expect(warning).toHaveBeenCalledWith(
          `runtime host registered fictional-notes but could not take down request msreq_first: ${cause.message}`,
        )
      } finally {
        world.startWait = null
        arrival.release()
        await Promise.allSettled([starting])
      }
    },
  )
})
