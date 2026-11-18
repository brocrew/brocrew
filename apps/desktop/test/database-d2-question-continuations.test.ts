import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('a question publishes its first row before admitting its routing row', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    owner = await world.open(host, 'asker')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  const ask = (moveTo?: string) => host.raiseAQuestion({
    piece: null,
    question: 'Which fictional note should be checked?',
    options: ['The first note', 'The second note'],
    who: 'a-person',
    agent: null,
    ...(moveTo === undefined ? {} : { moveTo }),
  }, { ownerId: agentCallerId(owner) })

  const rows = () => world.ledger(owner).filter((event) =>
    event.type === 'question_asked' || event.type === 'request_routed')
  const shown = () => world.window.messages.filter((row) =>
    row.sessionId === owner &&
    (row.event.type === 'question_asked' || row.event.type === 'request_routed'))
  const questionId = () => world.ledger(owner).flatMap((event) =>
    event.type === 'question_asked' ? [event.requestId] : [])[0]!
  const remembered = () => (host as unknown as {
    slots: Map<string, { session: { askedSinceItsLastTurnEnded: ReadonlySet<string> } }>
  }).slots.get(owner)!.session.askedSinceItsLastTurnEnded

  it.each(['question_asked', 'request_routed'] as const)(
    'retains the committed prefix and original native cause when %s fails',
    async (type) => {
      world.db.exec("CREATE TRIGGER fictional_question_failure BEFORE INSERT ON events " +
        "WHEN NEW.type = '" + type + "' " +
        "BEGIN SELECT RAISE(ABORT, 'fictional question failure'); END")
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const record = vi.spyOn(world.database.work, 'recordQuestionRow')
      await expect(ask()).rejects.toMatchObject({
        name: 'RecordWriteFailed', cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
      })
      const prefix = type === 'question_asked' ? [] : ['question_asked']
      expect(rows().map((event) => event.type)).toEqual(prefix)
      expect(shown().map((row) => row.event.type)).toEqual(prefix)
      expect(record.mock.calls.map(([input]) => input.event.type)).toEqual(
        type === 'question_asked' ? ['question_asked'] : ['question_asked', 'request_routed'],
      )
      expect(remembered().has(questionId())).toBe(type === 'request_routed')
      world.db.exec('DROP TRIGGER fictional_question_failure')
      expect(await ask()).toMatchObject({ ok: true, went: 'a-person', aboutItsRoot: true })
      expect(rows().filter((event) => event.type === 'request_routed')).toHaveLength(1)
    },
  )

  it.each(['question_asked', 'request_routed'] as const)(
    'stops on the raw %s sink error before later native or success effects',
    async (type) => {
      const cause = new Error('fictional question publication failure')
      const send = world.window.send.bind(world.window)
      vi.spyOn(world.window, 'send').mockImplementation((row) => {
        if (row.sessionId === owner && row.event.type === type) throw cause
        send(row)
      })
      const record = vi.spyOn(world.database.work, 'recordQuestionRow')
      await expect(ask()).rejects.toBe(cause)
      expect(record.mock.calls.map(([input]) => input.event.type)).toEqual(
        type === 'question_asked' ? ['question_asked'] : ['question_asked', 'request_routed'],
      )
      expect(rows().map((event) => event.type)).toEqual(
        type === 'question_asked' ? ['question_asked'] : ['question_asked', 'request_routed'],
      )
      expect(shown().map((row) => row.event.type)).toEqual(
        type === 'question_asked' ? [] : ['question_asked'],
      )
      expect(remembered().has(questionId())).toBe(type === 'request_routed')
    },
  )

  it('joins both receipts and publishes askedSince before the queued provider turn clears it', async () => {
    const turn = world.gate()
    world.turnWait = turn.promise
    await host.send(owner, 'Read these fictional notes.', world.window)
    const first = world.gate()
    const firstAck = world.gate()
    const second = world.gate()
    const secondAck = world.gate()
    const record = world.database.work.recordQuestionRow.bind(world.database.work)
    const spy = vi.spyOn(world.database.work, 'recordQuestionRow').mockImplementation(async (input) => {
      const result = await record(input)
      const entered = input.event.type === 'question_asked' ? first : second
      const ack = input.event.type === 'question_asked' ? firstAck : secondAck
      entered.release()
      await ack.promise
      return result
    })
    const asking = ask()
    try {
      await first.promise
      expect(rows().map((event) => event.type)).toEqual(['question_asked'])
      expect(shown()).toEqual([])
      expect(remembered().has(questionId())).toBe(false)
      expect(spy).toHaveBeenCalledTimes(1)
      world.turnWait = null
      turn.release()
      // Fake auto mode queues its completed turn before send returns; observe the producer, not the ACK-blocked Host iterator.
      await vi.waitFor(() => expect(world.handles.get('asker')!.status()).toBe('idle'))
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(world.ledger(owner).filter((event) => event.type === 'turn')).toEqual([])
      firstAck.release()
      await second.promise
      expect(shown().map((row) => row.event.type)).toEqual(['question_asked'])
      expect(remembered().has(questionId())).toBe(true)
      secondAck.release()
      expect(await asking).toMatchObject({ ok: true, went: 'a-person' })
      await vi.waitFor(() => expect(world.ledger(owner).some((event) =>
        event.type === 'turn' && event.state === 'completed')).toBe(true))
      expect(remembered().has(questionId())).toBe(false)
      const messages = world.window.messages.filter((row) =>
        row.sessionId === owner &&
        (row.event.type === 'question_asked' || row.event.type === 'request_routed' ||
          row.event.type === 'turn'))
      expect(messages.map((row) => row.event.type)).toEqual([
        'question_asked', 'request_routed', 'turn',
      ])
      expect(messages[1]!.ordinal).toBeGreaterThan(messages[0]!.ordinal)
      expect(messages[2]!.ordinal).toBeGreaterThan(messages[1]!.ordinal)
    } finally {
      turn.release()
      firstAck.release()
      secondAck.release()
      await Promise.allSettled([asking])
    }
  })

  it('joins an original-move read on close and refuses its late result before creating a question', async () => {
    const target = await world.open(host, 'target')
    const turn = world.gate()
    world.turnWait = turn.promise
    await host.send(owner, 'Move these fictional notes.', world.window)
    const entered = world.gate()
    const ack = world.gate()
    const read = world.database.work.originalMoveRequest.bind(world.database.work)
    vi.spyOn(world.database.work, 'originalMoveRequest').mockImplementationOnce(async (input) => {
      const result = await read(input)
      entered.release()
      await ack.promise
      return result
    })
    const record = vi.spyOn(world.database.work, 'recordQuestionRow')
    const asking = ask(target)
    let closing: Promise<void> | undefined
    let closed = false
    try {
      await entered.promise
      closing = host.close(owner, THE_APP_ITSELF).then(() => { closed = true })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      ack.release()
      turn.release()
      expect(await asking).toMatchObject({ ok: false })
      await closing
      expect(record).not.toHaveBeenCalled()
      expect(rows()).toEqual([])
    } finally {
      ack.release()
      turn.release()
      await Promise.allSettled([asking, ...(closing === undefined ? [] : [closing])])
    }
  })

  it('joins an accepted question at quit and refuses a later call before recording', async () => {
    const entered = world.gate()
    const ack = world.gate()
    const record = world.database.work.recordQuestionRow.bind(world.database.work)
    const spy = vi.spyOn(world.database.work, 'recordQuestionRow').mockImplementationOnce(async (input) => {
      const result = await record(input)
      entered.release()
      await ack.promise
      return result
    })
    const asking = ask()
    let closing: Promise<void> | undefined
    let closed = false
    try {
      await entered.promise
      closing = host.closeAll().then(() => { closed = true })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      await expect(ask()).rejects.toThrow('shutting down')
      expect(spy).toHaveBeenCalledTimes(1)
      ack.release()
      expect(await asking).toMatchObject({ ok: true })
      await closing
      expect(rows().map((event) => event.type)).toEqual(['question_asked', 'request_routed'])
      expect(world.db.open).toBe(true)
    } finally {
      ack.release()
      await Promise.allSettled([asking, ...(closing === undefined ? [] : [closing])])
    }
  })
})
