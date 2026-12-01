import { describe, expect, it } from 'vitest'
import { THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { clockTime } from '../src/shared/clock'
import { aJobCancelled } from './lib/scheduling-calls-fixture'
import { aWakeUpWorld, GAP } from './lib/wake-up-world'
import { DUE, LEAD, ONE_SHOT_A } from './scheduled-jobs-clock-fixture'
import { LATER, settle, waitFor, type Job } from './scheduled-jobs-provider-fixture'

describe('scheduled wakes keep to the conversation’s current state', () => {
  const world = aWakeUpWorld()
  const {
    aFirstLife,
    handlesOf,
    heldNotices,
    makes,
    restartsAt,
    theHeldNotice,
    timerCall,
    wakeUpsOf,
  } = world

  async function stoppedWithJobs(...jobs: Job[]) {
    const [id] = await aFirstLife(async ([first]) => makes(first!, ...jobs), 'agent-a')
    if (id === undefined) throw new Error('the conversation was not opened')
    return id
  }

  it('starts once and names both one-shots due in the same minute', async () => {
    const second = { ...ONE_SHOT_A, id: 'job-b', prompt: 'check the rollout' }
    const id = await stoppedWithJobs(ONE_SHOT_A, second)
    restartsAt(DUE + 60_000)
    await waitFor(() => handlesOf(id).length === 2, 'the wake to start the conversation')
    await settle()

    expect(handlesOf(id)).toHaveLength(2)
    const notices = heldNotices(id)
    expect(notices).toHaveLength(1)
    expect(notices[0]?.text).toContain(`for ${clockTime(DUE)} (“${ONE_SHOT_A.prompt}”)`)
    expect(notices[0]?.text).toContain(`for ${clockTime(DUE)} (“${second.prompt}”)`)
    expect(wakeUpsOf(world.host).has(id)).toBe(false)
  })

  it('replans an armed wake when the clock jumps past the job’s minute', async () => {
    const id = await stoppedWithJobs(ONE_SHOT_A)
    restartsAt(DUE - 5 * 60_000)
    const armed = timerCall(wakeUpsOf(world.host).get(id)?.timer ?? null)
    expect(heldNotices(id)).toHaveLength(0)

    world.clock = DUE + 60_000
    armed.fn()
    await waitFor(() => handlesOf(id).length === 2, 'the conversation to start after the jump')
    await settle()

    expect(handlesOf(id)).toHaveLength(2)
    expect(heldNotices(id).map((notice) => notice.text)).toEqual([theHeldNotice(DUE)])
    expect(wakeUpsOf(world.host).has(id)).toBe(false)
  })

  it.each(['archive', 'delete'] as const)(
    'a job coming due after %s does not start the stopped conversation',
    async (action) => {
      const id = await stoppedWithJobs(ONE_SHOT_A)
      restartsAt(DUE - 5 * 60_000)
      const armed = wakeUpsOf(world.host).get(id)?.timer
      expect(armed).toBeTruthy()
      const before = world.handles.length

      const outcome =
        action === 'archive'
          ? await world.host.archiveConversation(id)
          : await world.host.deleteConversation(id, ['records'], world.window)
      expect(outcome).toMatchObject({ done: true })
      world.clock = DUE + 60_000
      expect(world.clearTimeoutSpy).toHaveBeenCalledWith(armed)
      expect(wakeUpsOf(world.host).has(id)).toBe(false)
      await world.host.closeAll()

      restartsAt(DUE + 60_000)
      await settle()
      expect(world.handles).toHaveLength(before)
      expect(heldNotices(id)).toHaveLength(0)
      expect(wakeUpsOf(world.host).has(id)).toBe(false)
    },
  )

  it.each(['compaction', 'another turn'] as const)(
    'a job’s minute does not start a second life during %s',
    async (activity) => {
      const id = await stoppedWithJobs(ONE_SHOT_A)
      restartsAt(DUE - 5 * 60_000)
      const timer = wakeUpsOf(world.host).get(id)?.timer
      expect(timer).toBeTruthy()
      const sent = await world.host.startAndSend(id, 'Check a different piece.', world.window)
      expect('notSent' in sent).toBe(false)
      const handle = world.doubleOf(id)
      await settle()
      if (activity === 'compaction') {
        handle.simulateActivity('compacting')
        await waitFor(
          () =>
            world
              .ledger(id)
              .some((event) => event.type === 'activity' && event.phase === 'compacting'),
          'the compaction to be recorded',
        )
      } else {
        handle.holdNextTurn()
        await world.host.send(id, 'Keep checking this different piece.', world.window)
      }

      world.clock = DUE + 60_000
      await settle()
      expect(world.clearTimeoutSpy).toHaveBeenCalledWith(timer)
      expect(handlesOf(id)).toHaveLength(2)
      expect(heldNotices(id)).toHaveLength(0)
    },
  )

  it.each(['replace', 'remove'] as const)(
    'replans after a person opens an armed conversation and its provider reports %s',
    async (change) => {
      const id = await stoppedWithJobs(ONE_SHOT_A)
      restartsAt(DUE - 5 * 60_000)
      const armed = wakeUpsOf(world.host).get(id)?.timer
      expect(armed).toBeTruthy()
      const sent = await world.host.startAndSend(id, 'Change the scheduled job.', world.window)
      expect('notSent' in sent).toBe(false)
      const rows = world.levelRows(id)
      world
        .doubleOf(id)
        .simulateScheduledWork(
          aJobCancelled(ONE_SHOT_A.id, ONE_SHOT_A.id, 'toolu_cancel', world.clock),
        )
      await waitFor(() => world.levelRows(id) > rows, 'the cancellation receipt to be kept')
      if (change === 'replace') await makes(id, LATER)
      else await world.lists(id)
      await world.host.close(id, THE_APP_ITSELF)
      await settle()

      expect(world.clearTimeoutSpy).toHaveBeenCalledWith(armed)
      expect(wakeUpsOf(world.host).get(id)?.startAt).toBe(
        change === 'replace' ? DUE + 60_000 - LEAD : undefined,
      )
      expect(heldNotices(id)).toHaveLength(0)
    },
  )

  it('does not wake for a job during quit and recovers it on the next launch', async () => {
    const id = await stoppedWithJobs(ONE_SHOT_A)
    restartsAt(DUE - 5 * 60_000)
    const timer = wakeUpsOf(world.host).get(id)?.timer
    expect(timer).toBeTruthy()

    const quit = world.host.closeAll()
    world.clock = DUE + 60_000
    await quit
    expect(world.clearTimeoutSpy).toHaveBeenCalledWith(timer)
    expect(handlesOf(id)).toHaveLength(1)
    expect(heldNotices(id)).toHaveLength(0)

    restartsAt(DUE + 60_000)
    await waitFor(() => handlesOf(id).length === 2, 'the next launch to wake the conversation')
    await settle()
    expect(heldNotices(id).map((notice) => notice.text)).toEqual([theHeldNotice(DUE)])
  })

  it('spaces twenty simultaneous overdue wakes across conversations', async () => {
    const profiles = Array.from({ length: 20 }, (_, index) => `agent-${index}`)
    const ids = await aFirstLife(
      async (opened) => {
        for (const id of opened) await makes(id, ONE_SHOT_A)
      },
      ...profiles,
    )
    restartsAt(DUE + 60_000)
    await waitFor(() => world.control.resumedAt.length === profiles.length, 'all twenty starts')
    await settle()

    const starts = world.control.resumedAt
    expect(starts).toHaveLength(20)
    for (let index = 1; index < starts.length; index++) {
      expect(starts[index]! - starts[index - 1]!).toBeGreaterThanOrEqual(4 * GAP - 20)
    }
    for (const id of ids) {
      expect(handlesOf(id)).toHaveLength(2)
      expect(heldNotices(id)).toHaveLength(1)
    }
  }, 30_000)
})
