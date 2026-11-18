import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

const words = 'A fictional reminder which its failed wake must take back.'

describe('a failed reconciliation wake retracts at its admitted native cut', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string
  let message: string
  let turn: ReturnType<McpRequestWorld['gate']>

  beforeEach(async () => {
    world = mcpRequestWorld()
    turn = world.gate()
    world.turnWait = turn.promise
    host = await world.host()
    owner = await world.open(host)
    await host.send(owner, 'A fictional turn already running.', world.window)
    await vi.waitFor(() => expect(world.handles.get('writer')?.status()).toBe('working'))
    const eligibility = host as unknown as {
      reconciliationNoticeStillGoes(target: string, messageId: string, piece?: string): boolean
    }
    const valid = vi.spyOn(eligibility, 'reconciliationNoticeStillGoes').mockReturnValue(true)
    let held: Awaited<ReturnType<RuntimeHost['queueMessage']>>
    try {
      held = await host.queueMessage(owner, words, THE_APP_ITSELF, [], 'notice', {
        appNotice: 'a-work-wait-needs-attention',
        aboutPiece: { piece: 'work_fictional_reminder', label: 'W1.1' },
      })
    } finally {
      valid.mockRestore()
    }
    if (held.outcome !== 'queued') throw new Error('the fictional reminder was not held')
    message = held.messageId
  })

  afterEach(async () => {
    world.turnWait = null
    turn.release()
    vi.restoreAllMocks()
    await world.cleanup()
  })

  const retract = () => (host as unknown as {
    retractReconciliationNotice(target: string, messageId: string): Promise<boolean>
  }).retractReconciliationNotice(owner, message)
  const heldForStart = () => (host as unknown as {
    heldAtAStop: ReadonlyMap<string, readonly { id: string }[]>
  }).heldAtAStop.get(owner) ?? []
  const endings = () => world.ledger(owner).filter((row) =>
    row.type === 'message_unqueued' && row.messageId === message && row.reason === 'retracted')

  async function archiveHolder() {
    const closing = host.archiveConversation(owner)
    world.turnWait = null
    turn.release()
    expect(await closing).toMatchObject({ done: true })
    expect(heldForStart().map((row) => row.id)).toContain(message)
  }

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

  it('publishes a live retraction only after its native acknowledgement', async () => {
    const held = holdEnding()
    const shown = () => world.window.messages.filter(({ event }) =>
      event.type === 'message_unqueued' && event.messageId === message && event.reason === 'retracted')
    const retracting = retract()
    try {
      await held.entered.promise
      expect(endings()).toHaveLength(1)
      expect(shown()).toEqual([])
      expect(world.store.messagesWaitingIn(owner)).toEqual([])
      held.ack.release()
      expect(await retracting).toBe(false)
      expect(shown()).toHaveLength(1)
      expect(endings()).toMatchObject([{ text: words, attribution: 'app_authored',
        appNotice: 'a-work-wait-needs-attention' }])
    } finally {
      held.ack.release()
      await Promise.allSettled([retracting])
    }
  })

  it('keeps handed-on memory until its stopped write is acknowledged', async () => {
    await archiveHolder()
    const held = holdEnding()
    const retracting = retract()
    try {
      await held.entered.promise
      expect(endings()).toHaveLength(1)
      expect(heldForStart().map((row) => row.id)).toContain(message)
      held.ack.release()
      expect(await retracting).toBe(false)
      expect(heldForStart()).toEqual([])
      expect(world.store.messagesWaitingIn(owner)).toEqual([])
    } finally {
      held.ack.release()
      await Promise.allSettled([retracting])
    }
  })

  it('warns on a stopped native failure and lets an independent retraction try again', async () => {
    await archiveHolder()
    world.db.exec(`CREATE TRIGGER fictional_retraction_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued'
      BEGIN SELECT RAISE(ABORT, 'fictional retraction failure'); END`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await retract()).toBe(false)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('fictional retraction failure'))
    expect(endings()).toEqual([])
    expect(world.store.messagesWaitingIn(owner).map((row) => row.messageId)).toEqual([message])
    expect(heldForStart()).toEqual([])
    world.db.exec('DROP TRIGGER fictional_retraction_failure')
    expect(await retract()).toBe(false)
    expect(endings()).toHaveLength(1)
    expect(world.store.messagesWaitingIn(owner)).toEqual([])
  })

  it('keeps a reminder that was sent before the queued retraction gets its turn', async () => {
    await archiveHolder()
    const barrier = world.gate()
    const before = world.database.completions.accept(() => barrier.promise, () => undefined)
    const progress = vi.spyOn(world.store, 'reconciliationDelivery')
    const write = vi.spyOn(world.database.work, 'recordHeldWordEnding')
    const retracting = retract()
    try {
      expect(progress).not.toHaveBeenCalled()
      world.store.append(owner, world.store.nextOrdinal(owner), {
        type: 'message_unqueued', messageId: message, reason: 'sent', text: words,
      }, 20)
      world.store.append(owner, world.store.nextOrdinal(owner), {
        type: 'user_turn', text: words, appNotice: 'a-work-wait-needs-attention',
      }, 21)
      expect(world.store.reconciliationDelivery(owner, message)).toBe('running')
      barrier.release()
      expect(await retracting).toBe(true)
      expect(write).not.toHaveBeenCalled()
      expect(endings()).toEqual([])
    } finally {
      barrier.release()
      await Promise.allSettled([before, retracting])
    }
  })
})
