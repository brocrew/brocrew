import { describe, expect, it } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { aWakeUpWorld } from './lib/wake-up-world'
import { waitFor } from './scheduled-jobs-provider-fixture'

const HOUR = 3_600_000

describe('an agent lists and cancels its own schedules', () => {
  const world = aWakeUpWorld()
  const read = () => world.host.readScheduledWork()
  const check = () =>
    (
      world.host as unknown as { workReconciler: { checkScheduledWork(): void } }
    ).workReconciler.checkScheduledWork()
  const call = (conversation: string, name: string, args: Record<string, unknown>) =>
    agentToolsFor(world.host, conversation)
      .tools.find((one) => one.name === name)!
      .call(args)

  async function scheduleDaily(conversation: string, title = 'Stand-up') {
    const made = await call(conversation, 'schedule_work', {
      kind: 'reminder',
      to: 'a-person',
      title,
      text: `${title} text`,
      daily_at: '09:00',
    })
    return (made.structured as { id: string }).id
  }

  it('replaces daily rows with one every-N-hours row: list them, cancel them, schedule again', async () => {
    const me = await world.opens('scheduler')
    const ids = [await scheduleDaily(me, 'Check 1'), await scheduleDaily(me, 'Check 2')]

    const listed = (await call(me, 'list_schedules', {})).structured as {
      outcome: string
      schedules: { id: string; title: string }[]
    }
    expect(listed.outcome).toBe('ok')
    expect(listed.schedules).toHaveLength(2)
    for (const [at, title] of ['Check 1', 'Check 2'].entries()) {
      expect(listed.schedules).toContainEqual(
        expect.objectContaining({
          id: ids[at],
          title,
          to: 'a-person',
          daily_at: '09:00',
          every_hours: null,
        }),
      )
    }

    for (const id of ids) {
      expect((await call(me, 'cancel_schedule', { id })).structured).toMatchObject({
        outcome: 'ok',
        id,
      })
    }
    expect(read()).toEqual([])
    expect((await call(me, 'list_schedules', {})).structured).toMatchObject({ schedules: [] })

    const start = world.clock
    const again = await call(me, 'schedule_work', {
      kind: 'reminder',
      to: 'a-person',
      title: 'Check',
      text: 'Check',
      every_hours: 2,
    })
    expect(again.structured).toMatchObject({ outcome: 'ok', dueAt: start + 2 * HOUR })
    expect((await call(me, 'list_schedules', {})).structured).toMatchObject({
      schedules: [{ title: 'Check', daily_at: null, every_hours: 2 }],
    })
    expect(read()).toHaveLength(1)
  })

  it('does not run a schedule after it is cancelled', async () => {
    const me = await world.opens('scheduler')
    const kept = await call(me, 'schedule_work', {
      kind: 'reminder',
      to: 'a-person',
      title: 'Kept',
      text: 'Kept',
      every_hours: 2,
    })
    const dropped = await call(me, 'schedule_work', {
      kind: 'reminder',
      to: 'a-person',
      title: 'Dropped',
      text: 'Dropped',
      every_hours: 2,
    })
    const start = world.clock
    await call(me, 'cancel_schedule', { id: (dropped.structured as { id: string }).id })

    world.clock = start + 3 * HOUR
    check()
    await waitFor(() => read()[0]?.lastDelivery != null, 'the kept schedule to run')
    expect(read().map((row) => [row.title, row.lastDelivery !== null])).toEqual([['Kept', true]])
    expect(read()[0]?.id).toBe((kept.structured as { id: string }).id)
  })

  it('shows and cancels only the schedules its own conversation made', async () => {
    const me = await world.opens('scheduler')
    const other = await world.opens('other')
    const id = await scheduleDaily(me)
    const before = read()

    expect((await call(other, 'list_schedules', {})).structured).toMatchObject({
      outcome: 'ok',
      schedules: [],
    })
    const refused = await call(other, 'cancel_schedule', { id })
    expect(refused.structured).toMatchObject({
      outcome: 'refused',
      rail: 'malformed-request',
      detail: { problems: [expect.stringContaining('list_schedules')] },
    })
    expect(read()).toEqual(before)
  })

  it('lists a repeat in the words the person reads', async () => {
    const me = await world.opens('scheduler')
    await scheduleDaily(me)
    await call(me, 'schedule_work', {
      kind: 'reminder',
      to: 'a-person',
      title: 'Glance',
      text: 'Glance',
      every_hours: 5 / 60,
    })
    const said = (await call(me, 'list_schedules', {})).text.split('\n')
    expect(said.find((line) => line.includes('Stand-up'))).toMatch(/ · every day 09:00$/)
    expect(said.find((line) => line.includes('Glance'))).toMatch(/ · every 5 minutes$/)
  })

  it('names each conversation of a row by its address and title, as its header does', async () => {
    const me = await world.opens('scheduler')
    const sibling = await world.opens('scheduler')
    await call(me, 'schedule_work', {
      kind: 'work',
      to: world.host.addressOf(sibling),
      title: 'Check the queue',
      text: 'Check the queue',
      every_hours: 2,
    })
    const named = (conversation: string) => {
      const identity = world.host.readConversationIdentity(conversation)!
      return `${identity.address} · ${identity.title}`
    }
    const [row] = read()
    expect(row!.from).toMatchObject({ conversation: me, named: named(me) })
    expect(row!.to).toMatchObject({ conversation: sibling, named: named(sibling) })
    expect(named(me)).not.toBe(named(sibling))
  })

  it('refuses an unknown id and a schedule that was already cancelled', async () => {
    const me = await world.opens('scheduler')
    const id = await scheduleDaily(me)
    await call(me, 'cancel_schedule', { id })

    for (const args of [{ id }, { id: 'no-such-schedule' }, { id: '  ' }, {}]) {
      expect((await call(me, 'cancel_schedule', args)).structured).toMatchObject({
        outcome: 'refused',
        rail: 'malformed-request',
      })
    }
  })
})
