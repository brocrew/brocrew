import { describe, expect, it, vi } from 'vitest'
import { clockTime } from '../src/shared/clock'
import {
  acceptedGive as accepted,
  aServiceWithHeldFirstBrief,
  callAs as call,
} from './helpers/a-service-world'
import {
  installServiceTakesFixture,
  aServiceAndACaller,
  handedOver,
  handedOverIn,
  piecesOf,
  sentWithoutReminders,
  stateOf,
  world,
} from './helpers/a-service-takes-fixture'

/** The active piece keeps the service until it ends. */

describe('a service takes one piece at a time', () => {
  installServiceTakesFixture()

  it('launches its one conversation for its first piece, under its own id, and replaces nothing', async () => {
    const { host, caller } = await aServiceAndACaller()
    const one = accepted(await world.gives(host, caller, 'browser-driver'))
    const recorded = world.conversationsRecorded()
    await handedOver(one.owner, one.piece)
    expect(world.conversationsRecorded()).toBe(recorded)
    expect(world.startedAs).toEqual(['caller', 'browser-driver'])
    const types = world.ledger(one.owner).map((row) => row.type)
    expect(types[0]).toBe('work_given')
    expect(types).toContain('launched')
    expect(types).not.toContain('replaced_by')
    expect(handedOverIn(one.owner)).toEqual([one.piece])
  })

  it('hands the oldest piece over alone, and the next only once it has ended and the service is quiet', async () => {
    const { host, caller } = await aServiceAndACaller({ auto: true })
    const one = accepted(await world.gives(host, caller, 'browser-driver', { title: 'One' }))
    const two = accepted(await world.gives(host, caller, 'browser-driver', { title: 'Two' }))
    const three = accepted(await world.gives(host, caller, 'browser-driver', { title: 'Three' }))
    const service = one.owner
    // Its turn ends with the piece open: a stall, which keeps the queue where it is.
    await vi.waitFor(() => {
      expect(stateOf(service, one.piece)).toBe('stalled')
    })
    expect(piecesOf(service).map((piece) => piece.state)).toEqual(['stalled', 'waiting', 'waiting'])
    expect(handedOverIn(service)).toEqual([one.piece])

    // Answered, it ends; the next goes.
    await call(host, service, 'reply_to_parent', {
      piece: one.label,
      outcome: 'done',
      summary: 'Booked.',
    })
    await handedOver(service, two.piece)
    expect(stateOf(service, three.piece)).toBe('waiting')
    expect(handedOverIn(service)).toEqual([one.piece, two.piece])
    const rows = world.ledger(service)
    const replied = rows.findIndex((row) => row.type === 'work_replied' && row.piece === one.piece)
    const placed = rows.findIndex((row) => row.type === 'message_queued' && row.piece === two.piece)
    expect(replied).toBeGreaterThanOrEqual(0)
    expect(placed).toBeGreaterThan(replied)
    // Each brief took a turn of its own.
    const turns = rows.filter(
      (row) => row.type === 'user_turn' && row.appNotice !== 'a-work-wait-needs-attention',
    )
    expect(turns).toHaveLength(2)
    expect(turns.every((turn) => turn.type === 'user_turn' && turn.parts === undefined)).toBe(true)
  })

  it('keeps the piece it is on while an approval waits for a person', async () => {
    const { host, caller } = await aServiceAndACaller()
    const one = accepted(await world.gives(host, caller, 'browser-driver'))
    const two = accepted(await world.gives(host, caller, 'browser-driver'))
    await handedOver(one.owner, one.piece)
    await vi.waitFor(() => {
      expect(world.ledger(one.owner).some((row) => row.type === 'permission_request')).toBe(true)
    })
    expect(stateOf(one.owner, one.piece)).toBe('working')
    expect(stateOf(one.owner, two.piece)).toBe('waiting')
    expect(handedOverIn(one.owner)).toEqual([one.piece])
  })

  it('leaves the piece it is on open when it asks about it, and the queue with it', async () => {
    const { host, caller } = await aServiceAndACaller({ auto: true })
    const one = accepted(await world.gives(host, caller, 'browser-driver'))
    const two = accepted(await world.gives(host, caller, 'browser-driver'))
    const service = one.owner
    await vi.waitFor(() => {
      expect(stateOf(service, one.piece)).toBe('stalled')
    })
    const asked = await call(host, service, 'ask_question', {
      question: 'Which room?',
      who_answers: 'the-parent',
      piece: one.label,
    })
    expect(asked.structured).toMatchObject({ outcome: 'ok' })
    // Its caller sees it waiting on that answer; the piece behind it still waits its turn.
    expect(
      host.pieceBoard(caller).gave.map((row) => [row.piece, row.state, row.queuedBehind]),
    ).toEqual([
      [one.piece, 'waiting-on-an-answer', undefined],
      [two.piece, 'waiting', 1],
    ])
    expect(handedOverIn(service)).toEqual([one.piece])
  })

  it('two callers giving at the same moment: the oldest alone is queued and launched, under its own id', async () => {
    const { host, caller } = await aServiceAndACaller()
    world.anAgent('other-caller', 'nothing kept')
    const other = await world.aPersonOpens(host, 'other-caller')
    let release = (): void => {}
    world.startsWait = new Promise((done) => {
      release = done
    })
    const giving = Promise.all([
      world.gives(host, caller, 'browser-driver', { title: 'One' }),
      world.gives(host, other, 'browser-driver', { title: 'Two' }),
    ])
    await vi.waitFor(() => {
      expect(world.startedAs).toContain('browser-driver')
    })
    world.startsWait = null
    release()
    const [one] = (await giving).map(accepted)
    const service = one?.owner ?? ''
    const recorded = world.conversationsRecorded()
    const [oldest, next] = piecesOf(service)
    await handedOver(service, oldest?.piece ?? '')
    expect(handedOverIn(service)).toEqual([oldest?.piece])
    expect(next?.state).toBe('waiting')
    expect(world.startedAs.filter((profile) => profile === 'browser-driver')).toHaveLength(1)
    expect(world.conversationsRecorded()).toBe(recorded)
    expect(world.ledger(service).map((row) => row.type)).not.toContain('replaced_by')
    const held = world
      .ledger(service)
      .flatMap((row) => (row.type === 'message_queued' ? [row] : []))
    expect(held.map((row) => row.messageId)).toEqual([oldest?.messageId])
  })

  it.each([false, true])(
    'keeps a brief held when this app quits while its start is under way, and hands it over at the next launch (deferred %s)',
    async (deferred) => {
      const { host, one, release } = await aServiceWithHeldFirstBrief(world)
      const quiet = [
        vi.spyOn(console, 'info').mockImplementation(() => {}),
        vi.spyOn(console, 'warn').mockImplementation(() => {}),
      ]
      const closing = host.closeAll()
      release()
      await closing
      expect(world.ledger(one.owner).some((row) => row.type === 'message_unqueued')).toBe(false)
      expect(stateOf(one.owner, one.piece)).toBe('waiting')
      const next = world.aHost({ deferStartupUntilFirstList: deferred })
      if (deferred) await next.listConversations()
      await handedOver(one.owner, one.piece)
      for (const spy of quiet) spy.mockRestore()
      expect(handedOverIn(one.owner)).toEqual([one.piece])
    },
  )

  it('keeps a head whose start is under way from being taken back or closed, and hands it over once started', async () => {
    const { host, caller, one, release } = await aServiceWithHeldFirstBrief(world)
    const taken = await call(host, caller, 'withdraw_task', { piece: one.label })
    expect(taken.structured).toMatchObject({ rail: 'that-conversation-has-not-started' })
    const closed = await call(host, caller, 'update_work', { piece: one.label, close: true })
    expect(closed.structured).toMatchObject({ rail: 'that-conversation-has-not-started' })
    release()
    await handedOver(one.owner, one.piece)
    expect(handedOverIn(one.owner)).toEqual([one.piece])
  })

  it('shows the service approval wait only on its active piece, not on the queued caller’s piece', async () => {
    const { host, caller } = await aServiceAndACaller()
    world.anAgent('other-caller', 'nothing kept')
    const other = await world.aPersonOpens(host, 'other-caller')
    const one = accepted(
      await world.gives(host, caller, 'browser-driver', {
        title: 'Secret',
        brief: 'the secret brief',
      }),
    )
    const queued = accepted(await world.gives(host, caller, 'browser-driver'))
    await handedOver(one.owner, one.piece)
    await vi.waitFor(() => {
      expect(world.ledger(one.owner).some((row) => row.type === 'permission_request')).toBe(true)
    })
    expect(stateOf(one.owner, one.piece)).toBe('working')
    expect(stateOf(one.owner, queued.piece)).toBe('waiting')
    const active = await call(host, caller, 'list_tasks', { piece: one.label })
    expect(active.structured['stopped_on_a_person']).toMatchObject({
      asks: expect.stringContaining('its request to use Bash') as unknown,
    })
    const lunch = accepted(await world.gives(host, other, 'browser-driver', { title: 'Lunch' }))
    const record = await call(host, other, 'list_tasks', { piece: lunch.label })
    expect(record.structured['stopped_on_a_person']).toBeUndefined()
    expect(JSON.stringify(record.structured['held_because'] ?? '')).not.toContain('Secret')
    expect(record.text).not.toContain('secret')
    expect(record.text).not.toContain('Secret')
    expect(JSON.stringify(record.structured)).not.toContain('secret')
    expect(JSON.stringify(record.structured)).not.toContain('Secret')
  })

  it('keeps the conversation’s model and effort when the next piece names neither', async () => {
    world.anAgent('browser-driver', 'service', 'codex')
    world.anAgent('caller', 'nothing kept')
    world.store.setDefaultApprovalMode('auto')
    const host = world.aHost()
    const caller = await world.aPersonOpens(host, 'caller')
    const one = accepted(
      await world.gives(host, caller, 'browser-driver', { model: 'fake-codex-a', effort: 'high' }),
    )
    await vi.waitFor(() => {
      expect(stateOf(one.owner, one.piece)).toBe('stalled')
    })
    expect(world.store.whatItRunsOn(one.owner)).toMatchObject({ reasoningEffort: 'high' })

    host.providerSetupCompleted('codex', 'install')
    const listReads = world.listedOn.length
    const two = accepted(await world.gives(host, caller, 'browser-driver'))
    await call(host, one.owner, 'reply_to_parent', {
      piece: one.label,
      outcome: 'done',
      summary: 'Booked.',
    })
    await handedOver(one.owner, two.piece)
    expect(world.store.whatItRunsOn(one.owner)).toMatchObject({
      model: 'fake-codex-a',
      reasoningEffort: 'high',
    })
    const pairsSent = () =>
      sentWithoutReminders(one.owner).map(({ model, effort }) => [model, effort])
    await vi.waitFor(() => {
      expect(pairsSent()).toEqual([
        ['fake-codex-a', 'high'],
        ['fake-codex-a', 'high'],
      ])
    })
    expect(world.listedOn).toHaveLength(listReads)
  })

  it('runs each piece on the model and effort its give asked for', async () => {
    const { host, caller } = await aServiceAndACaller()
    const one = accepted(
      await world.gives(host, caller, 'browser-driver', { model: 'fake-claude-a', effort: 'high' }),
    )
    await handedOver(one.owner, one.piece)
    expect(world.store.whatItRunsOn(one.owner)).toMatchObject({
      model: 'fake-claude-a',
      reasoningEffort: 'high',
    })
  })

  it('ends a brief unsent when the start it needs fails: the piece stalls, its caller is told, and nothing starts it again', async () => {
    const { host, caller } = await aServiceAndACaller()
    world.startsFail = true
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const one = accepted(await world.gives(host, caller, 'browser-driver'))
    await vi.waitFor(() => {
      expect(piecesOf(one.owner)[0]).toMatchObject({
        state: 'stalled',
        stalledBecause: 'message_never_sent',
      })
    })
    await vi.waitFor(() => {
      expect(world.ledger(caller).some((row) => row.type === 'work_stall_told')).toBe(true)
    })
    world.startsFail = false
    const two = accepted(await world.gives(host, caller, 'browser-driver'))
    expect(stateOf(one.owner, two.piece)).toBe('waiting')
    expect(world.startedAs).toEqual(['caller', 'browser-driver'])
    warned.mockRestore()
  })

  it('tells callers behind a stalled piece when it stalled, and never whose it is', async () => {
    const { host, caller } = await aServiceAndACaller({ auto: true })
    world.anAgent('other-caller', 'nothing kept')
    const other = await world.aPersonOpens(host, 'other-caller')
    const one = accepted(await world.gives(host, caller, 'browser-driver', { title: 'Secret' }))
    await vi.waitFor(() => {
      expect(stateOf(one.owner, one.piece)).toBe('stalled')
    })
    const given = await call(host, other, 'give_work', {
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'browser-driver',
      title: 'Order lunch',
      brief: 'order lunch for six',
    })
    const stalledAt = clockTime(piecesOf(one.owner)[0]?.stalledAt ?? undefined)
    expect(given.structured).toMatchObject({
      delivery: 'held',
      receipt: { recipient: { state: { kind: 'queued', behind: 1 } } },
    })
    // The other caller's task is never said; the service's own address is its first task's label.
    expect(given.text).not.toContain('Secret')
    expect(given.text).not.toContain(`task ${one.label}`)
    const board = await call(host, other, 'list_tasks', {})
    expect(board.text).toContain(`queued behind 1; the active piece stalled at ${stalledAt}`)
    expect(board.text).not.toContain('Secret')
  })
})
