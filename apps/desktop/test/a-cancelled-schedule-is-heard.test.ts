import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { describe, expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'
import { aWakeUpWorld } from './lib/wake-up-world'
import { settle, waitFor } from './scheduled-jobs-provider-fixture'

describe('a cancelled schedule is heard by the conversations that relied on it', () => {
  const world = aWakeUpWorld()

  const tool = (conversation: string, name: string) =>
    agentToolsFor(world.host, conversation).tools.find((one) => one.name === name)!
  async function scheduled(maker: string, to: string): Promise<string> {
    const answer = await tool(maker, 'schedule_work').call({
      kind: 'reminder',
      to,
      every_hours: 2,
      title: 'Team check',
      text: 'Ask how the team is doing.',
    })
    expect(answer.structured).toMatchObject({ outcome: 'ok' })
    return (answer.structured as { id: string }).id
  }
  const byAPerson = (id: string, reason?: string) =>
    executeRuntimeCommand(world.host, world.window, {
      kind: 'cancelScheduledWork',
      id,
      ...(reason === undefined ? {} : { reason }),
    })
  const heard = (conversation: string): string[] =>
    world
      .ledger(conversation)
      .flatMap((event) =>
        event.type === 'message_queued' && event.appNotice === 'a-schedule-that-was-cancelled'
          ? [event.text]
          : [],
      )
  const turns = (conversation: string) =>
    world.ledger(conversation).filter((event) => event.type === 'turn').length

  /** Told now: a turn of its own that this app starts, for a cancellation with a reason. */
  const toldAtOnce = (conversation: string) =>
    world
      .ledger(conversation)
      .flatMap((event) =>
        event.type === 'user_turn' && event.appNotice === 'a-schedule-cancelled-with-a-reason'
          ? [{ text: event.text, attribution: event.attribution }]
          : [],
      )
  const fromTheApp = (text: RegExp) => ({
    text: expect.stringMatching(text),
    attribution: 'app_authored',
  })

  it('with a reason, the app tells the one it was for at once and its maker without waking it', async () => {
    const maker = await world.opens('maker')
    const other = await world.opens('other')
    const id = await scheduled(maker, other)
    const before = turns(maker)

    expect(await byAPerson(id, '  We talk every day now.  ')).toBe(true)
    await waitFor(() => toldAtOnce(other).length > 0, 'the one it was for to take it')
    await settle()

    expect(toldAtOnce(other)).toEqual([
      fromTheApp(
        /^A person cancelled the reminder “Team check” that .+ made for you \(every 2 hours\)\. Reason: We talk every day now\.$/,
      ),
    ])
    expect(heard(other)).toEqual([])
    expect(toldAtOnce(maker)).toEqual([])
    expect(turns(maker)).toBe(before)
    expect(heard(maker)).toEqual([
      expect.stringMatching(
        /^A person cancelled your reminder “Team check” for .+ \(every 2 hours\)\. Reason: We talk every day now\.$/,
      ),
    ])
  })

  it('with a reason, tells a maker that scheduled it for itself at once', async () => {
    const maker = await world.opens('maker')
    const id = await scheduled(maker, 'this-conversation')

    expect(await byAPerson(id, 'We talk every day now.')).toBe(true)
    await waitFor(() => toldAtOnce(maker).length > 0, 'the maker to take it')

    expect(toldAtOnce(maker)).toEqual([
      fromTheApp(
        /^A person cancelled your reminder “Team check” \(every 2 hours\)\. Reason: We talk every day now\.$/,
      ),
    ])
    expect(heard(maker)).toEqual([])
  })

  it('with a reason, does not wake an archived conversation: it is held there instead', async () => {
    const maker = await world.opens('maker')
    const other = await world.opens('other')
    const id = await scheduled(maker, other)
    await world.host.archiveConversation(other)
    const before = turns(other)

    expect(await byAPerson(id, 'Not needed.')).toBe(true)
    await settle()

    expect(turns(other)).toBe(before)
    expect(toldAtOnce(other)).toEqual([])
    expect(heard(other)).toEqual([expect.stringMatching(/made for you .+ Reason: Not needed\.$/)])
  })

  it('without a reason, waits for their next input and starts no turn of its own', async () => {
    const maker = await world.opens('maker')
    const other = await world.opens('other')
    const id = await scheduled(maker, other)
    await world.host.setApprovalMode(other, 'auto', world.window)
    const before = [turns(maker), turns(other)]

    expect(await byAPerson(id)).toBe(true)
    await settle()

    expect([turns(maker), turns(other)]).toEqual(before)
    expect(heard(other)).toHaveLength(1)
    await world.host.send(other, 'Anything new?', world.window)
    await waitFor(() => turns(other) > before[1]!, 'the next turn to end')
    const next = world
      .ledger(other)
      .find((event) => event.type === 'user_turn' && event.text.startsWith('Anything new?'))
    expect(next?.type === 'user_turn' ? next.sent : undefined).toContain(heard(other)[0])
  })

  it('says no reason was given, once, for a reminder to its own maker', async () => {
    const maker = await world.opens('maker')
    const id = await scheduled(maker, 'this-conversation')

    expect(await byAPerson(id)).toBe(true)
    await settle()

    expect(heard(maker)).toEqual([
      'A person cancelled your reminder “Team check” (every 2 hours). Reason: no reason given.',
    ])
    expect(await byAPerson(id)).toBe(false)
    await settle()
    expect(heard(maker)).toHaveLength(1)
  })

  it('when its maker cancels it with a reason, tells the one it was for at once, naming who', async () => {
    const maker = await world.opens('maker')
    const other = await world.opens('other')
    const id = await scheduled(maker, other)

    await tool(maker, 'cancel_schedule').call({ id, reason: 'I check it myself now.' })
    await waitFor(() => toldAtOnce(other).length > 0, 'the one it was for to take it')
    await settle()

    expect(toldAtOnce(other)).toEqual([
      fromTheApp(
        /^(?!A person).+ cancelled the reminder “Team check” that it made for you \(every 2 hours\)\. Reason: I check it myself now\.$/,
      ),
    ])
    expect([...toldAtOnce(maker), ...heard(maker)]).toEqual([])
  })

  it('when its maker cancels it without one, the one it was for reads it with its next input', async () => {
    const maker = await world.opens('maker')
    const other = await world.opens('other')
    const id = await scheduled(maker, other)

    await tool(maker, 'cancel_schedule').call({ id })
    await settle()

    expect(toldAtOnce(other)).toEqual([])
    expect(heard(maker)).toEqual([])
    expect(heard(other)).toEqual([
      expect.stringMatching(
        /^.+ cancelled the reminder “Team check” that it made for you \(every 2 hours\)\. Reason: no reason given\.$/,
      ),
    ])
  })

  it('says nothing to a conversation that cancels its own reminder', async () => {
    const maker = await world.opens('maker')
    const id = await scheduled(maker, 'this-conversation')

    await tool(maker, 'cancel_schedule').call({ id, reason: 'Done.' })
    await settle()

    expect([...toldAtOnce(maker), ...heard(maker)]).toEqual([])
  })

  it('shows the person, where it was made, that an agent cancelled a reminder meant for them', async () => {
    const maker = await world.opens('maker')
    const id = await scheduled(maker, 'a-person')
    const before = turns(maker)

    await tool(maker, 'cancel_schedule').call({ id, reason: 'The meeting moved.' })
    await settle()

    expect(turns(maker)).toBe(before)
    expect(toldAtOnce(maker)).toEqual([])
    expect(heard(maker)).toEqual([
      expect.stringMatching(
        /^.+ cancelled the reminder “Team check” meant for the person \(every 2 hours\)\. Reason: The meeting moved\.$/,
      ),
    ])
  })
})

it.each(['codex', 'claude'] as const)(
  'a reason given while the server is away reaches its agent once that is back: %s',
  async (provider) => {
    const made = fixture('normal', [], undefined, provider)
    const { store } = made.world
    const app = made.host()
    const sink = new RecordingSink('webContents:1')
    try {
      const sessionId = await create(app, sink, made.connection.id, undefined, provider)
      const handle = await made.start.mock.results[0]!.value
      await executeRuntimeCommand(app, sink, { kind: 'send', sessionId, text: 'Look outside.' })
      await vi.waitFor(() =>
        expect(store.events(sessionId).some(({ event }) => event.type === 'turn')).toBe(true),
      )
      const tools = agentToolsFor(app, sessionId).tools
      const answer = await tools
        .find((one) => one.name === 'schedule_work')!
        .call({
          kind: 'reminder',
          to: 'this-conversation',
          every_hours: 2,
          title: 'Team check',
          text: 'Ask how the team is doing.',
        })
      made.loseTheLinkUnnoticed()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      const sent = vi.spyOn(handle, 'send')

      await executeRuntimeCommand(app, sink, {
        kind: 'cancelScheduledWork',
        id: (answer.structured as { id: string }).id,
        reason: 'No longer needed.',
      })
      await vi.waitFor(() => expect(store.messagesWaitingIn(sessionId)).toHaveLength(1))
      expect(sent).not.toHaveBeenCalled()

      made.nextLink()
      await app.checkServerStatus(sessionId, sink)
      await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce())
      expect(sent.mock.calls[0]![0]).toContain('A person cancelled your reminder “Team check”')
      expect(sent.mock.calls[0]![0]).toContain('Reason: No longer needed.')
      expect(store.messagesWaitingIn(sessionId)).toEqual([])
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
    }
  },
)

// The reason left for the server and the link broke before the answer: it may have arrived, so it
// does not go a second time, neither by itself nor with the next words.
it.each([
  ['sent straight in', 'codex'],
  ['sent straight in', 'claude'],
  ['waited out a pause', 'codex'],
  ['waited out a pause', 'claude'],
] as const)('a reason that may have arrived goes only once: %s, %s', async (how, provider) => {
  const made = fixture('normal', [], undefined, provider)
  const { store } = made.world
  const app = made.host()
  const sink = new RecordingSink('webContents:1')
  const command = (one: object) => executeRuntimeCommand(app, sink, one)
  const [arrived, mayGoOn] = [deferredRelease(), deferredRelease()]
  try {
    const sessionId = await create(app, sink, made.connection.id, undefined, provider)
    const turns = () => store.events(sessionId).filter(({ event }) => event.type === 'turn').length
    await command({ kind: 'send', sessionId, text: 'Look outside.' })
    await vi.waitFor(() => expect(turns()).toBe(1))
    const answer = await agentToolsFor(app, sessionId)
      .tools.find((one) => one.name === 'schedule_work')!
      .call({
        kind: 'reminder',
        to: 'this-conversation',
        every_hours: 2,
        title: 'Team check',
        text: 'Ask how the team is doing.',
      })
    // Every handle: the conversation is met again on a new one.
    const send = FakeSessionHandle.prototype.send
    const sent = vi
      .spyOn(FakeSessionHandle.prototype, 'send')
      .mockImplementationOnce(async function (this: FakeSessionHandle, ...args) {
        arrived.release()
        await mayGoOn.promise
        return send.apply(this, args)
      })
    const withTheReason = () =>
      sent.mock.calls.filter((call) => String(call[0]).includes('Reason: No longer needed.'))
    if (how === 'waited out a pause') await command({ kind: 'pause', act: 'pause' })
    await command({
      kind: 'cancelScheduledWork',
      id: (answer.structured as { id: string }).id,
      reason: 'No longer needed.',
    })
    if (how === 'waited out a pause') void command({ kind: 'pause', act: 'resume' })
    await arrived.promise
    made.loseTheLinkUnnoticed()
    await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
    mayGoOn.release()

    made.nextLink()
    await app.checkServerStatus(sessionId, sink)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const before = turns()
    await command({ kind: 'send', sessionId, text: 'Anything new?' })
    await vi.waitFor(() => expect(turns()).toBeGreaterThan(before))

    expect(withTheReason()).toHaveLength(1)
    expect(store.messagesWaitingIn(sessionId)).toEqual([])
  } finally {
    mayGoOn.release()
    vi.restoreAllMocks()
    await app.recordOpenForQuit()
    await app.closeAll()
    made.close()
    await made.world.cleanUp()
  }
})
