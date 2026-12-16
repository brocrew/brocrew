import { describe, expect, it, vi } from 'vitest'
import { type RuntimeEvent } from '../src/index'
import { CodexRuntime } from '../src/codex'
import { completedTurn, turnCompletedNotification } from './fixtures/codex-protocol'
import {
  FakeTransport,
  adopt,
  collect,
  okThread,
  startCodex,
  startCodexInTurn,
} from './helpers/fake-codex-transport'

describe('233 · CodexSessionHandle.awaitProcessExit', () => {
  it('⛔ is the transport process, not a settled promise', async () => {
    const transport = new FakeTransport()
    const die = transport.ownsAProcess()
    transport.onRequest('thread/start', () => okThread('th_exit'))
    const runtime = new CodexRuntime(adopt(transport))
    const handle = await runtime.start({ cwd: '/tmp/x', providerHome: '/tmp/x/home' })

    const fact = handle.awaitProcessExit?.()
    expect(fact, 'a transport that owns a process must publish its exit').toBeDefined()
    // Identity: a fresh settled promise would also be defined, but would report an exit nobody saw.
    expect(fact).toBe(transport.exited)

    let exited = false
    void (fact as Promise<void>).then(() => (exited = true))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(exited, 'a live app-server must not be reported as an exit').toBe(false)

    die()
    await fact
    expect(exited).toBe(true)
    await handle.close()
  })

  it('⚑ …and says "cannot say" for a transport that owns no process', async () => {
    const transport = new FakeTransport()
    transport.onRequest('thread/start', () => okThread('th_none'))
    const runtime = new CodexRuntime(adopt(transport))
    const handle = await runtime.start({ cwd: '/tmp/x', providerHome: '/tmp/x/home' })

    // undefined, not a settled promise: the host then waits on teardown alone.
    expect(handle.awaitProcessExit?.()).toBeUndefined()
    await handle.close()
  })
})

/**
 * Shapes measured by smoke/codex-background-probe.smoke.ts. The level's own behaviour is tested
 * in background-terminals.test.ts; these tests cover the handle.
 */
describe('CodexSessionHandle — stopping one live command (275)', () => {
  const ROW = {
    itemId: 'exec-62bc2acf-84b1-41a0-8d14-505c4014166e',
    processId: '42852',
    command: 'sleep 402.278',
    cwd: '/tmp/x',
    osPid: null,
    cpuPercent: null,
    rssKb: null,
  }

  it('⛔ OFFERS the method at all — which is the whole of `canStopBackgroundWork` for Codex', async () => {
    const { handle, consumer } = await startCodex()
    // sessionDisclosures sets canStopBackgroundWork from this method's presence; without it no
    // Stop.
    expect(typeof handle.stopBackgroundWork).toBe('function')
    await handle.close()
    await consumer
  })

  it('sends `thread/backgroundTerminals/terminate` with the processId the card carries', async () => {
    const { transport, handle, consumer } = await startCodex()
    transport.onRequest('thread/backgroundTerminals/terminate', () => ({ terminated: true }))
    transport.onRequest('thread/backgroundTerminals/list', () => ({ data: [], nextCursor: null }))
    await handle.stopBackgroundWork?.('42852')
    expect(
      transport.requests.find((r) => r.method === 'thread/backgroundTerminals/terminate'),
    ).toEqual({
      method: 'thread/backgroundTerminals/terminate',
      params: { threadId: 'th_1', processId: '42852' },
    })
    await handle.close()
    await consumer
  })

  it('⛔ passes a provider refusal through — the measured -32600, not a swallowed no-op', async () => {
    const { transport, handle, consumer } = await startCodex()
    transport.failRequest('thread/backgroundTerminals/terminate')
    await expect(handle.stopBackgroundWork?.('not-an-integer')).rejects.toThrow(/failed/)
    await handle.close()
    await consumer
  })

  it('answers `false` once the session is over — no throw, and no claim that a stop was sent', async () => {
    const { transport, handle, consumer } = await startCodex()
    await handle.close()
    await consumer
    const before = transport.requests.length
    // false, so the host does not report a stop that never reached the transport. No throw.
    await expect(handle.stopBackgroundWork?.('42852')).resolves.toBe(false)
    expect(transport.requests.length).toBe(before)
  })

  it('⛔ publishes the level when a turn ends — the instant the app is about to say idle (250)', async () => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    transport.onRequest('thread/backgroundTerminals/list', () => ({
      data: [ROW],
      nextCursor: null,
    }))
    transport.notification(
      'turn/completed',
      turnCompletedNotification('th_1', completedTurn('tn_1')),
    )
    await vi.waitFor(() =>
      expect(events.some((e) => e.type === 'background_work' && (e.running?.length ?? 0) > 0)).toBe(
        true,
      ),
    )
    const level = events.find((e) => e.type === 'background_work')
    expect(level).toMatchObject({
      running: [
        {
          id: '42852',
          toolCallId: 'exec-62bc2acf-84b1-41a0-8d14-505c4014166e',
          description: 'sleep 402.278',
        },
      ],
      source: 'thread/backgroundTerminals/list',
    })
    await handle.close()
    await consumer
  })

  /** A stale turn/completed must not refresh the level: Codex lists foreground commands too. */
  it('🔴 a STALE turn/completed asks for NO level — it is not a turn boundary (287 finding 2)', async () => {
    const listCalls = (t: FakeTransport): number =>
      t.requests.filter((r) => r.method === 'thread/backgroundTerminals/list').length
    const { transport, handle, events, consumer } = await startCodexInTurn()

    // ⚑ **The paired positive, first**: turn 1's OWN completion is ours, so it asks exactly once.
    transport.onRequest('thread/backgroundTerminals/list', () => ({ data: [], nextCursor: null }))
    transport.notification(
      'turn/completed',
      turnCompletedNotification('th_1', completedTurn('tn_1')),
    )
    await vi.waitFor(() => expect(listCalls(transport)).toBe(1))

    // Turn 2 begins and runs an ordinary FOREGROUND command. From here a list would name it.
    await handle.send('two')
    await vi.waitFor(() => expect(handle.status()).toBe('working'))
    transport.onRequest('thread/backgroundTerminals/list', () => ({
      data: [ROW],
      nextCursor: null,
    }))

    // The delayed duplicate for the OLD turn, arriving while turn 2 is live.
    transport.notification(
      'turn/completed',
      turnCompletedNotification('th_1', completedTurn('tn_1')),
    )
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(listCalls(transport), 'a rejected completion buys no request').toBe(1)
    expect(
      events.filter((e) => e.type === 'background_work' && (e.running?.length ?? 0) > 0),
      'and turn 2’s foreground command never entered the registry',
    ).toEqual([])
    expect(handle.status(), 'turn 2 is still running, as 036 P1-C already required').toBe('working')
    await handle.close()
    await consumer
  })

  it('⛔ states the level on a RESUME, so a replayed ledger stops showing dead rows', async () => {
    const transport = new FakeTransport()
    transport.onRequest('thread/resume', () => okThread('th_1'))
    transport.onRequest('thread/backgroundTerminals/list', () => ({ data: [], nextCursor: null }))
    const handle = await new CodexRuntime(adopt(transport)).resume(
      { provider: 'codex', sessionId: 'th_1', cwd: '/tmp/x', rotation: 0 },
      { providerHome: '/tmp/x/home' },
    )
    const events: RuntimeEvent[] = []
    const consumer = collect(handle, events)
    // The empty level clears rows replayed for processes that died with the previous app-server.
    // A fresh start does not ask (next test).
    await vi.waitFor(() =>
      expect(events.some((e) => e.type === 'background_work' && e.running?.length === 0)).toBe(
        true,
      ),
    )
    await handle.close()
    await consumer
  })

  it('…and asks nothing on a fresh START, where there is no ledger to have replayed one', async () => {
    const { transport, handle, consumer } = await startCodex()
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(
      transport.requests.filter((r) => r.method === 'thread/backgroundTerminals/list'),
      'a guaranteed-empty answer on every session this app opens is the request 275 §1 warns about',
    ).toEqual([])
    await handle.close()
    await consumer
  })

  it('⛔ stops asking once the session closes — 273’s door, on the channel 275 opened', async () => {
    const { transport, handle, consumer } = await startCodex()
    transport.onRequest('thread/backgroundTerminals/list', () => ({
      data: [ROW],
      nextCursor: null,
    }))
    await handle.close()
    await consumer
    const after = transport.requests.filter(
      (r) => r.method === 'thread/backgroundTerminals/list',
    ).length
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(
      transport.requests.filter((r) => r.method === 'thread/backgroundTerminals/list').length,
      'the watch must not out-live the session it belongs to',
    ).toBe(after)
  })
})

/**
 * codexToolAnswerParts is tested in the-answer-a-person-can-read.test.ts. These tests cover the
 * wiring: which notification feeds it, and that the thread gate still applies.
 */
describe('CodexSessionHandle — the whole of what a tool answered (462)', () => {
  const ITEM = 'exec-462-b24c-f0b42a7ad785'
  const completed = (
    turnId: string,
    over: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    threadId: 'th_1',
    turnId,
    item: {
      type: 'dynamicToolCall',
      id: ITEM,
      namespace: 'brobot',
      tool: 'list_projects',
      arguments: {},
      status: 'completed',
      success: true,
      durationMs: 4,
      contentItems: [
        { type: 'inputText', text: 'Six projects, and you may send work into all of them.' },
        { type: 'inputText', text: '{"outcome":"ok","count":6}' },
      ],
      ...over,
    },
  })

  it('⚑ both halves are held, keyed by the id the ROW carries', async () => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/completed', completed(turnId))
    await vi.waitFor(async () => expect((await handle.toolAnswer?.(ITEM))?.parts).toHaveLength(2))
    expect((await handle.toolAnswer?.(ITEM))?.parts.map((p) => p.text)).toEqual([
      'Six projects, and you may send work into all of them.',
      '{"outcome":"ok","count":6}',
    ])

    // The answer is held under the row's own id, so a button on that row reads its own call.
    const row = events.find((e) => e.type === 'tool_result')
    expect(row?.type === 'tool_result' && row.id, 'the hold is keyed by the row’s own id').toBe(
      ITEM,
    )
    expect(row?.type === 'tool_result' && row.summary).toBe(
      'Six projects, and you may send work into all of them.',
    )

    expect(await handle.toolAnswer?.('exec-nobody'), 'an id we hold nothing for').toBeNull()
    await handle.close()
    await consumer
  })

  it('a wait the host holds keeps the session waiting until it is released once', async () => {
    const { handle, events, consumer } = await startCodexInTurn()
    const states = () => events.flatMap((e) => (e.type === 'status' ? [e.state] : []))
    const release = handle.waitForAPerson()
    await vi.waitFor(() => expect(states().at(-1)).toBe('waiting_permission'))
    release()
    release()
    await vi.waitFor(() => expect(states().at(-1)).not.toBe('waiting_permission'))
    await handle.close()
    await consumer
  })

  it('⛔ a foreign thread’s completion writes nothing — the gate above it is still the gate', async () => {
    const { transport, handle, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/completed', { ...completed(turnId), threadId: 'th_someone_else' })
    // ⚑ The control, on the same call, one field different: our own thread lands.
    transport.notification('item/completed', completed(turnId))
    await vi.waitFor(async () => expect(await handle.toolAnswer?.(ITEM)).not.toBeNull())
    expect((await handle.toolAnswer?.(ITEM))?.parts).toHaveLength(2)
    await handle.close()
    await consumer
  })

  it('⚠️ a COMMAND’s completion holds nothing here — its output has a surface of its own', async () => {
    const { transport, handle, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/completed', {
      threadId: 'th_1',
      turnId,
      item: { type: 'commandExecution', id: 'exec-cmd', command: 'ls', aggregatedOutput: 'a\nb\n' },
    })
    // ⛔ …and the control that makes the negative mean something: a tool answer on the same
    // transport, in the same turn, IS held.
    transport.notification('item/completed', completed(turnId))
    await vi.waitFor(async () => expect(await handle.toolAnswer?.(ITEM)).not.toBeNull())
    expect(
      await handle.toolAnswer?.('exec-cmd'),
      'a command’s output was held as a tool answer',
    ).toBeNull()
    await handle.close()
    await consumer
  })
})

/**
 * A detached Codex command may never send item/completed and keeps printing after turn/completed,
 * so most tests here leave the item open.
 */
describe('CodexSessionHandle — a running command’s output (300)', () => {
  const ITEM = 'exec-14dfe485-2de2-4f00-b24c-f0b42a7ad785'
  const started = (turnId: string): Record<string, unknown> => ({
    threadId: 'th_1',
    turnId,
    item: { type: 'commandExecution', id: ITEM, command: 'seq 1 12', processId: '28992' },
  })
  const delta = (turnId: string, text: string): Record<string, unknown> => ({
    threadId: 'th_1',
    turnId,
    itemId: ITEM,
    delta: text,
  })

  it('⚑ keeps what the command prints, keyed by the id the CARD carries', async () => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/started', started(turnId))
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'tick-1\n'))
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'tick-2\n'))
    await vi.waitFor(async () =>
      expect((await handle.commandOutput?.(ITEM))?.text).toBe('tick-1\ntick-2\n'),
    )

    // The delta's itemId must equal the card's id, or the tail belongs to no card.
    const call = events.find((e) => e.type === 'tool_call')
    expect(call, 'a card must exist for the tail to belong to').toBeDefined()
    expect(call?.type === 'tool_call' && call.id, 'the delta names the card’s own id').toBe(ITEM)

    expect(await handle.commandOutput?.('exec-nobody'), 'an id we hold nothing for').toBeNull()
    await handle.close()
    await consumer
  })

  it('🔴 …and KEEPS keeping it after the turn ends — which is when it becomes background work', async () => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/started', started(turnId))
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'bgtick-1\n'))
    await vi.waitFor(async () =>
      expect((await handle.commandOutput?.(ITEM))?.text).toBe('bgtick-1\n'),
    )

    // No item/completed: the turn ends while the command is still running.
    transport.notification(
      'turn/completed',
      turnCompletedNotification('th_1', completedTurn(turnId)),
    )
    await vi.waitFor(() => expect(events.filter((e) => e.type === 'turn')).toHaveLength(1))
    const eventsAtTurnEnd = events.length

    // After turn/completed the turn gate drops these as events, but the tail is fed above the gate.
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'bgtick-2\n'))
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'bgtick-3\n'))
    await vi.waitFor(async () =>
      expect((await handle.commandOutput?.(ITEM))?.text).toBe('bgtick-1\nbgtick-2\nbgtick-3\n'),
    )

    // None may become an event: the tail grows, the transcript does not.
    expect(events.length, 'a post-turn delta must reach the tail and nothing else').toBe(
      eventsAtTurnEnd,
    )
    await handle.close()
    await consumer
  })

  it('⛔ a delta for ANOTHER thread reaches neither the tail nor the transcript', async () => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/started', started(turnId))
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'ours\n'))
    await vi.waitFor(async () => expect((await handle.commandOutput?.(ITEM))?.text).toBe('ours\n'))
    const before = events.length

    // namesForeignThread runs before the tail feed, so the tail is still gated by thread.
    transport.notification('item/commandExecution/outputDelta', {
      threadId: 'th_someone_else',
      turnId,
      itemId: ITEM,
      delta: 'FOREIGN\n',
    })
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect((await handle.commandOutput?.(ITEM))?.text, 'a foreign thread wrote into our tail').toBe(
      'ours\n',
    )
    expect(events.length).toBe(before)
    await handle.close()
    await consumer
  })

  it('⚑ says the tail is CLOSED once the provider reports the item finished', async () => {
    const { transport, handle, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/started', started(turnId))
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'done\n'))
    await vi.waitFor(async () => expect((await handle.commandOutput?.(ITEM))?.closed).toBe(false))
    transport.notification('item/completed', {
      threadId: 'th_1',
      turnId,
      item: { type: 'commandExecution', id: ITEM, command: 'seq 1 12', status: 'completed' },
    })
    // ⚠️ **The text SURVIVES the close.** A card that emptied the moment the work ended would take
    // the answer away at exactly the moment it was wanted.
    await vi.waitFor(async () =>
      expect(await handle.commandOutput?.(ITEM)).toEqual({
        text: 'done\n',
        dropped: 0,
        closed: true,
      }),
    )
    await handle.close()
    await consumer
  })

  it('🔴 …and the registry’s ENDING closes it too, which is a detached command’s only closer', async () => {
    const { transport, handle, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/started', started(turnId))
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'detached\n'))
    await vi.waitFor(async () => expect((await handle.commandOutput?.(ITEM))?.closed).toBe(false))

    // No item/completed here. The level ends it: one list naming the row, then one without it.
    transport.onRequest('thread/backgroundTerminals/list', () => ({
      data: [{ itemId: ITEM, processId: '28992', command: 'seq 1 12', cwd: '/tmp/x' }],
      nextCursor: null,
    }))
    transport.notification(
      'turn/completed',
      turnCompletedNotification('th_1', completedTurn(turnId)),
    )
    await vi.waitFor(() =>
      expect(transport.requests.some((r) => r.method === 'thread/backgroundTerminals/list')).toBe(
        true,
      ),
    )
    transport.onRequest('thread/backgroundTerminals/list', () => ({ data: [], nextCursor: null }))
    await vi.waitFor(async () => expect((await handle.commandOutput?.(ITEM))?.closed).toBe(true), {
      timeout: 4_000,
    })
    expect((await handle.commandOutput?.(ITEM))?.text, 'and what it printed is still there').toBe(
      'detached\n',
    )
    await handle.close()
    await consumer
  })

  it('⛔ lets the buffers go when the session does', async () => {
    const { transport, handle, consumer } = await startCodexInTurn()
    const turnId = transport.lastTurnId
    transport.notification('item/started', started(turnId))
    transport.notification('item/commandExecution/outputDelta', delta(turnId, 'held\n'))
    await vi.waitFor(async () => expect((await handle.commandOutput?.(ITEM))?.text).toBe('held\n'))
    await handle.close()
    await consumer
    expect(await handle.commandOutput?.(ITEM)).toBeNull()
  })
})
