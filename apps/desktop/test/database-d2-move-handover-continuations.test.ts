import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { McpRequestSink, mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

const original = 'Please check these fictional notes in the other conversation.'

describe('move decisions and strict handover receipts retain publication and close order', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let source: string
  let target: string
  let requestId: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    const turn = world.gate()
    world.turnWait = turn.promise
    host = await world.host()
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

  it('stops at a live destination sink error before reading the stopped source provider', async () => {
    await host.close(source, THE_APP_ITSELF)
    const watcher = new McpRequestSink('webContents:source-record')
    await host.look(source, watcher, false)
    let committed = false
    const keep = world.database.work.recordMovedRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMovedRequest').mockImplementationOnce(async (input) => {
      expect(input.recordedWindows).toBeUndefined()
      const result = await keep(input)
      committed = true
      return result
    })
    const reads: string[] = []
    const read = world.database.catalogue.recordedOne.bind(world.database.catalogue)
    vi.spyOn(world.database.catalogue, 'recordedOne').mockImplementation((id) => {
      if (committed) reads.push(id)
      return read(id)
    })
    const cause = new Error('fictional live destination sink failure')
    const send = world.window.send.bind(world.window)
    vi.spyOn(world.window, 'send').mockImplementation((message) => {
      if (message.sessionId === target && message.event.type === 'message_queued') throw cause
      send(message)
    })
    await expect(move()).rejects.toBe(cause)
    expect(reads).toEqual([])
    expect(world.store.theDecisionOn(source, requestId)?.movedTo).toBeDefined()
    expect(world.store.messagesWaitingIn(target).map((one) => one.text)).toEqual([original])
    expect(watcher.messages.filter(({ event }) => event.type === 'user_decision')).toEqual([])
    expect(sends()).toEqual([])
  })

  it('keeps a stopped destination provider failure raw and never reads the later source provider', async () => {
    await host.close(source, THE_APP_ITSELF)
    await host.close(target, THE_APP_ITSELF)
    const sourceLook = new McpRequestSink('webContents:source-record')
    const targetLook = new McpRequestSink('webContents:target-record')
    await host.look(source, sourceLook, false)
    await host.look(target, targetLook, false)
    let committed = false
    const keep = world.database.work.recordMovedRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMovedRequest').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      committed = true
      return result
    })
    const cause = new Error('fictional stopped destination provider failure')
    const reads: string[] = []
    const read = world.database.catalogue.recordedOne.bind(world.database.catalogue)
    vi.spyOn(world.database.catalogue, 'recordedOne').mockImplementation((id) => {
      if (committed) {
        reads.push(id)
        if (id === target) return Promise.reject(cause)
      }
      return read(id)
    })
    await expect(move()).rejects.toBe(cause)
    expect(reads).toEqual([target])
    expect(world.store.theDecisionOn(source, requestId)?.movedTo).toBeDefined()
    expect(world.store.messagesWaitingIn(target).map((one) => one.text)).toEqual([original])
    expect(sourceLook.messages).toEqual([])
    expect(targetLook.messages).toEqual([])
    expect(sends()).toEqual([])
  })

  it('starts the next provider read in the same immediate prefix after a successful live send', async () => {
    await host.close(source, THE_APP_ITSELF)
    const watcher = new McpRequestSink('webContents:source-record')
    await host.look(source, watcher, false)
    let committed = false
    const keep = world.database.work.recordMovedRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMovedRequest').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      committed = true
      return result
    })
    const reads: string[] = []
    const read = world.database.catalogue.recordedOne.bind(world.database.catalogue)
    vi.spyOn(world.database.catalogue, 'recordedOne').mockImplementation((id) => {
      if (committed) reads.push(id)
      return read(id)
    })
    const send = world.window.send.bind(world.window)
    vi.spyOn(world.window, 'send').mockImplementation((message) => {
      send(message)
      if (message.sessionId === target && message.event.type === 'message_queued')
        queueMicrotask(() => host.stopLooking(source, watcher.ownerId))
    })
    expect(await move()).toMatchObject({ outcome: 'moved' })
    expect(reads).toEqual([source])
  })

  it('does not send a held stopped read into a replacement look with the same window id', async () => {
    await host.close(source, THE_APP_ITSELF)
    const oldLook = new McpRequestSink('webContents:source-record')
    await host.look(source, oldLook, false)
    const entered = world.gate()
    const acknowledged = world.gate()
    let committed = false
    const keep = world.database.work.recordMovedRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMovedRequest').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      committed = true
      return result
    })
    const read = world.database.catalogue.recordedOne.bind(world.database.catalogue)
    vi.spyOn(world.database.catalogue, 'recordedOne').mockImplementation(async (id) => {
      const result = await read(id)
      if (committed && id === source) {
        entered.release()
        await acknowledged.promise
      }
      return result
    })
    const deciding = move()
    try {
      await entered.promise
      const replacement = new McpRequestSink(oldLook.ownerId)
      await host.look(source, replacement, false)
      expect(oldLook.alive).toBe(true)
      acknowledged.release()
      expect(await deciding).toMatchObject({ outcome: 'moved' })
      expect(oldLook.messages.filter(({ event }) => event.type === 'user_decision')).toEqual([])
      expect(replacement.messages.filter(({ event }) => event.type === 'user_decision')).toEqual([])
      const root = world.store.rootOf(source)!
      expect(host.retitleForAPerson(root.label, 'A later fictional title', world.window)).toMatchObject({ ok: true })
      expect(replacement.messages.some(({ event }) => event.type === 'work_retitled')).toBe(true)
      expect(oldLook.messages.some(({ event }) => event.type === 'work_retitled')).toBe(false)
    } finally {
      acknowledged.release()
      await Promise.allSettled([deciding])
    }
  })

  it('joins an admitted approval receipt before closing its destination and sends it only on the next start', async () => {
    const entered = world.gate()
    const acknowledged = world.gate()
    const keep = world.database.work.recordMovedRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMovedRequest').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      entered.release()
      await acknowledged.promise
      return result
    })
    const deciding = move()
    let closing: Promise<void> | undefined
    try {
      await entered.promise
      let closed = false
      closing = host.close(target, THE_APP_ITSELF).then(() => { closed = true })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(sends()).toEqual([])
      acknowledged.release()
      expect(await deciding).toMatchObject({ outcome: 'moved' })
      await closing
      expect(sends()).toEqual([])
      expect(world.store.messagesWaitingIn(target).map((one) => one.text)).toEqual([original])
      await host.resumeSession(target, world.window)
      await vi.waitFor(() => expect(sends()).toHaveLength(1))
      expect(sends()[0]!.text).toContain(original)
    } finally {
      acknowledged.release()
      await Promise.allSettled([deciding, ...(closing === undefined ? [] : [closing])])
    }
  })

  it('keeps simultaneous presses behind the same held acknowledgement without duplicate queue or dispatch', async () => {
    const entered = world.gate()
    const acknowledged = world.gate()
    const keep = world.database.work.recordMovedRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMovedRequest').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      entered.release()
      await acknowledged.promise
      return result
    })
    const first = move()
    let secondFinished = false
    const second = move().then((result) => { secondFinished = true; return result })
    try {
      await entered.promise
      expect(secondFinished).toBe(false)
      expect(sends()).toEqual([])
      acknowledged.release()
      expect(await second).toEqual(await first)
      expect(world.ledger(target).filter((one) => one.type === 'message_queued')).toHaveLength(1)
      expect(world.ledger(source).filter((one) => one.type === 'user_decision')).toHaveLength(1)
      await vi.waitFor(() => expect(sends()).toHaveLength(1))
    } finally {
      acknowledged.release()
      await Promise.allSettled([first, second])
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
