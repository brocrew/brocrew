import { describe, expect, it } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { repeatWords } from '../src/renderer/src/lib/scheduled-list'
import { scheduledRepeatWords } from '../src/shared/scheduled-work-words'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { aWakeUpWorld } from './lib/wake-up-world'
import { waitFor } from './scheduled-jobs-provider-fixture'

const HOUR = 3_600_000

describe('one schedule repeats every N hours', () => {
  const world = aWakeUpWorld()
  const read = () => world.host.readScheduledWork()
  const check = () =>
    (
      world.host as unknown as { workReconciler: { checkScheduledWork(): void } }
    ).workReconciler.checkScheduledWork()

  async function remindPersonEvery(hours: number) {
    const sender = await world.opens('scheduler')
    const tool = agentToolsFor(world.host, sender).tools.find(
      (one) => one.name === 'schedule_work',
    )!
    const at = world.clock
    const result = await tool.call({
      kind: 'reminder',
      to: 'a-person',
      title: 'Check',
      text: 'Check',
      every_hours: hours,
    })
    return { result, at }
  }

  it.each([
    ['reminder', 'a-person'],
    ['work', 'a-person'],
    ['reminder', 'this-conversation'],
    ['work', 'receiver'],
  ] as const)('keeps one %s for %s across missed runs and restart', async (kind, to) => {
    let start = world.clock
    const [sender, recipient] = await world.aFirstLife(
      async ([sender, recipient]) => {
        start = world.clock
        const tool = agentToolsFor(world.host, sender!).tools.find(
          (one) => one.name === 'schedule_work',
        )!
        const result = await tool.call({
          kind,
          to: to === 'receiver' ? recipient : to,
          title: 'Check the queue',
          text: 'Check the queue',
          every_hours: 2,
        })
        expect(result.structured).toMatchObject({ outcome: 'ok', dueAt: start + 2 * HOUR })
      },
      'scheduler',
      'receiver',
    )
    const target = to === 'this-conversation' ? sender! : recipient!
    const firstDue = start + 2 * HOUR
    world.restartsAt(start + 7 * HOUR)
    await waitFor(() => read()[0]?.lastDelivery?.dueAt === firstDue, 'one missed hourly run')
    expect(read()).toHaveLength(1)
    const row = read()[0]!
    expect(row).toMatchObject({ everyHours: 2, dailyAt: null, nextDueAt: start + 8 * HOUR })
    expect(repeatWords(row)).toBe('every 2 hours')
    check()
    expect(read()[0]?.lastDelivery?.dueAt).toBe(firstDue)
    const secondDue = start + 8 * HOUR
    world.clock = secondDue
    check()
    await waitFor(() => read()[0]?.lastDelivery?.dueAt === secondDue, 'the next hourly run')
    expect(read()).toHaveLength(1)
    expect(read()[0]?.nextDueAt).toBe(start + 10 * HOUR)
    if (to === 'a-person' && kind === 'reminder') {
      expect(read()[0]?.reminderOccurrences.map((one) => one.dueAt)).toEqual([firstDue, secondDue])
      expect(world.host.dismissScheduledReminder({ id: row.id, dueAt: firstDue })).toBe(true)
    } else if (to === 'a-person') {
      expect(world.ledger(sender!).filter((one) => one.type === 'question_asked')).toHaveLength(2)
    } else {
      expect(
        world
          .ledger(target)
          .filter((one) =>
            kind === 'work'
              ? one.type === 'work_given'
              : one.type === 'message_queued' && one.appNotice === 'a-scheduled-reminder',
          ),
      ).toHaveLength(2)
    }
    expect(world.host.cancelScheduledWork(row.id)).toBe(true)
    world.clock += 4 * HOUR
    check()
    expect(read()[0]?.lastDelivery?.dueAt).toBe(start + 8 * HOUR)
  })

  it.each([
    [0.5, 'every 30 minutes'],
    [1, 'every hour'],
    [25, 'every 25 hours'],
  ])('accepts %s hours without a policy interval limit', async (hours, words) => {
    const { result, at } = await remindPersonEvery(hours)
    expect(result.structured).toMatchObject({ outcome: 'ok', dueAt: at + hours * HOUR })
    const row = read()[0]!
    expect(repeatWords(row)).toBe(words)
  })
  it('keeps fractional-hour deadlines usable by toast and Dismiss over successive runs', async () => {
    const { result, at } = await remindPersonEvery(0.333333)
    const interval = Math.ceil(0.333333 * HOUR)
    expect(result.structured).toMatchObject({ outcome: 'ok', dueAt: at + interval })
    const id = read()[0]!.id
    for (const dueAt of [at + interval, at + 2 * interval]) {
      world.clock = dueAt
      check()
      expect(read()[0]?.nextDueAt).toBe(dueAt + interval)
      expect(world.host.claimScheduledReminderToast({ id, dueAt })).toBe(true)
      expect(
        await executeRuntimeCommand(world.host, world.window, {
          kind: 'dismissScheduledReminder',
          id,
          dueAt,
        }),
      ).toBe(true)
    }
  })

  it('does not save an hourly deadline outside the platform calendar', async () => {
    const { result } = await remindPersonEvery(3e9)
    expect(result.structured).toMatchObject({ outcome: 'refused' })
    expect(read()).toHaveLength(0)
  })
})

describe('a repeat reads in minutes, hours or days', () => {
  it.each([
    [5 / 60, 'every 5 minutes'],
    [0.0833, 'every 5 minutes'],
    [1 / 60, 'every minute'],
    [0.333333, 'every 20 minutes'],
    [1.5, 'every 90 minutes'],
    [2, 'every 2 hours'],
    [24, 'every day'],
    [48, 'every 2 days'],
    [36, 'every 36 hours'],
    [10 / 3600, 'every 10 seconds'],
  ])('%s hours reads "%s"', (everyHours, words) => {
    expect(scheduledRepeatWords({ everyHours, dailyAt: null })).toBe(words)
  })

  it('keeps a daily time as it is', () => {
    expect(scheduledRepeatWords({ everyHours: null, dailyAt: '06:30' })).toBe('every day 06:30')
  })
})
