import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

const original = 'Please check these fictional notes in the other conversation.'

describe('a moved request dispatches only after its strict native handover receipt', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let source: string
  let target: string
  let requestId: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    const turn = world.gate()
    world.turnWait = turn.promise
    host = world.host()
    source = await world.open(host, 'source')
    target = await world.open(host, 'target')
    await host.send(source, original, world.window)
    await vi.waitFor(() => expect(world.handles.get('source')?.status()).toBe('working'))
    const raised = await host.raiseAQuestion(
      {
        piece: null, question: 'The target conversation owns these fictional notes.', options: [],
        who: 'a-person', agent: null, moveTo: target,
      },
      { ownerId: agentCallerId(source) },
    )
    if (!raised.ok) throw new Error(raised.refusal.reason)
    requestId = raised.question
    world.turnWait = null
    turn.release()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  const move = () => host.decideMoveRequest(
    { sessionId: source, requestId, decision: 'move' }, world.window,
  )
  const sends = () => world.sent.filter((one) => one.profile === 'target')
  const endings = () => world.ledger(target).filter((one) => one.type === 'message_unqueued')

  function holdReceipt() {
    const entered = world.gate()
    const acknowledged = world.gate()
    const keep = world.database.work.recordMoveHandover.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMoveHandover').mockImplementationOnce(async (input) => {
      const entry = await keep(input)
      entered.release()
      await acknowledged.promise
      return entry
    })
    return { entered, acknowledged }
  }

  it('waits for the original-request read before committing or queuing a move', async () => {
    const entered = world.gate()
    const released = world.gate()
    const read = world.database.work.originalMoveRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'originalMoveRequest').mockImplementationOnce(async (input) => {
      const result = await read(input)
      entered.release()
      await released.promise
      return result
    })
    const deciding = move()
    try {
      await entered.promise
      expect(world.store.theDecisionOn(source, requestId)).toBeNull()
      expect(world.store.messagesWaitingIn(target)).toEqual([])
      expect(sends()).toEqual([])
      released.release()
      expect(await deciding).toMatchObject({ outcome: 'moved' })
      await vi.waitFor(() => expect(sends()).toHaveLength(1))
      expect(sends()[0]!.text).toContain(original)
    } finally {
      released.release()
      await Promise.allSettled([deciding])
    }
  })

  it('keeps an accepted decision owned while its original-request read is held at quit', async () => {
    const entered = world.gate()
    const released = world.gate()
    const read = world.database.work.originalMoveRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'originalMoveRequest').mockImplementationOnce(async (input) => {
      const result = await read(input)
      entered.release()
      await released.promise
      return result
    })
    const deciding = move()
    let quitting: Promise<void> | undefined
    try {
      await entered.promise
      let closed = false
      quitting = host.closeAll().then(async () => {
        await world.closeDatabase()
        closed = true
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      released.release()
      const result = await deciding
      await quitting
      expect(world.db.open).toBe(false)
      host = await world.restart()
      const decision = world.store.theDecisionOn(source, requestId)
      if (result.outcome === 'moved') {
        expect(decision?.movedTo).toMatchObject({ sessionId: target, messageId: result.messageId })
        expect(world.ledger(target).filter((one) => one.type === 'message_queued')).toHaveLength(1)
      } else {
        expect(result.outcome).toBe('refused')
        expect(decision).toBeNull()
        expect(world.ledger(target).filter((one) => one.type === 'message_queued')).toEqual([])
      }
    } finally {
      released.release()
      await Promise.allSettled([deciding, ...(quitting === undefined ? [] : [quitting])])
    }
  })

  it('does not dispatch or publish handover until its committed native receipt is acknowledged', async () => {
    const held = holdReceipt()
    try {
      expect(await move()).toMatchObject({ outcome: 'moved' })
      await held.entered.promise
      expect(endings()).toMatchObject([{ reason: 'handover' }])
      expect(sends()).toEqual([])
      expect(world.window.messages.filter(({ sessionId, event }) =>
        sessionId === target && event.type === 'message_unqueued',
      )).toEqual([])
      held.acknowledged.release()
      await vi.waitFor(() => expect(sends()).toHaveLength(1))
      expect(sends()[0]!.text).toContain(original)
      expect(world.window.messages.filter(({ sessionId, event }) =>
        sessionId === target && event.type === 'message_unqueued',
      )).toHaveLength(1)
      expect(endings()).toHaveLength(1)
    } finally {
      held.acknowledged.release()
      await world.database.completions.drain()
    }
  })

  it('joins a held native receipt before close can abandon its message and never sends into that closed life', async () => {
    const held = holdReceipt()
    let closing: Promise<void> | undefined
    try {
      expect(await move()).toMatchObject({ outcome: 'moved' })
      await held.entered.promise
      let closed = false
      closing = host.close(target, THE_APP_ITSELF).then(() => { closed = true })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(endings()).toMatchObject([{ reason: 'handover' }])
      expect(sends()).toEqual([])
      held.acknowledged.release()
      await closing
      expect(sends()).toEqual([])
      expect(endings()).toMatchObject([{ reason: 'handover' }])
      expect(world.store.messagesWaitingIn(target)).toEqual([])
      host = await world.restart()
      expect(endings()).toMatchObject([{ reason: 'handover' }])
      expect(world.store.messagesWaitingIn(target)).toEqual([])
    } finally {
      held.acknowledged.release()
      await world.database.completions.drain()
      if (closing !== undefined) await Promise.allSettled([closing])
    }
  })

  it('leaves a failed strict native handover unsent and recoverable without an ordinary recording failure', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    world.db.exec(`CREATE TRIGGER fictional_move_handover_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued'
      BEGIN SELECT RAISE(ABORT, 'fictional move handover failure'); END`)
    const recording = vi.spyOn(world.database.work, 'recordMoveHandover')
    expect(await move()).toMatchObject({ outcome: 'moved' })
    await vi.waitFor(() => expect(recording).toHaveBeenCalled())
    await world.database.completions.drain()
    expect(sends()).toEqual([])
    expect(endings()).toEqual([])
    expect(world.store.messagesWaitingIn(target).map((one) => one.text)).toEqual([original])
    expect(warning.mock.calls.some(([message]) => String(message).startsWith('runtime write failed:'))).toBe(false)
    world.store.settleStrandedMessages(8_000_000, new Set())
    expect(world.store.messagesWaitingIn(target).map((one) => one.text)).toEqual([original])
  })
})
