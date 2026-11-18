import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('provider rows join the same order as acknowledged work publications', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    owner = await world.open(host, 'writer')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  const update = (title = 'The acknowledged title') => host.updateWork({
    piece: world.store.rootOf(owner)!.piece,
    title,
    status: null,
    on: null,
    brief: null,
    close: false,
    resources: [],
  }, { ownerId: agentCallerId(owner) })

  function holdOrdinaryReceipt() {
    const entered = world.gate()
    const ack = world.gate()
    const write = world.database.work.recordOrdinaryWorkChange.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordOrdinaryWorkChange').mockImplementationOnce(async (input) => {
      const result = await write(input)
      entered.release()
      await ack.promise
      return result
    })
    return { entered, ack }
  }

  async function startHeldTurn(on = host, conversation = owner, profile = 'writer') {
    const turn = world.gate()
    world.turnWait = turn.promise
    await on.send(conversation, 'Complete this fictional provider turn.', world.window)
    await vi.waitFor(() => expect(world.handles.get(profile)?.status()).toBe('working'))
    return turn
  }

  async function releaseProviderTurn(turn: ReturnType<McpRequestWorld['gate']>, profile = 'writer') {
    world.turnWait = null
    turn.release()
    await vi.waitFor(() => expect(world.providerEvents.some(({ profile: whose, event }) =>
      whose === profile && event.type === 'turn')).toBe(true))
    // Let the already-yielded event reach its consumer before checking the held DB receipt.
    await new Promise<void>((resolve) => setImmediate(resolve))
  }

  function traceProviderAndTerminal(conversation: string) {
    const trace: string[] = []
    const append = world.store.append.bind(world.store)
    const terminate = world.store.terminate.bind(world.store)
    vi.spyOn(world.store, 'append').mockImplementation((...args) => {
      if (args[0] === conversation && (args[2].type === 'turn' || args[2].type === 'error'))
        trace.push(args[2].type)
      return append(...args)
    })
    vi.spyOn(world.store, 'terminate').mockImplementation((...args) => {
      if (args[0] === conversation) trace.push('terminate')
      return terminate(...args)
    })
    return trace
  }

  it('does not record or publish a provider ending ahead of an unacknowledged title', async () => {
    const turn = await startHeldTurn()
    const held = holdOrdinaryReceipt()
    const before = world.window.messages.length
    const updating = update()
    try {
      await held.entered.promise
      await releaseProviderTurn(turn)
      expect(world.ledger(owner).some((event) => event.type === 'work_retitled')).toBe(true)
      expect(world.ledger(owner).filter((event) => event.type === 'turn')).toEqual([])
      expect(world.window.messages.slice(before).filter((row) =>
        row.sessionId === owner &&
        (row.event.type === 'work_retitled' || row.event.type === 'turn'))).toEqual([])
      held.ack.release()
      await updating
      await vi.waitFor(() => expect(world.ledger(owner).some((event) =>
        event.type === 'turn' && event.state === 'completed')).toBe(true))
      const shown = world.window.messages.slice(before).filter((row) =>
        row.sessionId === owner &&
        (row.event.type === 'work_retitled' || row.event.type === 'turn'))
      expect(shown.map((row) => row.event.type)).toEqual(['work_retitled', 'turn'])
      expect(shown[1]!.ordinal).toBeGreaterThan(shown[0]!.ordinal)
      const ordinals = world.store.events(owner).map((row) => row.ordinal)
      expect(new Set(ordinals).size).toBe(ordinals.length)
    } finally {
      turn.release()
      held.ack.release()
      await Promise.allSettled([updating])
    }
  })

  it.each(['send', 'queueMessage'] as const)('holds a following %s behind an admitted prior turn', async (door) => {
    const turn = await startHeldTurn()
    const held = holdOrdinaryReceipt()
    const updating = update()
    let sending: Promise<unknown> | undefined
    try {
      await held.entered.promise
      await releaseProviderTurn(turn)
      expect(world.handles.get('writer')?.status()).toBe('idle')
      const send = vi.spyOn(world.handles.get('writer')!, 'send')
      let finished = false
      sending = host[door](owner, 'The later send follows the recorded prior turn.', world.window)
      void sending.then(() => { finished = true })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(send).not.toHaveBeenCalled()
      expect(finished).toBe(false)
      expect(world.ledger(owner).filter((event) => event.type === 'turn')).toEqual([])
      held.ack.release()
      await Promise.all([updating, sending])
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
      const rows = world.store.events(owner)
      const previous = rows.find((row) => row.event.type === 'turn')
      const next = rows.find((row) => row.event.type === 'user_turn' &&
        row.event.text === 'The later send follows the recorded prior turn.')
      expect(previous).toBeDefined()
      expect(next).toBeDefined()
      expect(next!.ordinal).toBeGreaterThan(previous!.ordinal)
      const priorIdle = rows.find((row) => row.ordinal > previous!.ordinal &&
        row.event.type === 'status' && row.event.state === 'idle')
      expect(priorIdle).toBeDefined()
      expect(next!.ordinal).toBeGreaterThan(priorIdle!.ordinal)
    } finally {
      turn.release()
      held.ack.release()
      await Promise.allSettled([updating, ...(sending === undefined ? [] : [sending])])
    }
  })

  it('keeps the next provider write and later command independent of a failed work record', async () => {
    const turn = await startHeldTurn()
    world.db.exec("CREATE TRIGGER fictional_title_failure BEFORE INSERT ON events " +
      "WHEN NEW.type = 'work_retitled' BEGIN SELECT RAISE(ABORT, 'fictional title failure'); END")
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const held = holdOrdinaryReceipt()
    const updating = update()
    const rejected = expect(updating).rejects.toMatchObject({
      name: 'RecordWriteFailed', cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    try {
      await held.entered.promise
      await releaseProviderTurn(turn)
      expect(world.ledger(owner).filter((event) => event.type === 'turn')).toEqual([])
      held.ack.release()
      await rejected
      await vi.waitFor(() => expect(world.ledger(owner).some((event) =>
        event.type === 'turn' && event.state === 'completed')).toBe(true))
      expect(world.ledger(owner).filter((event) => event.type === 'work_retitled')).toEqual([])
      expect(world.ledger(owner).some((event) =>
        event.type === 'error' && event.fatal === true)).toBe(false)
      world.db.exec('DROP TRIGGER fictional_title_failure')
      expect(await update('A later independent title')).toMatchObject({ ok: true })
      expect(world.ledger(owner).filter((event) => event.type === 'work_retitled')).toHaveLength(1)
    } finally {
      turn.release()
      held.ack.release()
      await Promise.allSettled([updating, rejected])
    }
  })

  it('orders another host using the same writer behind the held frontend receipt', async () => {
    const other = await world.host()
    const conversation = await world.open(other, 'other')
    const turn = await startHeldTurn(other, conversation, 'other')
    const held = holdOrdinaryReceipt()
    const before = world.window.messages.length
    const updating = update()
    try {
      await held.entered.promise
      await releaseProviderTurn(turn, 'other')
      expect(world.ledger(conversation).filter((event) => event.type === 'turn')).toEqual([])
      held.ack.release()
      await updating
      await vi.waitFor(() => expect(world.ledger(conversation).some((event) =>
        event.type === 'turn' && event.state === 'completed')).toBe(true))
      const shown = world.window.messages.slice(before).filter((row) =>
        (row.sessionId === owner && row.event.type === 'work_retitled') ||
        (row.sessionId === conversation && row.event.type === 'turn'))
      expect(shown.map((row) => row.event.type)).toEqual(['work_retitled', 'turn'])
    } finally {
      turn.release()
      held.ack.release()
      await Promise.allSettled([updating])
    }
  })

  it('joins the queued provider ending on quit without putting provider close in the order', async () => {
    const turn = await startHeldTurn()
    const held = holdOrdinaryReceipt()
    const updating = update()
    let closing: Promise<void> | undefined
    let closed = false
    try {
      await held.entered.promise
      await releaseProviderTurn(turn)
      closing = host.closeAll().then(() => { closed = true })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      held.ack.release()
      await Promise.all([updating, closing])
      expect(closed).toBe(true)
      expect(world.ledger(owner).some((event) => event.type === 'work_retitled')).toBe(true)
      expect(world.ledger(owner).some((event) =>
        event.type === 'turn' && event.state === 'completed')).toBe(true)
      expect(world.db.open).toBe(true)
    } finally {
      turn.release()
      held.ack.release()
      await Promise.allSettled([updating, ...(closing === undefined ? [] : [closing])])
    }
  })

  it('finishes an admitted provider frame before local Close records its terminal state', async () => {
    const other = await world.host(1)
    const conversation = await world.open(other, 'other')
    const turn = await startHeldTurn(other, conversation, 'other')
    const held = holdOrdinaryReceipt()
    const trace = traceProviderAndTerminal(conversation)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const providerClose = vi.spyOn(world.handles.get('other')!, 'close')
    const updating = update()
    let closing: Promise<void> | undefined
    let closed = false
    try {
      await held.entered.promise
      await releaseProviderTurn(turn, 'other')
      closing = other.close(conversation, world.window).then(() => { closed = true })
      await vi.waitFor(() => expect(warning.mock.calls.some(([line]) =>
        String(line).includes(`runtime session ${conversation} did not drain within 1ms`))).toBe(true))
      expect(providerClose).toHaveBeenCalledOnce()
      expect(trace).toEqual([])
      expect(closed).toBe(false)
      held.ack.release()
      await Promise.all([updating, closing])
      expect(trace).toEqual(['turn', 'terminate'])
      expect(world.ledger(conversation).filter((row) => row.type === 'turn')).toMatchObject([
        { type: 'turn', state: 'completed' },
      ])
      expect(closed).toBe(true)
      expect(world.db.open).toBe(true)
    } finally {
      turn.release()
      held.ack.release()
      await Promise.allSettled([updating, ...(closing === undefined ? [] : [closing])])
    }
  })

  it('joins an already-admitted stream failure before local Close records its terminal state', async () => {
    const other = await world.host(1)
    const conversation = await world.open(other, 'other')
    const turn = world.gate()
    const failed = world.gate()
    world.turnWait = turn.promise.then(() => {
      failed.release()
      throw new Error('fictional admitted stream failure')
    })
    await other.send(conversation, 'Reach the controlled stream failure.', world.window)
    await vi.waitFor(() => expect(world.handles.get('other')?.status()).toBe('working'))
    const held = holdOrdinaryReceipt()
    const trace = traceProviderAndTerminal(conversation)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const providerClose = vi.spyOn(world.handles.get('other')!, 'close')
    const updating = update()
    let closing: Promise<void> | undefined
    try {
      await held.entered.promise
      world.turnWait = null
      turn.release()
      await failed.promise
      await new Promise<void>((resolve) => setImmediate(resolve))
      closing = other.close(conversation, world.window)
      await vi.waitFor(() => expect(warning.mock.calls.some(([line]) =>
        String(line).includes(`runtime session ${conversation} did not drain within 1ms`))).toBe(true))
      expect(providerClose).toHaveBeenCalledOnce()
      expect(trace).toEqual([])
      held.ack.release()
      await Promise.all([updating, closing])
      expect(trace).toEqual(['error', 'terminate'])
      expect(world.ledger(conversation).filter((row) => row.type === 'error')).toMatchObject([
        { type: 'error', fatal: true, message: 'event stream failed: fictional admitted stream failure' },
      ])
    } finally {
      turn.release()
      held.ack.release()
      await Promise.allSettled([updating, ...(closing === undefined ? [] : [closing])])
    }
  })

  it('releases frame ownership after a sink failure so its fatal frame and teardown can finish', async () => {
    const turn = await startHeldTurn()
    const send = world.window.send.bind(world.window)
    let refused = false
    vi.spyOn(world.window, 'send').mockImplementation((row) => {
      if (row.sessionId === owner && row.event.type === 'turn' && !refused) {
        refused = true
        throw new Error('fictional provider publication failure')
      }
      send(row)
    })
    await releaseProviderTurn(turn)
    await vi.waitFor(() => expect(world.ledger(owner).some((row) =>
      row.type === 'error' && row.fatal === true &&
      row.message === 'event stream failed: fictional provider publication failure')).toBe(true))
    await host.close(owner, world.window)
    expect(refused).toBe(true)
    expect(world.ledger(owner).filter((row) => row.type === 'turn')).toHaveLength(1)
    expect(world.store.recordedOne(owner)?.status).toBe('errored')
  })

  it('does not admit a late stream failure into the resumed life after local Close finished', async () => {
    const other = await world.host(1)
    const conversation = await world.open(other, 'other')
    const turn = world.gate()
    const failed = world.gate()
    world.turnWait = turn.promise.then(() => {
      failed.release()
      throw new Error('fictional late stream failure')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await other.send(conversation, 'Keep the old iterator behind its gate.', world.window)
    await vi.waitFor(() => expect(world.handles.get('other')?.status()).toBe('working'))
    try {
      await other.close(conversation, world.window)
      world.turnWait = null
      await other.resumeSession(conversation, world.window)
      const before = world.window.messages.length
      turn.release()
      await failed.promise
      await new Promise<void>((resolve) => setImmediate(resolve))
      await world.database.completions.drain()
      expect(world.ledger(conversation).some((row) => row.type === 'error' &&
        row.message.includes('fictional late stream failure'))).toBe(false)
      expect(world.window.messages.slice(before).some((row) => row.sessionId === conversation &&
        row.event.type === 'error' && row.event.message.includes('fictional late stream failure'))).toBe(false)
      await other.send(conversation, 'The resumed life still records its own work.', world.window)
      await vi.waitFor(() => expect(world.ledger(conversation).some((row) =>
        row.type === 'turn' && row.state === 'completed')).toBe(true))
      const ordinals = world.store.events(conversation).map((row) => row.ordinal)
      expect(new Set(ordinals).size).toBe(ordinals.length)
    } finally {
      turn.release()
    }
  })
})
