import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeldWordEndingEvent, RecordHeldWordsInput } from '../src/main/database'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

const words = 'Fictional held words cancelled while their provider starts.'
const messageId = 'fictional-deferred-cancellation'
const event: HeldWordEndingEvent = {
  type: 'message_unqueued', messageId, reason: 'cancelled', text: words, humanInitiated: true,
}

describe('deferred work rows bind the writer that actually arrives', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let owner: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    owner = await world.open(host)
    await host.close(owner, THE_APP_ITSELF)
    const queued: RecordHeldWordsInput['event'] = {
      type: 'message_queued', messageId, kind: 'work', text: words, humanInitiated: true,
    }
    world.store.append(owner, world.store.nextOrdinal(owner), queued, 1)
  })

  afterEach(async () => {
    world.startWait = null
    world.startFailure = null
    vi.restoreAllMocks()
    await world.cleanup()
  })

  function beginStart() {
    const start = world.gate()
    world.startWait = start.promise
    return { start, resuming: host.resumeSession(owner, world.window) }
  }
  const started = () => vi.waitFor(() => expect(world.launches.some((row) => row.kind === 'resume')).toBe(true))
  const endings = () => world.ledger(owner).filter((row) => row.type === 'message_unqueued' && row.messageId === messageId)
  const sent = () => world.sent.filter((row) => row.text.includes(words))
  const shown = () => world.window.messages.filter(({ event: row }) =>
    row.type === 'message_unqueued' && row.messageId === messageId && row.reason === 'cancelled')

  function cancelInItsPrefix(landed: () => void) {
    const participants = new Set<unknown>()
    const recording: Promise<void> = world.database.completions.accept(async () => {
      const writing = (host as unknown as {
        recordHeldWordInPrefix(
          conversation: string, event: HeldWordEndingEvent, life: null,
          recording: Promise<unknown>, participants: Set<unknown>, landed: () => void,
        ): Promise<void> | undefined
      }).recordHeldWordInPrefix(owner, event, null, recording, participants, landed)
      if (writing !== undefined) await writing
    }, () => undefined)
    return recording
  }

  function holdNativeEnding() {
    const entered = world.gate()
    const ack = world.gate()
    const keep = world.database.work.recordHeldWordEnding.bind(world.database.work)
    const write = vi.spyOn(world.database.work, 'recordHeldWordEnding').mockImplementationOnce(async (input) => {
      const result = await keep(input)
      entered.release()
      await ack.promise
      return result
    })
    return { entered, ack, write }
  }

  it.each([false, true])('owns a deferred repair through quit before writer seal (native rejects=%s)', async (fails) => {
    const repair = world.gate()
    const repairing = host as unknown as {
      startupRepairs: Set<string>
      settleBeforeUse(conversation: string): Promise<void>
    }
    repairing.startupRepairs.add(owner)
    vi.spyOn(repairing, 'settleBeforeUse').mockReturnValue(repair.promise)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    if (fails)
      world.db.exec(`CREATE TRIGGER fictional_deferred_quit_failure BEFORE INSERT ON events
        WHEN NEW.type = 'message_unqueued'
        BEGIN SELECT RAISE(ABORT, 'fictional deferred quit failure'); END`)
    let landed = false
    let closed = false
    let quitting: Promise<void> | undefined
    try {
      await cancelInItsPrefix(() => { landed = true })
      quitting = host.closeAll().then(async () => {
        await world.closeDatabase()
        closed = true
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      expect(landed).toBe(false)
      expect(endings()).toEqual([])
      repairing.startupRepairs.delete(owner)
      repair.release()
      await quitting
      expect(closed).toBe(true)
      host = await world.restart()
      expect(endings()).toEqual(fails ? [] : [event])
      expect(landed).toBe(!fails)
      if (fails) {
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('fictional deferred quit failure'))
        expect(world.store.messagesWaitingIn(owner).map((row) => row.messageId)).toEqual([messageId])
      } else expect(world.store.messagesWaitingIn(owner)).toEqual([])
    } finally {
      repairing.startupRepairs.delete(owner)
      repair.release()
      await Promise.allSettled(quitting === undefined ? [] : [quitting])
    }
  })

  it('joins a recursively deferred repair after its first frontend turn has released', async () => {
    const first = world.gate()
    const second = world.gate()
    const repairing = host as unknown as {
      startupRepairs: Set<string>
      settleBeforeUse(conversation: string): Promise<void>
    }
    repairing.startupRepairs.add(owner)
    vi.spyOn(repairing, 'settleBeforeUse')
      .mockReturnValueOnce(first.promise)
      .mockReturnValue(second.promise)
    const deferred = vi.spyOn(host as unknown as {
      deferWorkChange(...args: unknown[]): Promise<void>
    }, 'deferWorkChange')
    let landed = false
    let closed = false
    let quitting: Promise<void> | undefined
    try {
      await cancelInItsPrefix(() => { landed = true })
      first.release()
      await vi.waitFor(() => expect(deferred).toHaveBeenCalledTimes(2))
      quitting = host.closeAll().then(async () => {
        await world.closeDatabase()
        closed = true
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      // The next deferred wait is not a database turn; independent accepted work still completes.
      expect(await world.database.completions.accept(async () => world.db.open, () => undefined)).toBe(true)
      expect(closed).toBe(false)
      expect(landed).toBe(false)
      expect(endings()).toEqual([])
      repairing.startupRepairs.delete(owner)
      second.release()
      await quitting
      host = await world.restart()
      expect(endings()).toEqual([event])
      expect(landed).toBe(true)
    } finally {
      repairing.startupRepairs.delete(owner)
      first.release()
      second.release()
      await Promise.allSettled(quitting === undefined ? [] : [quitting])
    }
  })

  it('uses the arrived live ordinal and ACK without sending a restored cancelled message', async () => {
    const { start, resuming } = beginStart()
    const held = holdNativeEnding()
    let initial: Promise<void> | undefined
    let landed = false
    try {
      await started()
      initial = cancelInItsPrefix(() => { landed = true })
      await initial
      expect(held.write).not.toHaveBeenCalled()
      expect(endings()).toEqual([])
      world.startWait = null
      start.release()
      await resuming
      await held.entered.promise
      expect(held.write).toHaveBeenCalledTimes(1)
      expect(held.write.mock.calls[0]![0].owner.state).toBe('live')
      expect(endings()).toEqual([event])
      expect(shown()).toEqual([])
      expect(landed).toBe(false)
      expect(sent()).toEqual([])
      const rows = world.store.events(owner)
      const cancelled = rows.find((row) => row.event.type === 'message_unqueued' && row.event.messageId === messageId)!
      const launched = rows.filter((row) => row.event.type === 'launched').at(-1)!
      expect(cancelled.ordinal).toBeGreaterThan(launched.ordinal)
      held.ack.release()
      await world.database.completions.drain()
      expect(landed).toBe(true)
      expect(shown()).toHaveLength(1)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(sent()).toEqual([])
    } finally {
      world.startWait = null
      start.release()
      held.ack.release()
      await Promise.allSettled([resuming, ...(initial === undefined ? [] : [initial])])
      await world.database.completions.drain()
    }
  })

  it('uses the stopped writer after a failed start and preserves rollback plus an independent next attempt', async () => {
    const cause = new Error('fictional provider start failure')
    world.startFailure = cause
    const { start, resuming } = beginStart()
    const failedStart = expect(resuming).rejects.toThrow(cause.message)
    world.db.exec(`CREATE TRIGGER fictional_deferred_write_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued'
      BEGIN SELECT RAISE(ABORT, 'fictional deferred write failure'); END`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const write = vi.spyOn(world.database.work, 'recordHeldWordEnding')
    let initial: Promise<void> | undefined
    let landed = false
    try {
      await started()
      initial = cancelInItsPrefix(() => { landed = true })
      await initial
      expect(write).not.toHaveBeenCalled()
      world.startWait = null
      start.release()
      await failedStart
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1))
      await world.database.completions.drain()
      expect(write.mock.calls[0]![0].owner.state).toBe('stopped')
      expect(await write.mock.results[0]!.value).toMatchObject({
        is: 'failed', boundary: 'record', cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
      })
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('fictional deferred write failure'))
      expect(endings()).toEqual([])
      expect(landed).toBe(false)
      expect(world.store.messagesWaitingIn(owner).map((row) => row.messageId)).toEqual([messageId])
      world.db.exec('DROP TRIGGER fictional_deferred_write_failure')
      world.startFailure = null
      await cancelInItsPrefix(() => { landed = true })
      expect(write).toHaveBeenCalledTimes(2)
      expect(endings()).toEqual([event])
      expect(landed).toBe(true)
      expect(world.store.messagesWaitingIn(owner)).toEqual([])
    } finally {
      world.startWait = null
      world.startFailure = null
      start.release()
      await Promise.allSettled([resuming, failedStart, ...(initial === undefined ? [] : [initial])])
      await world.database.completions.drain()
    }
  })

  it('keeps a resumed life owned through its deferred native ACK when Close arrives', async () => {
    const { start, resuming } = beginStart()
    const held = holdNativeEnding()
    let initial: Promise<void> | undefined
    let closing: Promise<void> | undefined
    let landed = false
    try {
      await started()
      initial = cancelInItsPrefix(() => { landed = true })
      await initial
      world.startWait = null
      start.release()
      await resuming
      await held.entered.promise
      let closed = false
      closing = host.close(owner, THE_APP_ITSELF).then(() => { closed = true })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(landed).toBe(false)
      held.ack.release()
      await closing
      expect(closed).toBe(true)
      expect(landed).toBe(true)
      expect(endings()).toEqual([event])
      await host.resumeSession(owner, world.window)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(sent()).toEqual([])
    } finally {
      world.startWait = null
      start.release()
      held.ack.release()
      await Promise.allSettled([resuming, ...(initial === undefined ? [] : [initial]),
        ...(closing === undefined ? [] : [closing])])
      await world.database.completions.drain()
    }
  })
})
