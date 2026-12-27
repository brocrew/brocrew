import { describe, expect, it } from 'vitest'
import { EMPTY_TURN_BLOCK, turnBlockChanges } from '../src/main/runtime/turn-block-changes'
import {
  WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS,
  whatThisAppAddsToATurn,
} from '../src/main/runtime/what-this-app-adds-to-a-turn'
import type { DueReminder } from '../src/shared/scheduled-work-contract'
import { schedulingOver } from './lib/an-agents-scheduling-calls'
import { aWakeUpWorld } from './lib/wake-up-world'
import { waitFor } from './scheduled-jobs-provider-fixture'

const HOUR = 3_600_000

describe('an agent sees its reminders for the person that came due, and takes one back', () => {
  const world = aWakeUpWorld()
  const { read, check, call } = schedulingOver(world)
  const handle = (id: string, dueAt: number) => `${id}@${new Date(dueAt).toISOString()}`
  type Listed = {
    outcome: string
    schedules: { id: string }[]
    due?: { id: string; title: string; dueAt: number }[]
  }
  const listed = async (conversation: string) =>
    (await call(conversation, 'list_schedules', {})).structured as Listed

  /** A reminder for the person, every hour; it comes due `times` times, which nobody dismisses. */
  async function remindsEveryHourAndComesDue(me: string, times: number) {
    const made = await call(me, 'schedule_work', {
      kind: 'reminder',
      to: 'a-person',
      title: 'Take the bread out',
      text: 'Take the bread out',
      every_hours: 1,
    })
    for (let one = 1; one <= times; one++) {
      world.clock = read()[0]!.nextDueAt!
      check()
      await waitFor(() => read()[0]?.reminderOccurrences.length === one, `${one} due reminders`)
    }
    return {
      id: (made.structured as { id: string }).id,
      dueTimes: read()[0]!.reminderOccurrences.map((one) => one.dueAt),
    }
  }

  /** A one-off reminder for the person, which has come due and has nothing coming. */
  async function remindsOnceAndComesDue(me: string) {
    const made = await call(me, 'schedule_work', {
      kind: 'reminder',
      to: 'a-person',
      title: 'Press this before 22:34',
      text: 'Press this before 22:34',
      at: new Date(world.clock + HOUR).toISOString(),
    })
    world.clock += 2 * HOUR
    check()
    await waitFor(() => read()[0]?.reminderOccurrences.length === 1, 'the reminder to come due')
    return {
      id: (made.structured as { id: string }).id,
      dueAt: read()[0]!.reminderOccurrences[0]!.dueAt,
    }
  }

  it('lists a one-off reminder that came due, with an id of its own, marked as not dismissed', async () => {
    const me = await world.opens('scheduler')
    const { id, dueAt } = await remindsOnceAndComesDue(me)

    const said = await call(me, 'list_schedules', {})
    expect(said.structured).toMatchObject({
      outcome: 'ok',
      schedules: [],
      due: [{ id: handle(id, dueAt), title: 'Press this before 22:34', dueAt }],
    })
    expect(said.text).toContain(handle(id, dueAt))
    expect(said.text).toContain('not dismissed')
  })

  it('takes a due reminder back as the person dismissing it would, and nobody is told', async () => {
    const me = await world.opens('scheduler')
    const { id, dueAt } = await remindsOnceAndComesDue(me)
    const before = JSON.stringify(world.ledger(me))

    const taken = await call(me, 'cancel_schedule', { id: handle(id, dueAt) })

    expect(taken.structured).toMatchObject({ outcome: 'ok', id: handle(id, dueAt) })
    expect(read()[0]!.reminderOccurrences).toEqual([])
    expect((await listed(me)).due).toBeUndefined()
    expect(world.host.dismissScheduledReminder({ id, dueAt })).toBe(false)
    expect(JSON.stringify(world.ledger(me))).toBe(before)
  })

  it('daily or hourly: takes one due time back and leaves the other due times and the coming ones', async () => {
    const me = await world.opens('scheduler')
    const { id, dueTimes } = await remindsEveryHourAndComesDue(me, 2)

    const before = await listed(me)
    expect(before.schedules).toHaveLength(1)
    expect(before.due?.map((one) => one.id)).toEqual(
      [...dueTimes].reverse().map((dueAt) => handle(id, dueAt)),
    )

    await call(me, 'cancel_schedule', { id: handle(id, dueTimes[0]!) })

    expect(read()[0]!.reminderOccurrences.map((one) => one.dueAt)).toEqual([dueTimes[1]])
    expect(read()[0]!.nextDueAt).not.toBeNull()
  })

  it('daily or hourly: stopping the coming ones leaves the due ones, and the answer says how many', async () => {
    const me = await world.opens('scheduler')
    const { id, dueTimes } = await remindsEveryHourAndComesDue(me, 2)

    const stopped = await call(me, 'cancel_schedule', { id })

    expect(stopped.structured).toMatchObject({ outcome: 'ok', id })
    expect(stopped.text).toContain('2 earlier due reminders are still with the person')
    expect(read()[0]!.nextDueAt).toBeNull()
    const after = await listed(me)
    expect(after.schedules).toEqual([])
    expect(after.due).toHaveLength(2)
    expect(
      (await call(me, 'cancel_schedule', { id: handle(id, dueTimes[1]!) })).structured,
    ).toMatchObject({ outcome: 'ok' })
    expect(read()[0]!.reminderOccurrences.map((one) => one.dueAt)).toEqual([dueTimes[0]])
  })

  it('says plainly that the person dismissed it a moment earlier, and changes nothing', async () => {
    const me = await world.opens('scheduler')
    const { id, dueAt } = await remindsOnceAndComesDue(me)
    expect(world.host.dismissScheduledReminder({ id, dueAt })).toBe(true)

    const taken = await call(me, 'cancel_schedule', { id: handle(id, dueAt) })

    expect(taken.structured).toMatchObject({ outcome: 'ok' })
    expect(taken.text).toBe('The person has already dismissed it.')
    expect((await listed(me)).due).toBeUndefined()
  })

  it('shows and takes back only the due reminders its own conversation made', async () => {
    const me = await world.opens('scheduler')
    const other = await world.opens('other')
    const { id, dueAt } = await remindsOnceAndComesDue(me)

    expect((await listed(other)).due).toBeUndefined()
    const refused = await call(other, 'cancel_schedule', { id: handle(id, dueAt) })
    expect(refused.structured).toMatchObject({
      outcome: 'refused',
      rail: 'malformed-request',
      detail: { problems: [expect.stringContaining('list_schedules')] },
    })
    expect(read()[0]!.reminderOccurrences.map((one) => one.dueAt)).toEqual([dueAt])
  })

  it('refuses an id that is not in exactly the form the list gave, and changes nothing', async () => {
    const me = await world.opens('scheduler')
    const { id, dueAt } = await remindsOnceAndComesDue(me)
    const whole = handle(id, dueAt)

    for (const shortened of [
      whole.slice(0, whole.indexOf('T') + 6),
      whole.slice(0, whole.indexOf('T')),
      `${id}@`,
      `${id}@${String(dueAt)}`,
    ]) {
      expect((await call(me, 'cancel_schedule', { id: shortened })).structured).toMatchObject({
        outcome: 'refused',
        rail: 'malformed-request',
        detail: { problems: [expect.stringContaining('list_schedules')] },
      })
    }
    expect(read()[0]!.reminderOccurrences.map((one) => one.dueAt)).toEqual([dueAt])
  })

  it('does not list a reminder it made for a conversation', async () => {
    const me = await world.opens('scheduler')
    await call(me, 'schedule_work', {
      kind: 'reminder',
      to: 'this-conversation',
      title: 'Look again',
      text: 'Look again',
      every_hours: 1,
    })
    world.clock = read()[0]!.nextDueAt!
    check()
    await waitFor(() => read()[0]?.lastDelivery != null, 'the reminder to be delivered')
    expect((await listed(me)).due).toBeUndefined()
  })
})

describe('the lines of a turn say which reminders for the person are due and not dismissed', () => {
  const NOW = new Date(2026, 11, 27, 9, 30).getTime()
  const due = (count: number): DueReminder[] =>
    Array.from({ length: count }, (_, one) => ({
      id: `r${String(one)}@${new Date(NOW - one * 60_000).toISOString()}`,
      title: `Take the bread out ${String(one)}`,
      text: 'Take the bread out',
      dueAt: NOW - one * 60_000,
    }))
  const block = (dueReminders?: readonly DueReminder[]) =>
    whatThisAppAddsToATurn({
      now: NOW,
      aPersonStartedIt: true,
      thePersonLastWroteAt: NOW,
      questions: null,
      waiting: null,
      extra: dueReminders === undefined ? {} : { dueReminders },
    })

  it('says nothing more to an agent that has none', () => {
    expect(block([])).toBe(block())
    expect(block()).not.toContain('not dismissed')
  })

  it('gives each one its time and its title, for the person', () => {
    const said = block(due(1))
    expect(said).toContain('Upcoming reminders and scheduled work:')
    expect(said).toMatch(/- .* · due, not dismissed · for the person · Take the bread out 0/)
  })

  it('gives the newest five, and says how many more are due and where to read them', () => {
    const lines = block(due(7)).split('\n')
    expect(lines.filter((line) => line.includes('not dismissed'))).toHaveLength(5)
    expect(lines).toContain('and 2 more: list_schedules')
    expect(block(due(5))).not.toContain('more: list_schedules')
  })

  it('says them when the set changes and again after a while, not in every turn', () => {
    const turn = {
      person: false,
      helpers: [],
      personWait: '[]',
      nobodyWaiting: true,
      replyQuestionTurn: null,
      current: { kind: 'none' as const },
      conversation: 'conversation W1 · Fictional job',
    }
    const said = turnBlockChanges({ ...turn, now: NOW, dueReminders: due(2) }, EMPTY_TURN_BLOCK)
    expect(said.extra.dueReminders).toHaveLength(2)

    const quiet = turnBlockChanges({ ...turn, now: NOW + 60_000, dueReminders: due(2) }, said.next)
    expect(quiet.extra.dueReminders).toBeUndefined()

    const another = turnBlockChanges(
      { ...turn, now: NOW + 120_000, dueReminders: due(3) },
      quiet.next,
    )
    expect(another.extra.dueReminders).toHaveLength(3)

    const unsaid = NOW + 120_000 + WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS + 1
    const again = turnBlockChanges({ ...turn, now: unsaid, dueReminders: due(3) }, another.next)
    expect(again.extra.dueReminders).toHaveLength(3)

    const none = turnBlockChanges({ ...turn, now: unsaid, dueReminders: [] }, again.next)
    expect(none.extra.dueReminders).toBeUndefined()
    expect(none.next.dueReminders).toBeNull()
  })
})
