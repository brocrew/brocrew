import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { WorkCommands } from '../src/main/database/work'
import { newWorkId } from '../src/main/db/ids'
import { deferred, McpRequestSink, mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('update-work publishes its committed prefix after acknowledgment, even on later failure', () => {
  let world: McpRequestWorld
  let work: WorkCommands
  let host: RuntimeHost
  let owner: string
  let piece: string
  let file: string

  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    work = world.database.work
    owner = await world.open(host)
    piece = world.store.rootOf(owner)!.piece
    file = join(world.work, 'fictional-update.md')
    writeFileSync(file, 'Fictional resource for the update command.')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  function update() {
    return host.updateWork({
      piece, title: 'Title from this update', status: 'Status from this update',
      on: null, brief: null, close: false, resources: [file],
    }, { ownerId: agentCallerId(owner) })
  }

  it('shows the exact earlier rows before rejecting the failed resource cut', async () => {
    world.db.exec(`CREATE TRIGGER fictional_resource_failure BEFORE INSERT ON work_resource
      BEGIN SELECT RAISE(ABORT, 'fictional update resource failure'); END`)
    const entered = deferred()
    const ack = deferred()
    const record = work.recordOrdinaryWorkChange.bind(work)
    vi.spyOn(work, 'recordOrdinaryWorkChange').mockImplementationOnce(async (input) => {
      const result = await record(input)
      entered.release()
      await ack.promise
      return result
    })
    const messagesBefore = world.window.messages.length
    const updating = update()
    const rejected = expect(updating).rejects.toThrow('fictional update resource failure')
    try {
      await entered.promise
      expect(world.store.events(owner).filter((row) =>
        row.event.type === 'work_retitled' || row.event.type === 'work_status_set')
        .map((row) => row.event.type)).toEqual(['work_retitled'])
      expect(world.store.resourcesOf(piece)).toEqual([])
      expect(world.window.messages.slice(messagesBefore).filter((row) =>
        row.event.type === 'work_retitled' || row.event.type === 'work_status_set')).toEqual([])
      ack.release()
      await rejected
      expect(world.window.messages.slice(messagesBefore).filter((row) =>
        row.event.type === 'work_retitled' || row.event.type === 'work_status_set')
        .map((row) => row.event.type)).toEqual(['work_retitled', 'work_status_set'])
      expect(world.store.resourcesOf(piece)).toEqual([])
    } finally {
      ack.release()
      await Promise.allSettled([updating, rejected])
    }
  })

  it('ends the live update on status failure and gives a later independent update its own attempt', async () => {
    world.db.exec(`CREATE TRIGGER fictional_status_failure BEFORE INSERT ON events
      WHEN NEW.type = 'work_status_set'
      BEGIN SELECT RAISE(ABORT, 'fictional update status failure'); END`)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const append = vi.spyOn(world.store, 'append')
    const messagesBefore = world.window.messages.length
    await expect(update()).rejects.toMatchObject({
      name: 'RecordWriteFailed', cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(world.store.resourcesOf(piece)).toEqual([])
    expect(append.mock.calls.filter((call) => call[2].type === 'work_status_set')).toHaveLength(1)
    const messages = world.window.messages.slice(messagesBefore)
    expect(messages.filter((row) => row.event.type === 'work_status_set')).toEqual([])
    expect(messages.filter((row) => row.event.type === 'work_retitled')).toHaveLength(1)
    expect(messages.filter((row) => row.event.type === 'error' &&
      row.event.message.includes('could not save the change'))).toHaveLength(1)
    world.db.exec('DROP TRIGGER fictional_status_failure')
    expect(await update()).toMatchObject({ ok: true, kept: [{ role: 'made' }] })
    expect(world.store.resourcesOf(piece)).toHaveLength(1)
    expect(append.mock.calls.filter((call) => call[2].type === 'work_status_set')).toHaveLength(2)
  })

  it('stops on a raw live title-send error before status, resources or later work', async () => {
    const cause = new Error('fictional live title-send failure')
    const send = world.window.send.bind(world.window)
    vi.spyOn(world.window, 'send').mockImplementation((message) => {
      if (message.sessionId === owner && message.event.type === 'work_retitled') throw cause
      send(message)
    })
    const ordinary = vi.spyOn(work, 'recordOrdinaryWorkChange')
    const resources = vi.spyOn(work, 'keepWorkResources')
    await expect(update()).rejects.toBe(cause)
    expect(ordinary.mock.calls.map(([input]) => input.event.type)).toEqual(['work_retitled'])
    expect(resources).not.toHaveBeenCalled()
    expect(world.ledger(owner).filter((event) => event.type === 'work_retitled')).toHaveLength(1)
    expect(world.ledger(owner).filter((event) => event.type === 'work_status_set')).toEqual([])
    expect(world.store.resourcesOf(piece)).toEqual([])
  })

  it('stops on a watched stopped title provider error before the next native cut', async () => {
    await host.close(owner, THE_APP_ITSELF)
    await host.look(owner, new McpRequestSink('webContents:update-record'), false)
    const cause = new Error('fictional stopped title provider failure')
    vi.spyOn(world.database.catalogue, 'recordedOne').mockRejectedValueOnce(cause)
    const ordinary = vi.spyOn(work, 'recordOrdinaryWorkChange')
    const resources = vi.spyOn(work, 'keepWorkResources')
    await expect(update()).rejects.toBe(cause)
    expect(ordinary.mock.calls.map(([input]) => input.event.type)).toEqual(['work_retitled'])
    expect(resources).not.toHaveBeenCalled()
    expect(world.ledger(owner).filter((event) => event.type === 'work_retitled')).toHaveLength(1)
    expect(world.ledger(owner).filter((event) => event.type === 'work_status_set')).toEqual([])
  })

  it('continues a stopped ordinary native failure with the next independent cut', async () => {
    await host.close(owner, THE_APP_ITSELF)
    world.db.exec(`CREATE TRIGGER fictional_stopped_title_failure BEFORE INSERT ON events
      WHEN NEW.type = 'work_retitled'
      BEGIN SELECT RAISE(ABORT, 'fictional stopped title failure'); END`)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const ordinary = vi.spyOn(work, 'recordOrdinaryWorkChange')
    expect(await update()).toMatchObject({ ok: true, kept: [{ role: 'made' }] })
    expect(ordinary.mock.calls.map(([input]) => input.event.type)).toEqual(['work_retitled', 'work_status_set'])
    expect(world.ledger(owner).filter((event) => event.type === 'work_retitled')).toEqual([])
    expect(world.ledger(owner).filter((event) => event.type === 'work_status_set')).toHaveLength(1)
    expect(world.store.resourcesOf(piece)).toHaveLength(1)
  })

  it('reads the current piece at its queued turn before any native update', async () => {
    const root = world.store.rootOf(owner)!
    const number = world.store.numberUnder(root.piece)
    const child = newWorkId()
    world.store.recordGive({
      piece: child, parent: root.piece, number, owner, givenBy: null,
      title: 'A fictional child', brief: 'Record the fictional result.', folder: null, inputs: [],
    }, world.store.nextOrdinal(owner), {
      type: 'work_given', piece: child, label: `${root.label}.${number}`, parent: root.piece,
      givenBy: null, title: 'A fictional child', brief: 'Record the fictional result.',
      definitionOfDone: 'The fictional result is recorded.',
    }, 1)
    const barrier = deferred()
    const first = world.database.completions.accept(async () => {
      await barrier.promise
      world.store.append(owner, world.store.nextOrdinal(owner), {
        type: 'work_closed', piece: child, by: owner,
      }, 2)
    }, () => undefined)
    const ordinary = vi.spyOn(work, 'recordOrdinaryWorkChange')
    const changing = host.updateWork({
      piece: child, title: null, status: 'This must not revive a closed piece',
      on: null, brief: null, close: false, resources: [],
    }, { ownerId: agentCallerId(owner) })
    try {
      barrier.release()
      expect(await changing).toMatchObject({ ok: false, rail: 'that-piece-has-ended' })
      expect(ordinary).not.toHaveBeenCalled()
      expect(world.ledger(owner).filter((event) => event.type === 'work_status_set' && event.piece === child)).toEqual([])
    } finally {
      barrier.release()
      await Promise.allSettled([first, changing])
    }
  })

  it('joins the accepted prefix through quit before the writer closes', async () => {
    const entered = deferred()
    const ack = deferred()
    const record = work.recordOrdinaryWorkChange.bind(work)
    vi.spyOn(work, 'recordOrdinaryWorkChange').mockImplementationOnce(async (input) => {
      const result = await record(input)
      entered.release()
      await ack.promise
      return result
    })
    const changing = update()
    let closed = false
    let quitting: Promise<void> | undefined
    try {
      await entered.promise
      quitting = host.closeAll().then(async () => {
        await world.closeDatabase()
        closed = true
      })
      expect(host.closing).toBe(true)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      expect(world.ledger(owner).filter((event) => event.type === 'work_status_set')).toEqual([])
      ack.release()
      expect(await changing).toMatchObject({ ok: true })
      await quitting
      host = await world.restart()
      expect(world.ledger(owner).filter((event) => event.type === 'work_retitled')).toHaveLength(1)
      expect(world.ledger(owner).filter((event) => event.type === 'work_status_set')).toHaveLength(1)
      expect(world.store.resourcesOf(piece)).toHaveLength(1)
    } finally {
      ack.release()
      await Promise.allSettled([changing, ...(quitting === undefined ? [] : [quitting])])
    }
  })

  it('samples the empty-resource clock after both ordinary publications and preserves its raw failure', async () => {
    const cause = new Error('fictional empty-resource clock failure')
    const clock = host as unknown as { now(): number }
    vi.spyOn(clock, 'now').mockImplementationOnce(() => { throw cause })
    const resources = vi.spyOn(work, 'keepWorkResources')
    const messagesBefore = world.window.messages.length
    await expect(host.updateWork({
      piece, title: 'Title before the empty resource clock', status: 'Status before that clock',
      on: null, brief: null, close: false, resources: [],
    }, { ownerId: agentCallerId(owner) })).rejects.toBe(cause)
    expect(world.window.messages.slice(messagesBefore).filter(({ event }) =>
      event.type === 'work_retitled' || event.type === 'work_status_set')
      .map(({ event }) => event.type)).toEqual(['work_retitled', 'work_status_set'])
    expect(resources).not.toHaveBeenCalled()
  })

  it('does not hand a mailbox to the provider while an accepted native work receipt is held', async () => {
    const turn = deferred()
    world.turnWait = turn.promise
    await host.send(owner, 'A fictional turn already under way.', world.window)
    await vi.waitFor(() => expect(world.handles.get('writer')?.status()).toBe('working'))
    const queuedWords = 'Fictional queued words after the accepted update.'
    await host.queueMessage(owner, queuedWords, world.window)
    const sent = () => world.sent.filter((one) => one.text.includes(queuedWords))
    expect(world.store.messagesWaitingIn(owner).map((row) => row.text)).toContain(queuedWords)
    expect(sent()).toEqual([])
    const entered = deferred()
    const ack = deferred()
    const record = work.recordOrdinaryWorkChange.bind(work)
    vi.spyOn(work, 'recordOrdinaryWorkChange').mockImplementationOnce(async (input) => {
      const result = await record(input)
      entered.release()
      await ack.promise
      return result
    })
    const changing = update()
    try {
      await entered.promise
      world.turnWait = null
      turn.release()
      await vi.waitFor(() => expect(world.handles.get('writer')?.status()).not.toBe('working'))
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(sent()).toEqual([])
      ack.release()
      expect(await changing).toMatchObject({ ok: true })
      await vi.waitFor(() => expect(sent()).toHaveLength(1))
    } finally {
      world.turnWait = null
      turn.release()
      ack.release()
      await Promise.allSettled([changing])
    }
  })

  it('keeps start-deferred rows behind the containing prefix when arrival occurs during a resource ACK', async () => {
    await host.close(owner, THE_APP_ITSELF)
    const starting = deferred()
    world.startWait = starting.promise
    const resumed = host.resumeSession(owner, world.window)
    const resourcesEntered = deferred()
    const resourcesAck = deferred()
    let changing: ReturnType<typeof update> | undefined
    try {
      await vi.waitFor(() => expect(world.launches.some((one) => one.kind === 'resume')).toBe(true))
      const keep = work.keepWorkResources.bind(work)
      vi.spyOn(work, 'keepWorkResources').mockImplementationOnce(async (input) => {
        const result = await keep(input)
        resourcesEntered.release()
        await resourcesAck.promise
        return result
      })
      const ordinary = vi.spyOn(work, 'recordOrdinaryWorkChange')
      changing = update()
      await resourcesEntered.promise
      world.startWait = null
      starting.release()
      await resumed
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(world.ledger(owner).filter((event) =>
        event.type === 'work_retitled' || event.type === 'work_status_set')).toEqual([])
      expect(ordinary).not.toHaveBeenCalled()
      resourcesAck.release()
      expect(await changing).toMatchObject({ ok: true })
      await world.database.completions.drain()
      expect(world.ledger(owner).filter((event) =>
        event.type === 'work_retitled' || event.type === 'work_status_set')
        .map((event) => event.type)).toEqual(['work_retitled', 'work_status_set'])
      expect(ordinary).toHaveBeenCalledTimes(2)
      expect(ordinary.mock.calls.map(([input]) => input.owner.state)).toEqual(['live', 'live'])
      expect(world.store.resourcesOf(piece)).toHaveLength(1)
    } finally {
      world.startWait = null
      starting.release()
      resourcesAck.release()
      await Promise.allSettled([resumed, ...(changing === undefined ? [] : [changing])])
    }
  })
})
