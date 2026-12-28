import { describe, expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from './helpers/test-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { aWakeUpWorld } from './lib/wake-up-world'
import { settle, waitFor } from './scheduled-jobs-provider-fixture'
import { deferred, deferredRelease } from './helpers/test-timing'
import { readLocalTimeFrom } from '../src/shared/local-time'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { visibleItems } from '../src/renderer/src/lib/transcript-mode'

describe('BroCrew scheduled work', () => {
  const world = aWakeUpWorld()
  const clock = (host: RuntimeHost = world.host) =>
    (host as unknown as { workReconciler: { checkScheduledWork(): void } }).workReconciler

  async function schedule(
    sender: string,
    kind: 'reminder' | 'work',
    to: string,
    when: { at: string } | { daily_at: string } | { every_hours: number },
    title: string,
  ) {
    const tool = agentToolsFor(world.host, sender).tools.find(
      (one) => one.name === 'schedule_work',
    )!
    const answer = await tool.call({ kind, to, ...when, title, text: title })
    expect(answer.structured).toMatchObject({ outcome: 'ok' })
    return answer.structured as { id: string; dueAt: number }
  }

  const when = (at: number) => ({ at: new Date(at).toISOString() })
  const read = () => world.host.readScheduledWork()

  it('delivers all four kinds from a sender that is stopped', async () => {
    const at = world.clock + 60_000
    const [sender, recipient] = await world.aFirstLife(
      async ([source, target]) => {
        await schedule(source!, 'reminder', 'a-person', when(at), 'Check the figures')
        await schedule(source!, 'work', 'a-person', when(at), 'Approve the figures')
        await schedule(source!, 'reminder', target!, when(at), 'Read the figures')
        await schedule(source!, 'work', target!, when(at), 'Summarize the figures')
      },
      'sender',
      'receiver',
    )
    world.restartsAt(at + 1)
    await waitFor(
      () => read().filter((item) => item.lastDelivery !== null).length === 4,
      'four durable deliveries',
    )
    expect(read()).toHaveLength(4)
    const reminder = read().find((item) => item.title === 'Check the figures')!
    expect(reminder.lastDelivery).toMatchObject({ dueAt: at, needsToast: true, dismissed: false })
    expect(read().find((item) => item.title === 'Approve the figures')?.lastDelivery).toMatchObject(
      { needsToast: false, link: { kind: 'action', conversation: sender } },
    )
    expect(world.ledger(sender!)).toContainEqual(
      expect.objectContaining({
        type: 'question_asked',
        prompt: 'Approve the figures',
        action: { files: [] },
      }),
    )
    expect(world.ledger(recipient!)).toContainEqual(
      expect.objectContaining({
        type: 'work_given',
        title: 'Summarize the figures',
        givenBy: sender,
      }),
    )
    expect(world.ledger(recipient!)).toContainEqual(
      expect.objectContaining({
        type: 'message_queued',
        appNotice: 'a-scheduled-reminder',
      }),
    )
    await waitFor(
      () =>
        world
          .ledger(recipient!)
          .some(
            (row) =>
              row.type === 'user_turn' &&
              row.sent?.includes('(sender), who is giving you') &&
              row.sent.includes('Summarize the figures'),
          ),
      'the scheduled work to reach the recipient with its giver',
    )
    await waitFor(() => world.handlesOf(recipient!).length === 2, 'recipient to wake')
    expect(world.handlesOf(sender!)).toHaveLength(1)
  })

  it.each(['another profile', 'the same profile', 'a removed conversation'] as const)(
    'names the sender of a reminder from %s',
    async (from) => {
      const at = world.clock + 60_000
      const [sender, recipient] = await world.aFirstLife(
        async ([source, target]) => {
          world.store.append(
            source!,
            world.store.nextOrdinal(source!),
            { type: 'titled', title: 'Figure review', author: { kind: 'person' } },
            world.clock,
          )
          await schedule(source!, 'reminder', target!, when(at), 'Read the figures')
        },
        'sender',
        from === 'the same profile' ? 'sender' : 'receiver',
      )
      if (from === 'a removed conversation') world.store.deleteTheTree([sender!])
      world.restartsAt(at + 1)
      const expected =
        from === 'a removed conversation'
          ? 'From a conversation that is no longer available'
          : `From ${world.host.whatToCallTheConversation(sender!)} (conversation ${world.host.addressOf(sender!)} · Figure review)`
      await waitFor(
        () =>
          world
            .ledger(recipient!)
            .some((row) => row.type === 'user_turn' && row.sent?.includes('Read the figures')),
        'the reminder to reach the recipient',
      )
      expect(world.ledger(recipient!)).toContainEqual(
        expect.objectContaining({
          type: 'user_turn',
          sent: expect.stringContaining(`${expected}\n\nRead the figures`),
        }),
      )
    },
  )

  it('rolls back the recipient record if delivery cannot commit and recovers after restart', async () => {
    const at = world.clock + 60_000
    const [sender, target] = await world.aFirstLife(
      async ([source, recipient]) => {
        await schedule(source!, 'work', recipient!, when(at), 'Record a result')
      },
      'giver',
      'holder',
    )
    world.db
      .exec(`CREATE TRIGGER pause_schedule_commit BEFORE UPDATE OF delivered_at ON scheduled_work
      BEGIN SELECT RAISE(ABORT, 'fictional interruption'); END`)
    const interrupted = world.restartsAt(at + 1)
    clock(interrupted).checkScheduledWork()
    await waitFor(
      () =>
        world.warnSpy.mock.calls.some((parts) =>
          parts.some((part) => String(part).includes('fictional interruption')),
        ),
      'the delivery write to reach the interrupted transaction',
    )
    expect(read()[0]).toMatchObject({ nextDueAt: at, lastDelivery: null })
    expect(world.ledger(target!).filter((row) => row.type === 'work_given')).toHaveLength(0)
    expect(world.ledger(sender!).filter((row) => row.type === 'work_sent')).toHaveLength(0)
    expect(world.store.messagesWaitingIn(target!)).toHaveLength(0)
    await interrupted.closeAll()
    world.db.exec('DROP TRIGGER pause_schedule_commit')
    world.restartsAt(at + 10_000)
    await waitFor(() => read()[0]?.lastDelivery != null, 'the saved schedule to be retried')
    expect(world.ledger(target!).filter((row) => row.type === 'work_given')).toHaveLength(1)
  })

  it('finds one committed occurrence after restart before any wake or pop-up', async () => {
    const at = world.clock + 60_000
    const [sender, target] = await world.aFirstLife(
      async ([sender, recipient]) => {
        await schedule(sender!, 'reminder', recipient!, when(at), 'Wake the holder')
        await schedule(sender!, 'reminder', 'a-person', when(at), 'Keep this visible')
        await schedule(sender!, 'work', recipient!, when(at), 'Check the count')
        await schedule(sender!, 'work', 'a-person', when(at), 'Approve the count')
      },
      'scheduler',
      'recipient',
    )
    const interrupted = world.restartsAt(at + 1)
    const stoppedBeforeWake = deferred<boolean>()
    const gate = vi
      .spyOn(interrupted['reconciliationNotices'], 'wakeReconciliationRecipient')
      .mockReturnValue(stoppedBeforeWake.promise)
    clock(interrupted).checkScheduledWork()
    expect(gate).toHaveBeenCalledOnce()
    expect(world.store.messagesWaitingIn(target!)).toHaveLength(2)
    expect(world.handlesOf(target!)).toHaveLength(1)
    expect(
      read().find((item) => item.kind === 'reminder' && item.to.kind === 'person')?.lastDelivery
        ?.needsToast,
    ).toBe(true)
    await interrupted.closeAll()
    stoppedBeforeWake.resolve(false)
    world.restartsAt(at + 10_000)
    await waitFor(
      () => world.ledger(target!).some((row) => row.type === 'user_turn'),
      'the recorded message to reach a provider turn',
    )
    expect(world.handlesOf(target!)).toHaveLength(2)
    expect(world.handlesOf(sender!)).toHaveLength(1)
    expect(world.ledger(target!).filter((row) => row.type === 'work_given')).toHaveLength(1)
    expect(world.ledger(sender!).filter((row) => row.type === 'question_asked')).toHaveLength(1)
    expect(
      world
        .ledger(target!)
        .filter((row) => row.type === 'message_queued' && row.appNotice === 'a-scheduled-reminder'),
    ).toHaveLength(1)
    const person = read().find((item) => item.kind === 'reminder' && item.to.kind === 'person')!
    const occurrence = { id: person.id, dueAt: at }
    expect(
      await executeRuntimeCommand(world.host, world.window, {
        kind: 'claimScheduledReminderToast',
        ...occurrence,
      }),
    ).toBe(true)
    expect(world.host.claimScheduledReminderToast(occurrence)).toBe(false)
    expect(read().find((item) => item.id === person.id)?.lastDelivery?.dismissed).toBe(false)
    expect(world.host.dismissScheduledReminder(occurrence)).toBe(true)
  })

  it('shows self reminders again on each turn and removes a cancelled occurrence', async () => {
    const sender = await world.opens('self-reminders')
    await world.host.setApprovalMode(sender, 'auto', world.window)
    const { id, dueAt } = await schedule(
      sender,
      'reminder',
      'this-conversation',
      when(world.clock + 60_000),
      'Check it before lunch',
    )
    const send = async (text: string) => {
      const before = world.ledger(sender).filter((event) => event.type === 'turn').length
      await world.host.send(sender, text, world.window)
      await waitFor(
        () => world.ledger(sender).filter((event) => event.type === 'turn').length > before,
        'the turn to end',
      )
      const turn = world
        .ledger(sender)
        .find((event) => event.type === 'user_turn' && event.text.startsWith(text))
      return turn?.type === 'user_turn' ? turn.sent : undefined
    }
    for (const text of ['First check', 'Second check']) {
      expect(await send(text)).toContain('Check it before lunch')
    }
    expect(
      await executeRuntimeCommand(world.host, world.window, { kind: 'cancelScheduledWork', id }),
    ).toBe(true)
    expect(read()).toHaveLength(0)
    world.clock = dueAt + 1
    clock().checkScheduledWork()
    const last = await send('After cancellation')
    expect(last).toContain('A person cancelled your reminder “Check it before lunch”.')
    expect(await send('One more')).not.toContain('Check it before lunch')
    expect(
      world
        .ledger(sender)
        .some(
          (event) => event.type === 'message_queued' && event.appNotice === 'a-scheduled-reminder',
        ),
    ).toBe(false)
  })

  it('delivers one missed daily run and keeps the next local time', async () => {
    world.clock = new Date(2026, 11, 1, 5).getTime()
    const sender = await world.opens('morning')
    const { id, dueAt } = await schedule(
      sender,
      'reminder',
      'a-person',
      { daily_at: '06:00' },
      'Check the queue',
    )
    expect(dueAt).toBe(new Date(2026, 11, 1, 6).getTime())
    await world.host.closeAll()
    const afterThreeMissed = new Date(2026, 11, 3, 11).getTime()
    world.restartsAt(afterThreeMissed)
    await waitFor(() => read()[0]?.lastDelivery?.dueAt === dueAt, 'one missed morning')
    expect(read()).toHaveLength(1)
    expect(read()[0]).toMatchObject({ nextDueAt: new Date(2026, 11, 4, 6).getTime() })
    expect(world.host.claimScheduledReminderToast({ id, dueAt })).toBe(true)
    clock().checkScheduledWork()
    expect(world.host.claimScheduledReminderToast({ id, dueAt })).toBe(false)
    const secondDueAt = new Date(2026, 11, 4, 6).getTime()
    world.clock = secondDueAt
    clock().checkScheduledWork()
    expect(read()[0]).toMatchObject({
      nextDueAt: new Date(2026, 11, 5, 6).getTime(),
      lastDelivery: { dueAt: secondDueAt, needsToast: true },
      reminderOccurrences: [
        { dueAt, needsToast: false },
        { dueAt: secondDueAt, needsToast: true },
      ],
    })
    expect(world.host.dismissScheduledReminder({ id, dueAt })).toBe(true)
    expect(world.host.claimScheduledReminderToast({ id, dueAt: secondDueAt })).toBe(true)
    expect(read()[0]?.reminderOccurrences.map((entry) => entry.dueAt)).toEqual([secondDueAt])
    expect(world.host.cancelScheduledWork(id)).toBe(true)
    expect(read()[0]).toMatchObject({
      nextDueAt: null,
      reminderOccurrences: [{ dueAt: secondDueAt }],
    })
  })

  it('uses the Mac calendar and runs once on a day with a repeated wall-clock minute', async () => {
    const first = Date.UTC(2026, 10, 1, 1, 30)
    const offsetDrops = Date.UTC(2026, 10, 1, 2)
    // An explicit zone, independent of Node's process zone and its time-zone database.
    const zone = { before: 3_600_000, changes: [{ at: offsetDrops, offset: 0 }], rule: null }
    readLocalTimeFrom(() => zone)
    try {
      world.clock = first - 60_000
      const sender = await world.opens('local-clock')
      const { dueAt } = await schedule(
        sender,
        'reminder',
        'a-person',
        { daily_at: '02:30' },
        'Read the local clock',
      )
      expect(dueAt).toBe(first)
      world.clock = first
      clock().checkScheduledWork()
      expect(read()[0]?.nextDueAt).toBe(Date.UTC(2026, 10, 2, 2, 30))
    } finally {
      readLocalTimeFrom(() => null)
    }
  })

  it.each([false, true])(
    'keeps the scheduled work behind an earlier arrival (hourly clock rollback: %s)',
    async (hourly) => {
      let at = world.clock + 60_000
      const [, target] = await world.aFirstLife(
        async ([sender, recipient]) => {
          const saved = await schedule(
            sender!,
            'work',
            recipient!,
            hourly ? { every_hours: 2 } : when(at),
            'Later scheduled work',
          )
          if (hourly) at = saved.dueAt
        },
        'scheduler',
        'recipient',
      )
      const resume = deferredRelease()
      world.control.holdResume = resume.promise
      const host = world.restartsAt(at - 60_000)
      const arrival = host.send(target!, 'Earlier arrival', world.window)
      try {
        await waitFor(
          () => world.control.resumedAt.length === 1,
          'the earlier send to start opening',
        )
        world.clock = at
        clock(host).checkScheduledWork()
        expect(read()[0]?.lastDelivery).toBeNull()
        if (hourly) world.clock = at - 100
      } finally {
        resume.release()
      }
      await arrival
      await waitFor(() => read()[0]?.lastDelivery != null, 'scheduled work to enter the queue')
      const rows = world.ledger(target!)
      const earlier = rows.findIndex(
        (row) => row.type === 'user_turn' && row.text.startsWith('Earlier arrival'),
      )
      const scheduled = rows.findIndex(
        (row) => row.type === 'work_given' && row.title === 'Later scheduled work',
      )
      expect(earlier).toBeGreaterThanOrEqual(0)
      expect(scheduled).toBeGreaterThan(earlier)
      if (hourly) {
        expect(read()[0]?.nextDueAt).toBe(at + 2 * 3_600_000)
        world.clock = at + 1000
        clock(host).checkScheduledWork()
        await settle()
        expect(world.ledger(target!).filter((row) => row.type === 'work_given')).toHaveLength(1)
      }
    },
  )

  async function liveGiveFixture() {
    const sender = await world.opens('planner')
    const tools = agentToolsFor(world.host, sender).tools
    const created = await tools
      .find((tool) => tool.name === 'create_agent')!
      .call({
        profile_slug: 'live-recipient',
        provider: 'claude',
      })
    expect(created.structured).toMatchObject({ outcome: 'ok' })
    const target = await world.opens('live-recipient')
    const gate = deferredRelease()
    const entered = deferredRelease()
    const admissions = world.host['turnGate']
    const actual = admissions.assertCanTakeTurn.bind(admissions)
    vi.spyOn(admissions, 'assertCanTakeTurn').mockImplementation(async (...args) => {
      if (args[1] === 'queue') {
        entered.release()
        await gate.promise
      }
      return actual(...args)
    })
    const give = (title: string) =>
      tools
        .find((tool) => tool.name === 'give_work')!
        .call({
          to: target,
          profile: 'live-recipient',
          title,
          brief: 'Start with the ledger.',
          definition_of_done: 'The ledger is checked.',
        })
    return { sender, target, gate, entered, give }
  }

  it('keeps each deadline in order between ordinary live gives', async () => {
    const { sender, target, gate, entered, give } = await liveGiveFixture()
    const { dueAt } = await schedule(
      sender,
      'work',
      target,
      when(world.clock + 60_000),
      'First scheduled work',
    )
    const { dueAt: secondDueAt } = await schedule(
      sender,
      'work',
      target,
      when(dueAt + 60_000),
      'Second scheduled work',
    )

    const earlier = give('Earlier work')
    const arrivals = (world.host as unknown as { arrivals: Map<string, Promise<void>> }).arrivals
    let later: ReturnType<typeof give> | undefined
    try {
      await Promise.race([
        entered.promise,
        earlier.then((outcome) => {
          throw new Error(
            `The earlier give did not reach admission: ${JSON.stringify(outcome.structured)}`,
          )
        }),
      ])
      for (const at of [dueAt, secondDueAt]) {
        world.clock = at
        clock().checkScheduledWork()
      }
      expect(read().every((row) => row.lastDelivery === null)).toBe(true)
      const ahead = arrivals.get(target)
      later = give('Later work')
      await waitFor(() => arrivals.get(target) !== ahead, 'the later give to enter admission')
    } finally {
      gate.release()
    }
    expect((await earlier).structured).toMatchObject({ outcome: 'ok' })
    expect((await later)?.structured).toMatchObject({ outcome: 'ok' })
    const recorded = world
      .ledger(target)
      .flatMap((row) => (row.type === 'work_given' ? [row.title] : []))
    expect(recorded).toEqual([
      'Earlier work',
      'First scheduled work',
      'Second scheduled work',
      'Later work',
    ])
  })

  it('lets an earlier reopen finish before a stopped live give and its scheduled delivery', async () => {
    const { sender, target, gate, entered, give } = await liveGiveFixture()
    const { dueAt } = await schedule(
      sender,
      'work',
      target,
      when(world.clock + 60_000),
      'Scheduled work',
    )
    const reopening = deferredRelease()
    world.control.holdResume = reopening.promise
    const firstGive = give('Live give')
    let personSend: ReturnType<RuntimeHost['send']> | undefined
    try {
      await entered.promise
      await world.host.close(target, world.window)
      personSend = world.host.send(target, 'I am reopening this conversation.', world.window)
      await waitFor(() => world.control.resumedAt.length === 1, 'the earlier reopen to be held')
      world.clock = dueAt
      clock().checkScheduledWork()
      gate.release()
      await settle()
      expect(world.ledger(target).filter((row) => row.type === 'work_given')).toHaveLength(0)
      expect(read()[0]?.lastDelivery).toBeNull()
    } finally {
      gate.release()
      reopening.release()
    }
    await personSend
    expect((await firstGive).structured).toMatchObject({ outcome: 'ok' })
    await waitFor(() => read()[0]?.lastDelivery != null, 'the scheduled work to be recorded')
    const ledger = world.ledger(target)
    const person = ledger.findIndex((row) => row.type === 'user_turn')
    const live = ledger.findIndex((row) => row.type === 'work_given' && row.title === 'Live give')
    const scheduled = ledger.findIndex(
      (row) => row.type === 'work_given' && row.title === 'Scheduled work',
    )
    expect(person).toBeGreaterThanOrEqual(0)
    expect(live).toBeGreaterThan(person)
    expect(scheduled).toBeGreaterThan(live)
  })

  it('keeps the queued delivery after a failed wake without starting on every backstop', async () => {
    const at = world.clock + 60_000
    const [, target] = await world.aFirstLife(
      async ([sender, recipient]) => {
        await schedule(sender!, 'reminder', recipient!, when(at), 'Check on return')
      },
      'scheduler',
      'recipient',
    )
    world.control.failResume = true
    const host = world.restartsAt(at)
    const gate = vi.spyOn(host['reconciliationNotices'], 'wakeReconciliationRecipient')
    await waitFor(
      () =>
        read()[0]?.lastDelivery != null && world.store.scheduledWork().needingWake().length === 0,
      'the failed automatic wake to settle',
    )
    expect(gate).toHaveBeenCalledOnce()
    clock(host).checkScheduledWork()
    await settle()
    expect(gate).toHaveBeenCalledOnce()
    expect(world.store.messagesWaitingIn(target!)).toHaveLength(1)
    expect(world.ledger(target!)).toContainEqual({
      type: 'error',
      fatal: false,
      message: 'the machine refused to spawn',
      presentation: {
        message: 'Couldn’t start. Write to try again.',
        repeat: 'same-message-once',
      },
    })
  })

  it('asks for a pair and delivers a queued reminder after the person starts an old conversation', async () => {
    const at = world.clock + 60_000
    const title = 'Check the figures after returning'
    const [, oldConversation] = await world.aFirstLife(
      async ([sender, recipient]) => {
        await world.host.setApprovalMode(recipient!, 'auto', world.window)
        await schedule(sender!, 'reminder', recipient!, when(at), title)
      },
      'scheduler',
      'recipient',
    )
    const target = oldConversation!
    const model = world.store.find(target)!.model!
    const connectionId = world.store.connectionOf(target)!
    world.db.prepare('UPDATE provider_session SET model = NULL WHERE id = ?').run(target)
    expect(world.store.find(target)?.model).toBeNull()

    const host = world.restartsAt(at)
    const wake = vi.spyOn(host['reconciliationNotices'], 'wakeReconciliationRecipient')
    await waitFor(
      () =>
        read()[0]?.lastDelivery != null && world.store.scheduledWork().needingWake().length === 0,
      'the automatic wake to settle',
    )
    clock(host).checkScheduledWork()
    await settle()
    expect(wake).toHaveBeenCalledOnce()
    expect(world.handlesOf(target)).toHaveLength(1)
    const waiting = world.store.messagesWaitingIn(target)
    expect(waiting).toHaveLength(1)

    const transcript = createTranscript()
    for (const event of world.ledger(target)) applyEvent(transcript, event)
    const notices = visibleItems(transcript.items).flatMap((item) =>
      item.kind === 'notice' ? [item.text] : [],
    )

    const answer = await executeRuntimeCommand(host, world.window, {
      kind: 'startAndSend',
      sessionId: target,
      text: 'Continue with the figures.',
      choice: { connectionId, model },
    })
    expect(answer).toMatchObject({ sent: { sessionId: target } })
    const reminderTurns = () =>
      world
        .ledger(target)
        .filter((event) => event.type === 'user_turn' && event.sent?.includes(title))
    await waitFor(() => reminderTurns().length > 0, 'the queued reminder to reach the provider')
    await waitFor(
      () => world.store.messagesWaitingIn(target).length === 0,
      'the new message to follow the reminder',
    )
    expect(reminderTurns()).toHaveLength(1)
    const went = world
      .ledger(target)
      .flatMap((event) => (event.type === 'user_turn' ? [event.sent ?? event.text] : []))
      .filter((words) => words.includes(title) || words.includes('Continue with the figures.'))
    expect(went).toHaveLength(2)
    expect(went[0]).toContain(title)
    expect(went[1]).toContain('Continue with the figures.')
    expect(notices).toEqual(['Scheduled delivery queued. Choose a connection and model.'])
  })

  it('leaves an explicit Stop in force until the person sends another message', async () => {
    const sender = await world.opens('planner')
    const target = await world.opens('stopped-recipient')
    const { dueAt } = await schedule(
      sender,
      'reminder',
      target,
      when(world.clock + 60_000),
      'Continue the check',
    )
    await world.host.interrupt(target, world.window)
    world.clock = dueAt
    clock().checkScheduledWork()
    expect(read()[0]).toMatchObject({ held: 'stopped', lastDelivery: null })
    expect(world.store.messagesWaitingIn(target)).toHaveLength(0)
    await world.host.send(target, 'You can continue.', world.window)
    await waitFor(() => read()[0]?.lastDelivery != null, 'the reminder to become deliverable')
    expect(read()[0]).toMatchObject({ held: null, nextDueAt: null, lastDelivery: { dueAt } })
  })

  it('holds an archived recipient and wakes it after restoration', async () => {
    const sender = await world.opens('planner')
    const target = await world.opens('archived-recipient')
    const { dueAt } = await schedule(
      sender,
      'reminder',
      target,
      when(world.clock + 60_000),
      'Check after returning',
    )
    expect(await world.host.archiveConversation(target)).toMatchObject({ done: true })
    world.clock = dueAt + 1
    clock().checkScheduledWork()
    expect(read()[0]).toMatchObject({ held: 'archived', nextDueAt: dueAt, lastDelivery: null })
    expect(world.handlesOf(target)).toHaveLength(1)
    expect(world.host.restoreConversation(target)).toMatchObject({ done: true })
    await waitFor(() => world.handlesOf(target).length === 2, 'the restored recipient to wake')
    expect(read()[0]).toMatchObject({ held: null, nextDueAt: null, lastDelivery: { dueAt } })
  })
})
