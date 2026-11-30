import { local } from './lib/scheduled-wall-time'
import { describe, expect, it, vi } from 'vitest'
import { THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { scheduleAttemptsIn } from '../src/main/schedule-attempts-file'
import { LATE, ONE_SHOT_A } from './scheduled-jobs-clock-fixture'
import { NIGHTLY, settle, waitFor, type Job } from './scheduled-jobs-provider-fixture'
import { aWakeUpWorld, GAP, aRestartFindsNoWakeUpUntilAMessageRelistsIt } from './lib/wake-up-world'

/**
 * D-029: no start is made on a reset, a part-read history, an unknown time or an attempt that
 * cannot be kept; jobs with no receipt get one start. The world is test/lib/wake-up-world.ts.
 */

const world = aWakeUpWorld()
const {
  wakeUpsOf,
  timerCall,
  stateOf,
  ledger,
  heldNotices,
  handlesOf,
  doubleOf,
  opens,
  makes,
  lists,
  aFirstLife,
  restartsAt,
  TIME_NOT_KNOWN,
  NOT_READ_IN_FULL,
  aLongStretchOfWork,
  newestLevel,
} = world

describe('D-029 · the host starts a stopped conversation in time for the jobs it scheduled', () => {
  it('⛔ a reset seen while its evidence is not held, and the first read of it fails: no start is made on what came before', async () => {
    world.clock = local(9, 28, 12, 0)
    const f = await opens('agent-f')
    await makes(f, NIGHTLY)
    // Its evidence is no longer held, and the next read of it fails.
    ;(world.host as unknown as { scheduleEvidence: Map<string, unknown> }).scheduleEvidence.delete(
      f,
    )
    vi.spyOn(world.store, 'scheduleEvidenceRows').mockImplementationOnce(() => {
      throw new Error('the database is busy')
    })
    doubleOf(f).simulateConversationReset()
    await settle()
    // ⚑ The reset was taken: its mark is in the ledger.
    expect(
      ledger(f).some(
        (event) => event.type === 'scheduled_work' && (event as { reset?: boolean }).reset === true,
      ),
    ).toBe(true)
    await world.host.close(f, THE_APP_ITSELF)
    await settle()
    expect(wakeUpsOf(world.host).has(f)).toBe(false)
    // Evicted and read again: still nothing.
    ;(world.host as unknown as { scheduleEvidence: Map<string, unknown> }).scheduleEvidence.delete(
      f,
    )
    world.host.placeTheWakeUpsAgain()
    await settle()
    expect(wakeUpsOf(world.host).has(f)).toBe(false)
    // A later listing by its provider gives the job back its time.
    await aRestartFindsNoWakeUpUntilAMessageRelistsIt(world, f)
    expect(newestLevel(f)).toMatchObject({
      jobs: [
        {
          id: 'nightly',
          nominalAt: local(9, 29, 3, 0),
          run: {
            kind: 'job',
            input: expect.stringContaining('nightly'),
          },
        },
      ],
    })
  })

  it('⛔ its provider’s conversation reset and the mark could not be written: no start is made on what came before, and a restart reads the same', async () => {
    world.clock = local(9, 28, 12, 0)
    const f = await opens('agent-f')
    await makes(f, NIGHTLY)
    const append = world.store.append.bind(world.store)
    const failing = vi.spyOn(world.store, 'append').mockImplementation((id, ordinal, event, at) => {
      if (event.type === 'scheduled_work' && (event as { reset?: boolean }).reset === true) {
        throw new Error('the disk is full')
      }
      return append(id, ordinal, event, at)
    })
    doubleOf(f).simulateConversationReset()
    await settle()
    expect(scheduleAttemptsIn(world.db).read().conversations[f]?.resetUnmarkedAt).toBeDefined()
    await world.host.close(f, THE_APP_ITSELF)
    await settle()
    expect(wakeUpsOf(world.host).has(f)).toBe(false)

    failing.mockRestore()
    await world.host.closeAll()
    restartsAt(local(9, 28, 13, 0))
    await settle()
    expect(wakeUpsOf(world.host).has(f)).toBe(false)
    expect(handlesOf(f)).toHaveLength(1)
  })

  it('⛔ a history read only in part, with no level of its provider’s in it: nothing is started or cut, and each job it last held says why', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, NIGHTLY), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    aLongStretchOfWork(a, local(9, 28, 11, 55))
    const before = handlesOf(a).length

    restartsAt(local(9, 28, 12, 0))
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(handlesOf(a)).toHaveLength(before)
    const said = newestLevel(a) as {
      jobs?: { id: string; notStarted?: string; nominalAt?: number }[]
    }
    expect(said).toMatchObject({
      source: 'app/receipts',
      jobs: [{ id: 'nightly', notStarted: 'history-not-read-in-full' }],
    })
    expect(said.jobs?.[0]?.nominalAt).toBeUndefined()
    expect(heldNotices(a).at(-1)?.text).toBe(
      `Your scheduled job (“run the nightly check”) ${NOT_READ_IN_FULL}`,
    )

    // A person writes to it and its provider lists the job: a level is read again, and the job is
    // planned from it — known only from where it is listed, as its making is past the rows read.
    const sent = await world.host.startAndSend(a, 'hello', world.window)
    expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started by the message')
    await settle()
    await lists(a, NIGHTLY)
    expect(newestLevel(a)).not.toMatchObject({
      jobs: [{ notStarted: 'history-not-read-in-full' }],
    })
  })

  it('⛔ a one-shot already started for, whose making is no longer among the rows read: it looks new, and is not started for again', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length
    restartsAt(LATE)
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started once')
    await settle()
    // A long stretch of work, then its provider lists the job: the level is read, the making not.
    aLongStretchOfWork(a, world.clock)
    await lists(a, ONE_SHOT_A)
    await world.host.closeAll()

    restartsAt(world.clock + 5_000)
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(handlesOf(a)).toHaveLength(before + 1)
    expect(newestLevel(a)).toMatchObject({
      jobs: [{ id: ONE_SHOT_A.id, notStarted: 'history-not-read-in-full' }],
    })
  })

  it('⛔ while what it does cannot be kept, it makes no start of its own — a restart would make it again — and it tries later', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length

    world.control.attemptsCannotBeKept = true
    restartsAt(LATE)
    await waitFor(() => wakeUpsOf(world.host).get(a)?.failed === 1, 'the start to be put off')
    expect(handlesOf(a)).toHaveLength(before)
    expect(world.warnSpy.mock.calls.some(([line]) => String(line).includes('cannot be kept'))).toBe(
      true,
    )

    // It can be kept again: the next try makes the start.
    world.control.attemptsCannotBeKept = false
    world.clock += 60_000
    timerCall(wakeUpsOf(world.host).get(a)?.timer ?? null).fn()
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started once it can be kept')
  })

  it('🔴 a job this app has no receipt for has no known time: one start, at once, and its state names no time', async () => {
    const [a] = await aFirstLife(async ([first]) => lists(first!, NIGHTLY), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length

    restartsAt(local(9, 28, 12, 0))
    // ⛔ No time is shown that is not known.
    expect(stateOf(world.host, a)).toEqual({ is: 'scheduled', dueAt: null })
    expect(wakeUpsOf(world.host).get(a)?.startAt).toBeLessThanOrEqual(world.clock)
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started once')
    await settle()
    // ⚑ With that one start it is told that this app will make no other for the job.
    expect(heldNotices(a).map((one) => one.text)).toEqual([
      `Your scheduled job (“run the nightly check”) ${TIME_NOT_KNOWN}`,
    ])
    await world.host.closeAll()

    // The next launch finds the same job, unchanged, and a start already made for it: none again.
    restartsAt(local(9, 28, 12, 30))
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(handlesOf(a)).toHaveLength(before + 1)
    // ⚑ …told once, and its ledger says on the job's own row that it is not started for.
    expect(heldNotices(a)).toHaveLength(1)
    expect(newestLevel(a)).toMatchObject({
      source: 'app/receipts',
      jobs: [{ id: 'nightly', notStarted: 'time-not-known' }],
    })
  })

  it('⛔ a job of unknown time is started for once, however often its provider lists it again unchanged', async () => {
    const [a] = await aFirstLife(async ([first]) => lists(first!, NIGHTLY), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length

    restartsAt(local(9, 28, 12, 0))
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started, once')
    await settle()
    // Its provider lists the same job in the new life: still no call seen, still no known time.
    await lists(a, NIGHTLY)
    expect(newestLevel(a)).toMatchObject({
      source: 'app/receipts',
      jobs: [{ id: 'nightly', notStarted: 'time-not-known' }],
    })
    await world.host.close(a, THE_APP_ITSELF)
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)

    // …and a restart finds the same: nothing about the job changed, so nothing is started.
    await world.host.closeAll()
    restartsAt(local(9, 28, 13, 0))
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(handlesOf(a)).toHaveLength(before + 1)
  })

  it('🔴 conversations due together are started one at a time, a pause apart', async () => {
    const jobs = ['a', 'b', 'c'].map((name): Job => ({
      ...ONE_SHOT_A,
      id: `job-${name}`,
      prompt: `check ${name}`,
    }))
    const made = await aFirstLife(
      async (ids) => {
        for (const [index, id] of ids.entries()) await makes(id, jobs[index]!)
      },
      'agent-a',
      'agent-b',
      'agent-c',
    )
    world.control.resumedAt = []
    restartsAt(LATE)
    await waitFor(() => world.control.resumedAt.length === made.length, 'all three to be started')
    const [first, second, third] = world.control.resumedAt as [number, number, number]
    // ⚑ Each was due at once, so each waits out four pauses after the one before it ended — the
    // wider spacing, which one pause alone would not pass.
    expect(second - first).toBeGreaterThanOrEqual(4 * GAP - 20)
    expect(third - second).toBeGreaterThanOrEqual(4 * GAP - 20)
  })
})
