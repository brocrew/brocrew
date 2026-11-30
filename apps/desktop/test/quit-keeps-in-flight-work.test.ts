import { setImmediate as afterIO } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { RuntimeEvent } from '@brobot2/runtime'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { acceptedGive, aServiceAndCaller, aServiceWorld, callAs } from './helpers/a-service-world'
import { aLibraryHost, filesLibraryFixture } from './helpers/files-library-fixture'
import { deferred } from './helpers/quit-open-list-cases'
import { pushable, RecordingSink, waitFor } from './lib/host-fixture'

it('keeps a busy service’s second brief queued when quit stops its first turn', async () => {
  const world = aServiceWorld()
  const turn = deferred()
  try {
    const { host, caller } = await aServiceAndCaller(world, { auto: true })
    world.turnsWait = turn.promise
    const first = acceptedGive(
      await world.gives(host, caller, 'browser-driver', { brief: 'Count the copper beads' }),
    )
    await vi.waitFor(() => {
      expect(world.sent.some((send) => send.words.includes('Count the copper beads'))).toBe(true)
      expect(world.handleOf('browser-driver').status()).toBe('working')
    })
    const second = acceptedGive(
      await world.gives(host, caller, 'browser-driver', { brief: 'Sort the violet tiles' }),
    )
    expect(second.owner).toBe(first.owner)
    const secondState = () =>
      world.store.piecesOwnedBy(second.owner).find((piece) => piece.piece === second.piece)?.state
    expect(secondState()).toBe('waiting')

    await host.closeAll()
    expect(secondState()).toBe('waiting')
    expect(world.sent.some((send) => send.words.includes('Sort the violet tiles'))).toBe(false)
    expect(
      world
        .ledger(second.owner)
        .filter((row) => row.type === 'work_given' && row.piece === second.piece),
    ).toHaveLength(1)
  } finally {
    turn.resolve()
    await world.cleanUp()
  }
})

it('keeps unfinished streamed words in the ledger through quit', async () => {
  const world = filesLibraryFixture()
  const runtime = new FakeRuntime('codex')
  const start = runtime.start.bind(runtime)
  let push!: (event: RuntimeEvent) => void
  runtime.start = async (options) => {
    const handle = await start(options)
    handle.holdNextTurn()
    const stream = pushable(handle)
    push = stream.push
    return stream.handle as FakeSessionHandle
  }
  const host = aLibraryHost(world.directory, {
    store: world.store,
    createRuntime: () => runtime,
    closeDrainTimeoutMs: 40,
  })
  try {
    const window = new RecordingSink('fictional-stream')
    const { sessionId } = await host.createSession(
      { provider: 'codex', cwd: world.directory, approvalMode: 'auto' },
      window,
    )
    await host.send(sessionId, 'Count every brass key', window)
    const partial = { type: 'assistant_delta' as const, text: 'The first brass key is' }
    const events = () => world.store.events(sessionId).map(({ event }) => event)
    push({ type: 'status', state: 'working' })
    push(partial)
    await waitFor(() => events().some((event) => event.type === 'assistant_delta'), 'the stream')
    expect(events()).not.toContainEqual(expect.objectContaining({ type: 'assistant_message' }))

    await host.closeAll()
    const reopened = openDatabase(world.file)
    try {
      const eventsAfterQuit = createSessionStore(reopened)
        .events(sessionId)
        .map(({ event }) => event)
      expect(eventsAfterQuit).toContainEqual(expect.objectContaining(partial))
    } finally {
      reopened.close()
    }
  } finally {
    await host.closeAll()
    world.close()
  }
})

it('delivers a timed wait once after restart when it came due during quit', async () => {
  const world = aServiceWorld()
  const draining = deferred()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    world.clockStep = 0
    world.anAgent('timekeeper', 'nothing kept')
    const host = world.aHost()
    const owner = await world.aPersonOpens(host, 'timekeeper')
    const root = world.store.rootOf(owner)!
    const due = world.clock + 1_000
    const result = await callAs(host, owner, 'update_work', {
      piece: root.label,
      status: 'Check the fictional delivery again.',
      on: { time: new Date(due).toISOString() },
    })
    expect(result.structured).toMatchObject({ outcome: 'ok' })
    const reminders = () =>
      world
        .ledger(owner)
        .filter(
          (event) =>
            event.type === 'message_queued' &&
            event.appNotice === 'a-work-wait-needs-attention' &&
            event.text.includes('the time it was waiting for has come'),
        )
    await afterIO()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    expect(reminders()).toHaveLength(0)
    const handle = world.handleOf('timekeeper')
    const close = handle.close.bind(handle)
    const entered = deferred()
    vi.spyOn(handle, 'close').mockImplementation(async () => {
      entered.resolve()
      await draining.promise
      await close()
    })
    const closing = host.closeAll()
    await entered.promise
    world.clock = due + 60_000
    await vi.advanceTimersByTimeAsync(60_000)
    await afterIO()
    expect(reminders()).toHaveLength(0)
    draining.resolve()
    await closing
    expect(reminders()).toHaveLength(0)

    vi.useRealTimers()
    const next = world.aHost({ deferStartupUntilFirstList: true })
    await next.listConversations()
    await vi.waitFor(() => expect(reminders()).toHaveLength(1))
    await next.listConversations()
    await afterIO()
    expect(reminders()).toHaveLength(1)
  } finally {
    draining.resolve()
    vi.useRealTimers()
    await world.cleanUp()
  }
})
