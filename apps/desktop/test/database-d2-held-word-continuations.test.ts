import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

const firstWords = 'The first fictional queued words.'
const laterWords = 'The later fictional queued words.'

describe('held-word cancellation owns its native receipt and original stop target', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string
  let first: string
  let later: string
  let turn: ReturnType<McpRequestWorld['gate']>

  beforeEach(async () => {
    world = mcpRequestWorld()
    turn = world.gate()
    world.turnWait = turn.promise
    host = await world.host()
    owner = await world.open(host)
    await host.send(owner, 'A fictional turn already under way.', world.window)
    await vi.waitFor(() => expect(world.handles.get('writer')?.status()).toBe('working'))
    await host.queueMessage(owner, firstWords, world.window)
    await host.queueMessage(owner, laterWords, world.window)
    const waiting = world.store.messagesWaitingIn(owner)
    expect(waiting.map((row) => row.text)).toEqual([firstWords, laterWords])
    first = waiting.find((row) => row.text.includes(firstWords))!.messageId!
    later = waiting.find((row) => row.text.includes(laterWords))!.messageId!
  })

  afterEach(async () => {
    world.turnWait = null
    turn.release()
    vi.restoreAllMocks()
    await world.cleanup()
  })

  const cancel = (message = first) => host.cancelQueuedMessage(owner, message, world.window)
  const endings = () => world.ledger(owner).filter((row) => row.type === 'message_unqueued' && row.reason === 'cancelled')
  const sent = (text: string) => world.sent.filter((row) => row.text.includes(text))

  function holdEnding() {
    const entered = world.gate()
    const ack = world.gate()
    const keep = world.database.work.recordHeldWordEnding.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordHeldWordEnding').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      entered.release()
      await ack.promise
      return result
    })
    return { entered, ack }
  }

  it('publishes only after its ACK and blocks later mailbox handover until that prefix settles', async () => {
    const held = holdEnding()
    const shown = () => world.window.messages.filter(({ event }) =>
      event.type === 'message_unqueued' && event.messageId === first && event.reason === 'cancelled')
    const cancelling = cancel()
    try {
      await held.entered.promise
      expect(endings()).toHaveLength(1)
      expect(shown()).toEqual([])
      expect(world.store.messagesWaitingIn(owner).map((row) => row.messageId)).toEqual([later])
      world.turnWait = null
      turn.release()
      await vi.waitFor(() => expect(world.handles.get('writer')?.status()).not.toBe('working'))
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(sent(firstWords)).toEqual([])
      expect(sent(laterWords)).toEqual([])
      held.ack.release()
      await cancelling
      expect(shown()).toHaveLength(1)
      await vi.waitFor(() => expect(sent(laterWords)).toHaveLength(1))
      expect(sent(firstWords)).toEqual([])
    } finally {
      held.ack.release()
      await Promise.allSettled([cancelling])
    }
  })

  it('retains live native failure classification without latching a later cancellation', async () => {
    world.db.exec(`CREATE TRIGGER fictional_cancel_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued'
      BEGIN SELECT RAISE(ABORT, 'fictional cancellation failure'); END`)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(cancel()).rejects.toMatchObject({
      name: 'RecordWriteFailed', cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(endings()).toEqual([])
    expect(world.store.messagesWaitingIn(owner).map((row) => row.messageId)).toEqual([first, later])
    world.db.exec('DROP TRIGGER fictional_cancel_failure')
    await cancel(later)
    expect(endings()).toMatchObject([{ messageId: later, text: expect.stringContaining(laterWords) }])
    expect(world.store.messagesWaitingIn(owner).map((row) => row.messageId)).toEqual([first])
  })

  it('keeps a raw live publication error after its committed row and accepts the next cancellation', async () => {
    const cause = new Error('fictional cancellation window failure')
    const send = world.window.send.bind(world.window)
    vi.spyOn(world.window, 'send').mockImplementation((message) => {
      if (message.event.type === 'message_unqueued' && message.event.messageId === first &&
          message.event.reason === 'cancelled') throw cause
      send(message)
    })
    await expect(cancel()).rejects.toBe(cause)
    expect(endings()).toMatchObject([{ messageId: first }])
    await cancel(later)
    expect(endings().map((row) => row.type === 'message_unqueued' ? row.messageId : null))
      .toEqual([first, later])
    expect(world.store.messagesWaitingIn(owner)).toEqual([])
  })

  it('records a held answer as lost only after its cancellation is acknowledged', async () => {
    const replier = await world.open(host, 'replier')
    const piece = 'work_fictional_held_answer'
    const answer = 'A fictional answer held for its busy giver.'
    await host.queueMessage(owner, answer, THE_APP_ITSELF, [], 'work', {
      report: { piece, label: 'W1.1', owner: replier, state: 'answered' },
      carriedFor: replier,
    })
    const queued = world.store.messagesWaitingIn(owner).find((row) => row.text.includes(answer))!
    const losses = () => world.ledger(replier).filter((row) => row.type === 'reply_undelivered')
    const held = holdEnding()
    const cancelling = cancel(queued.messageId!)
    try {
      await held.entered.promise
      expect(losses()).toEqual([])
      held.ack.release()
      await cancelling
      expect(losses()).toEqual([
        { type: 'reply_undelivered', piece, parent: owner, because: 'held-then-lost' },
      ])
      expect(world.ledger(owner)).toContainEqual(expect.objectContaining({
        type: 'message_unqueued', messageId: queued.messageId, reason: 'cancelled',
        relayedFrom: replier, work: expect.objectContaining({ piece, state: 'answered' }),
      }))
    } finally {
      held.ack.release()
      await Promise.allSettled([cancelling])
    }
  })

  it('rechecks a second press at its queued turn without a second durable ending', async () => {
    const held = holdEnding()
    const cancelling = cancel()
    let second: ReturnType<typeof cancel> | undefined
    let refused: Promise<void> | undefined
    try {
      await held.entered.promise
      second = cancel()
      refused = expect(second).rejects.toThrow('not a message this conversation is holding')
      expect(endings()).toHaveLength(1)
      held.ack.release()
      await cancelling
      await refused
      expect(endings()).toHaveLength(1)
    } finally {
      held.ack.release()
      await Promise.allSettled([cancelling, ...(second === undefined ? [] : [second]),
        ...(refused === undefined ? [] : [refused])])
    }
  })

  it('requests Stop after cancellation ACK but leaves the order free while the provider answers', async () => {
    const held = holdEnding()
    const stopEntered = world.gate()
    const stopAck = world.gate()
    const handle = world.handles.get('writer')!
    const original = handle.interrupt.bind(handle)
    const interrupt = vi.spyOn(handle, 'interrupt').mockImplementationOnce(async () => {
      stopEntered.release()
      await stopAck.promise
      return original()
    })
    const takingBack = host.takeBackAndStop(owner, first, world.window)
    let marker: Promise<void> | undefined
    try {
      await held.entered.promise
      expect(interrupt).not.toHaveBeenCalled()
      held.ack.release()
      await stopEntered.promise
      let moved = false
      marker = world.database.completions.accept(async () => { moved = true }, () => undefined)
      await vi.waitFor(() => expect(moved).toBe(true))
      world.turnWait = null
      turn.release()
      stopAck.release()
      await takingBack
      await marker
      expect(interrupt).toHaveBeenCalledTimes(1)
      expect(endings()).toMatchObject([{ messageId: first }])
    } finally {
      world.turnWait = null
      turn.release()
      held.ack.release()
      stopAck.release()
      await Promise.allSettled([takingBack, ...(marker === undefined ? [] : [marker])])
    }
  })

  it('does not send the old compound Stop to a closing or replacement life', async () => {
    const held = holdEnding()
    const handle = world.handles.get('writer')!
    const interrupt = vi.spyOn(handle, 'interrupt')
    const takingBack = host.takeBackAndStop(owner, first, world.window)
    const lost = expect(takingBack).rejects.toThrow('moved on while its message was being cancelled')
    let closing: Promise<void> | undefined
    try {
      await held.entered.promise
      world.turnWait = null
      turn.release()
      closing = host.close(owner, THE_APP_ITSELF)
      held.ack.release()
      await lost
      await closing
      expect(interrupt).not.toHaveBeenCalled()
      await vi.waitFor(() => expect(world.handles.get('writer')).not.toBe(handle))
      const replacement = world.handles.get('writer')!
      expect(replacement).not.toBe(handle)
      expect(endings().filter((row) => row.type === 'message_unqueued' && row.messageId === first)).toHaveLength(1)
      expect(sent(firstWords)).toEqual([])
    } finally {
      world.turnWait = null
      turn.release()
      held.ack.release()
      await Promise.allSettled([takingBack, lost, ...(closing === undefined ? [] : [closing])])
    }
  })
})
