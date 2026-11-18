import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newWorkId } from '../src/main/db/ids'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

const firstWords = 'The first fictional notice about held work.'
const laterWords = 'The later fictional notice about held work.'

describe('giver notice retractions join their telling and native prefixes separately', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let giver: string
  let holder: string
  let piece: string
  let label: string
  let first: string
  let turn: ReturnType<McpRequestWorld['gate']>

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    giver = await world.open(host, 'giver')
    holder = await world.open(host, 'holder')
    const root = world.store.rootOf(giver)!
    const number = world.store.numberUnder(root.piece)
    piece = newWorkId()
    label = `${root.label}.${number}`
    world.store.recordGive({
      piece, parent: root.piece, number, owner: holder, givenBy: giver,
      title: 'Fictional work', brief: 'A fictional brief.', folder: null, inputs: [],
    }, world.store.nextOrdinal(holder), {
      type: 'work_given', piece, label, parent: root.piece, givenBy: giver,
      title: 'Fictional work', brief: 'A fictional brief.', definitionOfDone: 'The fictional work is answered.',
    }, 1)
    turn = world.gate()
    world.turnWait = turn.promise
    await host.send(giver, 'A fictional giver turn under way.', world.window)
    await vi.waitFor(() => expect(world.handles.get('giver')?.status()).toBe('working'))
    first = await queue(firstWords)
  })

  afterEach(async () => {
    world.turnWait = null
    turn.release()
    vi.restoreAllMocks()
    await world.cleanup()
  })

  async function queue(words: string) {
    const result = await host.queueMessage(giver, words, THE_APP_ITSELF, [], 'notice', {
      report: { piece, label, owner: holder, state: 'stalled' },
    })
    if (result.outcome !== 'queued') throw new Error('the fictional giver notice was not held')
    return result.messageId
  }
  const question = () => host.takeBackWhatItsQuestionMadeFalse(
    { agent: holder, piece }, { ownerId: agentCallerId(giver) },
  )
  const giverLife = () => (host as unknown as {
    slots: ReadonlyMap<string, { session: { telling: Promise<void> } | null }>
  }).slots.get(giver)!.session!
  const endings = () => world.ledger(giver).filter((row) =>
    row.type === 'message_unqueued' && row.reason === 'retracted')
  const endingIds = () => endings().map((row) => row.type === 'message_unqueued' ? row.messageId : null)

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

  it('publishes each acknowledged notice before writing the next one', async () => {
    const later = await queue(laterWords)
    const held = holdEnding()
    const asking = question()
    let telling: Promise<void> | undefined
    const shown = () => world.window.messages.filter(({ event }) =>
      event.type === 'message_unqueued' && event.reason === 'retracted')
    try {
      await asking
      telling = giverLife().telling
      await held.entered.promise
      expect(endingIds()).toEqual([first])
      expect(shown()).toEqual([])
      expect(world.store.messagesWaitingIn(giver).map((row) => row.messageId)).toEqual([later])
      held.ack.release()
      await telling
      expect(endingIds()).toEqual([first, later])
      expect(shown()).toHaveLength(2)
      expect(endings()).toMatchObject([
        { text: firstWords, work: { piece, owner: holder }, attribution: 'app_authored' },
        { text: laterWords, work: { piece, owner: holder }, attribution: 'app_authored' },
      ])
    } finally {
      held.ack.release()
      await Promise.allSettled([asking, ...(telling === undefined ? [] : [telling])])
    }
  })

  it('finds notices added behind an earlier telling without holding the database order for that wait', async () => {
    const prior = world.gate()
    giverLife().telling = prior.promise
    const write = vi.spyOn(world.database.work, 'recordHeldWordEnding')
    const asking = question()
    let telling: Promise<void> | undefined
    try {
      await asking
      telling = giverLife().telling
      expect(write).not.toHaveBeenCalled()
      let passed = false
      await world.database.completions.accept(async () => { passed = true }, () => undefined)
      expect(passed).toBe(true)
      const later = await queue(laterWords)
      prior.release()
      await telling
      expect(endingIds()).toEqual([first, later])
    } finally {
      prior.release()
      await Promise.allSettled([asking, ...(telling === undefined ? [] : [telling])])
    }
  })

  it('retains a committed first row on a raw live publication failure and stops before the next native write', async () => {
    const later = await queue(laterWords)
    const cause = new Error('fictional giver window failure')
    const send = world.window.send.bind(world.window)
    vi.spyOn(world.window, 'send').mockImplementation((message) => {
      if (message.event.type === 'message_unqueued' && message.event.messageId === first &&
          message.event.reason === 'retracted') throw cause
      send(message)
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await question()
    await giverLife().telling
    expect(endingIds()).toEqual([first])
    expect(world.store.messagesWaitingIn(giver).map((row) => row.messageId)).toEqual([later])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(cause.message))
    await question()
    await giverLife().telling
    expect(endingIds()).toEqual([first, later])
  })

  it('continues a stopped giver walk after a native record failure without reinserting its removed memory', async () => {
    const later = await queue(laterWords)
    const archiving = host.archiveConversation(giver)
    world.turnWait = null
    turn.release()
    expect(await archiving).toMatchObject({ done: true })
    world.db.exec(`CREATE TRIGGER fictional_giver_retraction_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued' AND json_extract(NEW.payload, '$.messageId') = '${first}'
      BEGIN SELECT RAISE(ABORT, 'fictional giver retraction failure'); END`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await question()
    expect(endingIds()).toEqual([later])
    expect(world.store.messagesWaitingIn(giver).map((row) => row.messageId)).toEqual([first])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('fictional giver retraction failure'))
    const held = (host as unknown as {
      heldAtAStop: ReadonlyMap<string, readonly { id: string }[]>
    }).heldAtAStop.get(giver) ?? []
    expect(held).toEqual([])
  })

  it('joins a stopped giver retraction inside the existing person-close prefix', async () => {
    const archiving = host.archiveConversation(giver)
    world.turnWait = null
    turn.release()
    expect(await archiving).toMatchObject({ done: true })
    const held = holdEnding()
    let finished = false
    const closing = host.closeForAPerson(piece, world.window).then((result) => {
      finished = true
      return result
    })
    try {
      await held.entered.promise
      expect(world.ledger(holder)).toContainEqual(expect.objectContaining({ type: 'work_closed', piece }))
      expect(endingIds()).toEqual([first])
      expect(finished).toBe(false)
      held.ack.release()
      expect(await closing).toMatchObject({ ok: true })
      expect(finished).toBe(true)
    } finally {
      held.ack.release()
      await Promise.allSettled([closing])
    }
  })

  it('keeps an accepted delayed telling owned through quit without holding the native order', async () => {
    const prior = world.gate()
    giverLife().telling = prior.promise
    await question()
    const telling = giverLife().telling
    let finished = false
    const closing = host.closeAll().then(() => { finished = true })
    try {
      world.turnWait = null
      turn.release()
      await vi.waitFor(() => expect(world.handles.get('giver')?.status()).toBe('ended'))
      expect(finished).toBe(false)
      let passed = false
      await world.database.completions.accept(async () => { passed = true }, () => undefined)
      expect(passed).toBe(true)
      prior.release()
      await telling
      await closing
      expect(finished).toBe(true)
      expect(endings()).toEqual([])
    } finally {
      world.turnWait = null
      turn.release()
      prior.release()
      await Promise.allSettled([telling, closing])
    }
  })
})
