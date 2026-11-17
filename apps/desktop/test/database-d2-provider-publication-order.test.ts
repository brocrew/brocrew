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
    host = world.host()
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
    const other = world.host()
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
})
