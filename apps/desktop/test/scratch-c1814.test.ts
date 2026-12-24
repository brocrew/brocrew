import { local } from './lib/scheduled-wall-time'
import { describe, expect, it, vi } from 'vitest'
import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { scheduleAttemptsIn, type KeptAttempts } from '../src/main/schedule-attempts-file'
import { LEAD, DUE, LATE, ONE_SHOT_A } from './scheduled-jobs-clock-fixture'
import {
  fakeKeys,
  LATER,
  NIGHTLY,
  settle,
  waitFor,
  type Job,
} from './scheduled-jobs-provider-fixture'
import { aWakeUpWorld, type KeptAttemptsRead, type WordsInARow } from './lib/wake-up-world'

/**
 * D-029: a launch, a restart and a quit plan the wake-ups of stopped conversations whose jobs
 * are due. The world these tests share is test/lib/wake-up-world.ts.
 */

const world = aWakeUpWorld()
const {
  wakeUpsOf,
  timerCall,
  stateOf,
  ledger,
  noticesIn,
  heldNotices,
  providerIdOf,
  handlesOf,
  doubleOf,
  makes,
  lists,
  aFirstLife,
  restartsAt,
  theHeldNotice,
  newestLevel,
} = world

describe('D-029 · the host starts a stopped conversation in time for the jobs it scheduled', () => {
  // ─────────────────────────────────────────────────────────────────────────────────────────────

  it('a restart arms one wake-up for each stopped conversation whose newest level holds a job, on a timer of a minute at most, and starts it the lead before its job', async () => {
    const [a, b] = await aFirstLife(
      async ([first, second]) => {
        await makes(first!, ONE_SHOT_A)
        // B made a daily job, and then its provider said nothing is scheduled: nothing to wake it for.
        await makes(second!, NIGHTLY)
        doubleOf(second!).simulateScheduledWork({ jobs: [] })
        await settle()
      },
      'agent-a',
      'agent-b',
    )
    if (a === undefined || b === undefined) throw new Error('two conversations were opened')
    const before = world.handles.length

    // The control: the same ledger, a host nobody listens to — it arms nothing.
    const quiet = restartsAt(local(9, 28, 12, 0), false)
    expect(wakeUpsOf(quiet).size).toBe(0)
    expect(stateOf(quiet, a)).toEqual({ is: 'idle' })
    expect(world.handles.length).toBe(before)
    await quiet.closeAll()

    // The same ledger, a host that is listened to.
    const listening = restartsAt(local(9, 28, 12, 0))
    expect([...wakeUpsOf(listening).keys()]).toEqual([a])
    const wake = wakeUpsOf(listening).get(a)
    if (wake === undefined) throw new Error('A holds no wake-up')
    expect(wake.startAt).toBe(DUE - LEAD)
    // Its minute is 2 h 45 min away, and the timer is a minute at most.
    expect(timerCall(wake.timer).delay).toBe(60_000)
    expect(stateOf(listening, a)).toEqual({ is: 'scheduled', dueAt: DUE })
    expect(stateOf(listening, b)).toEqual({ is: 'idle' })
    expect(world.handles.length).toBe(before)

    // The timer runs thirty seconds before its start: nothing starts, and the clock is read again.
    const first = wake.timer
    world.clock = local(9, 28, 14, 44, 0)
    timerCall(first).fn()
    await settle()
    expect(world.handles.length).toBe(before)
    expect(wakeUpsOf(listening).get(a)).toBe(wake)
    expect(wake.timer).not.toBe(first)
    const again = timerCall(wake.timer).delay
    expect(again).toBeGreaterThan(0)
    expect(again).toBeLessThanOrEqual(60_000)
    clearTimeout(first ?? undefined)

    // Twenty seconds past its start, the same timer starts it — with no message.
    const second = wake.timer
    world.clock = local(9, 28, 14, 44, 50)
    timerCall(second).fn()
    await waitFor(() => world.handles.length === before + 1, 'A to be started for its job')
    expect(doubleOf(a).origins).toEqual([])
    expect(handlesOf(a)).toHaveLength(2)
    clearTimeout(second ?? undefined)
    await settle()
    expect(wakeUpsOf(listening).has(a)).toBe(false)
  })

  it('a one-shot that came due while the app was down is told once and its conversation started at once; one still ahead is neither', async () => {
    const jobE: Job = { id: 'job-e', schedule: '15 16 28 9 *', recurring: false, prompt: 'ship it' }
    const [a, e] = await aFirstLife(
      async ([first, second]) => {
        await makes(first!, ONE_SHOT_A)
        await makes(second!, jobE)
      },
      'agent-a',
      'agent-e',
    )
    if (a === undefined || e === undefined) throw new Error('two conversations were opened')
    const before = handlesOf(a).length

    // A's 14:45 has passed; E's 16:15 has not.
    restartsAt(local(9, 28, 15, 0))
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started')

    // A was told once, held in its ledger, in words that claim only what is known.
    expect(heldNotices(a)).toHaveLength(1)
    expect(heldNotices(a)[0]?.text).toBe(theHeldNotice(DUE))
    // …and the held words went in as its start's first turn.
    await waitFor(
      () =>
        ledger(a).some(
          (event) =>
            event.type === 'assistant_message' &&
            event.text.includes('was due while this conversation was stopped'),
        ),
      'the held words to reach A',
    )
    await settle()
    expect(heldNotices(a)).toHaveLength(1)
    expect(wakeUpsOf(world.host).has(a)).toBe(false)

    // E, on the same restart: the same shape of job with its time still ahead is neither told nor
    // started — it is waited for.
    expect(noticesIn(e)).toEqual([])
    expect(handlesOf(e)).toHaveLength(1)
    expect(wakeUpsOf(world.host).get(e)?.startAt).toBe(local(9, 28, 16, 15) - LEAD)
    expect(stateOf(world.host, e)).toEqual({ is: 'scheduled', dueAt: local(9, 28, 16, 15) })
  })

  it('🔴 a crash leaves no row for a life’s end: a one-shot whose minute passed since its provider last spoke is still told', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    // ⚑ The app died: the quit's own rows for the life's end were never written.
    const ended = world.db
      .prepare(
        `DELETE FROM events WHERE session_id = ?
           AND ((type = 'status' AND json_extract(payload, '$.state') = 'ended')
             OR (type = 'session' AND json_extract(payload, '$.state') = 'ended'))`,
      )
      .run(a)
    expect(ended.changes).toBeGreaterThan(0)
    const before = handlesOf(a).length

    restartsAt(local(9, 28, 15, 0))
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started')
    expect(heldNotices(a)).toHaveLength(1)
    expect(heldNotices(a)[0]?.text).toBe(theHeldNotice(DUE))
  })

  it('🔴 what a start was made for is kept across restarts: told once, started once', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length

    restartsAt(local(9, 28, 15, 0))
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started')
    await waitFor(
      () => ledger(a).some((event) => event.type === 'user_turn'),
      'the held words to go in',
    )
    await settle()
    await world.host.closeAll()
    const kept = scheduleAttemptsIn(world.db).read().conversations[a]
    expect(kept?.attempts.some((one) => one.attempted)).toBe(true)
    expect(kept?.told).toHaveLength(1)

    // The app starts again ten minutes on: the same job, the same passed minute — nothing is told
    // again, and nothing is started again.
    restartsAt(local(9, 28, 15, 10))
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(handlesOf(a)).toHaveLength(before + 1)
    expect(heldNotices(a)).toHaveLength(1)
    await world.host.closeAll()

    // ⚑ The control: without what was kept, the same launch starts it again — so the kept attempts
    // are what held it back.
    scheduleAttemptsIn(world.db).write({ conversations: {} })
    restartsAt(local(9, 28, 15, 20))
    await waitFor(() => handlesOf(a).length === before + 2, 'A to be started without the file')
  })

  /** A one-shot two months ahead: its minute never comes in the cases below. */
  const FAR_AHEAD: Job = {
    id: 'job-far',
    schedule: '45 14 28 11 *',
    recurring: false,
    prompt: 'look at the nightly run',
  }
  /** A person starts it, its provider lists no job, and the app is quit with it still up. */
  const aLifeThatListsNothingAt = async (id: string, moment: number): Promise<void> => {
    restartsAt(moment)
    await settle()
    await world.host.startAndSend(id, 'hello', world.window)
    await settle()
    await lists(id)
    await world.host.closeAll()
  }
  /** The same, but the conversation stops with the app still up: its jobs are planned then. */
  const aLifeThatStopsAt = async (id: string, moment: number): Promise<void> => {
    restartsAt(moment)
    await settle()
    await world.host.startAndSend(id, 'hello', world.window)
    await settle()
    await lists(id)
    await world.host.close(id, THE_APP_ITSELF)
    await settle()
  }
  const keptAsDealtWith = (id: string) =>
    (scheduleAttemptsIn(world.db).read().conversations[id]?.told ?? []).map((one) => one.said)

  it('⚑ a job a start did not bring back over a day ago, with the conversation started twice since, gets no word and no start, now or two launches later', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, FAR_AHEAD), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    // The start that did not bring it back, at noon; then one more life that day.
    await aLifeThatListsNothingAt(a, local(9, 28, 12, 0))
    await aLifeThatListsNothingAt(a, local(9, 28, 13, 0))
    expect(keptAsDealtWith(a)).toEqual([])

    // Three days on it runs and stops: nothing is held for it, and nothing will start it.
    await aLifeThatStopsAt(a, local(10, 1, 12, 0))
    const lives = handlesOf(a).length
    expect(noticesIn(a)).toEqual([])
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    // ⚑ Kept as dealt with, with no word said: no later plan raises it.
    expect(keptAsDealtWith(a)).toEqual([false])
    await world.host.closeAll()

    for (const moment of [local(10, 1, 12, 30), local(10, 2, 9, 0)]) {
      await aLifeThatStopsAt(a, moment)
      expect(noticesIn(a)).toEqual([])
      expect(wakeUpsOf(world.host).has(a)).toBe(false)
      await world.host.closeAll()
    }
    // ⛔ Every life since was a person's own.
    expect(handlesOf(a)).toHaveLength(lives + 2)
    expect(keptAsDealtWith(a)).toEqual([false])
  })

  it('🔴 …and the same job is told where that stop is the first since it left, however long the app was closed: the app starts the conversation to say it, once', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, FAR_AHEAD), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    // The start that did not bring it back; the app is quit with it up, so nothing plans for it.
    await aLifeThatListsNothingAt(a, local(9, 28, 12, 0))

    // ⚑ A launch plans only for a conversation whose newest level holds a job: nothing yet.
    restartsAt(local(10, 1, 12, 0))
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(noticesIn(a)).toEqual([])
    await world.host.closeAll()

    restartsAt(local(10, 1, 12, 5))
    await settle()
    await world.host.startAndSend(a, 'hello', world.window)
    await settle()
    await lists(a)
    const lives = handlesOf(a).length
    await world.host.close(a, THE_APP_ITSELF)
    await waitFor(() => handlesOf(a).length === lives + 1, 'the app to start it to say so')
    expect(heldNotices(a)).toHaveLength(1)
    expect(heldNotices(a)[0]?.text).toContain('look at the nightly run')
    await waitFor(
      () => noticesIn(a).some((one) => one.type === 'user_turn'),
      'the held words to go in',
    )
    await settle()
    expect(keptAsDealtWith(a)).toEqual([true])
    await world.host.closeAll()

    // Told once: a later life is told nothing more, and nothing starts it.
    await aLifeThatStopsAt(a, local(10, 3, 9, 0))
    expect(noticesIn(a).filter((one) => one.type === 'user_turn')).toHaveLength(1)
    expect(heldNotices(a)).toHaveLength(1)
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(handlesOf(a)).toHaveLength(lives + 2)
  })

  it('⛔ a start of this app’s own is made only on a plan made as it begins: with none, it is put off, and a person’s start still goes on', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length

    restartsAt(LATE)
    // The wake-up's own look at the plan passes; the look made as the start begins finds none.
    const planning = world.host['wakeUpArming']
    const really = planning.planItsWake.bind(planning)
    let looks = 0
    vi.spyOn(planning, 'planItsWake').mockImplementation((...args) =>
      looks++ === 0 ? really(...args) : null,
    )
    await waitFor(() => wakeUpsOf(world.host).get(a)?.failed === 1, 'the start to be put off')
    expect(handlesOf(a)).toHaveLength(before)

    // ⚑ A person writes to it: that start is theirs, and goes on with no plan.
    const sent = await world.host.startAndSend(a, 'hello', world.window)
    expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started by the person')
  })

  it('⚑ seven stopped conversations at a launch: each one’s history is read once, and the launch’s list once', async () => {
    const profiles = Array.from({ length: 7 }, (_, n) => `agent-${String(n)}`)
    const made = await aFirstLife(
      async (ids) => {
        for (const [n, id] of ids.entries())
          await makes(id, { ...NIGHTLY, id: `nightly-${String(n)}` })
      },
      ...profiles,
    )
    const histories = vi.spyOn(world.store, 'scheduleEvidenceRows')
    const lists_ = vi.spyOn(world.store, 'newestScheduleLevels')
    const lastStatus = vi.spyOn(world.store, 'lastStatusAt')
    const began = performance.now()
    restartsAt(local(9, 28, 12, 0))
    const tookMs = performance.now() - began
    await settle()
    expect(lists_).toHaveBeenCalledTimes(1)
    expect(histories).toHaveBeenCalledTimes(made.length)
    expect(new Set(histories.mock.calls.map(([id]) => id)).size).toBe(made.length)
    expect(lastStatus.mock.calls.length).toBeLessThanOrEqual(made.length)
    // Every one armed for its run, none started now.
    for (const id of made)
      expect(wakeUpsOf(world.host).get(id)?.startAt).toBe(local(9, 29, 3, 0) - LEAD)
    // ⚑ An observation, not a bound: what the launch's own work took here.
    world.infoSpy.mockRestore()
    console.info(`seven-launch: the host's start took ${tookMs.toFixed(1)} ms`)
  })

  it('⚑ a job of unknown time made again by its agent is planned afresh: in time for its next run, and not at once again', async () => {
    const [a] = await aFirstLife(async ([first]) => lists(first!, NIGHTLY), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length
    restartsAt(local(9, 28, 12, 0))
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started, once')
    await settle()
    // Told it cannot be timed, its agent makes it again: a call this app sees, so its time is known.
    await makes(a, NIGHTLY)
    expect(newestLevel(a)).not.toHaveProperty('jobs.0.notStarted')
    await world.host.close(a, THE_APP_ITSELF)
    await settle()
    expect(wakeUpsOf(world.host).get(a)?.startAt).toBe(local(9, 29, 3, 0) - LEAD)
    expect(handlesOf(a)).toHaveLength(before + 1)
  })

  it('⚑ a start for a job’s time that comes due while starts due at once wait goes before them', { repeats: Number(process.env.SCRATCH_REPEATS ?? 80) }, async () => {
    const [a, b, c] = await aFirstLife(
      async ([first, second, third]) => {
        await lists(first!, NIGHTLY)
        await lists(second!, { ...NIGHTLY, id: 'nightly-b' })
        await makes(third!, ONE_SHOT_A)
      },
      'agent-a',
      'agent-b',
      'agent-c',
    )
    if (a === undefined || b === undefined || c === undefined) throw new Error('three were opened')
    const handlesBefore = world.handles.length
    const t0 = performance.now()
    const stamps: Array<[string, number]> = []
    const T = (): number => Math.round(performance.now() - t0)
    const realPush = world.handles.push.bind(world.handles)
    world.handles.push = (...items) => {
      const n = world.handles.length - handlesBefore + items.length
      stamps.push([`handle+${String(n)}`, T()])
      return realPush(...items)
    }
    world.infoSpy.mockImplementation((...args: unknown[]) => {
      stamps.push([String(args[0]).slice(0, 40), T()])
    })
    restartsAt(local(9, 28, 14, 40))
    stamps.push(['restarted', T()])
    // A and B are due at once; C, at its job's lead.
    let lastLook = -1000
    let lastN = -1
    try {
      await waitFor(() => {
        const n = world.handles.length - handlesBefore
        if (n !== lastN || T() - lastLook > 40) {
          stamps.push([`look n=${String(n)}`, T()])
          lastLook = T()
          lastN = n
        }
        return n === 1
      }, 'the first start at once')
    } catch (error) {
      const h = world.host as unknown as Record<string, unknown>
      const wakes = [...(h.wakeUps as Map<string, { startAt: number; failed: number; timer: unknown; forATimeAhead: boolean }>)].map(
        ([id, w]) => ({ id: id === a ? 'A' : id === b ? 'B' : id === c ? 'C' : id, startAt: w.startAt, failed: w.failed, timer: w.timer !== null, ahead: w.forATimeAhead }),
      )
      const due = [...(h.wakeUpsDue as Map<string, unknown>).keys()].map((id) => (id === a ? 'A' : id === b ? 'B' : id === c ? 'C' : id))
      console.log(
        'SCRATCH-FAIL ' +
          JSON.stringify({
            waitedMs: Math.round(performance.now() - t0),
            handlesNow: world.handles.length - handlesBefore,
            clock: world.clock,
            wakes,
            due,
            holdsATurn: h.aWakeUpHoldsATurn,
            inFlight: [...(h.startsInFlight as Map<string, unknown>).keys()].length,
            reserved: [...(h.startsReserved as Map<string, unknown>).keys()].length,
            slots: [...(h.slots as Map<string, unknown>).keys()].length,
            pacedAgoMs: Math.round(performance.now() - (h.lastPacedStart as number)),
            warns: world.warnSpy.mock.calls.map((x) => String(x[0]).slice(0, 200)),
            stamps,
          }),
      )
      throw error
    }
    console.log('SCRATCH-OK ' + String(Math.round(performance.now() - t0)) + ' ' + JSON.stringify(stamps))
    world.clock = DUE - LEAD
    timerCall(wakeUpsOf(world.host).get(c)?.timer ?? null).fn()
    await waitFor(() => world.handles.length === handlesBefore + 3, 'all three to be started')
    const order = world.handles.slice(handlesBefore).map((one) => one.ref.sessionId)
    // ⚑ C came due during the wider pause before the second start due at once, and went first.
    expect(order[1]).toBe(providerIdOf(c))
  })

  it('⚑ words handed to a start whose first send fails are not lost: they wait, and the next start says them', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length
    const send = vi
      .spyOn(FakeSessionHandle.prototype, 'send')
      .mockRejectedValueOnce(new Error('the provider went away'))
    restartsAt(local(9, 28, 15, 0))
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started')
    await settle()
    const told = (): boolean =>
      ledger(a).some(
        (event) => event.type === 'user_turn' && (event as WordsInARow).appNotice !== undefined,
      )
    // ⚑ Kept as told when the start was made; not yet said.
    expect(told()).toBe(false)
    expect(heldNotices(a)).toHaveLength(1)
    send.mockRestore()
    await world.host.close(a, THE_APP_ITSELF)
    await settle()
    // The next start, whoever makes it, says them.
    const sent = await world.host.startAndSend(a, 'hello', world.window)
    expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
    await waitFor(told, 'the held words to be said')
  })

  it.each(['restart', 'quit'] as const)(
    '🔴 a start is kept before the provider is asked, through failure and %s',
    async (ending) => {
      const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
      if (a === undefined) throw new Error('a conversation was opened')
      const before = handlesOf(a).length
      const attemptedIn = (): boolean =>
        scheduleAttemptsIn(world.db)
          .read()
          .conversations[a]?.attempts.some((one) => one.attempted) === true

      // A start that fails: what was kept is put back, so the start is asked for again.
      world.control.failResume = true
      if (ending === 'quit') world.control.closeDrainTimeoutMs = 10
      restartsAt(LATE)
      await waitFor(() => wakeUpsOf(world.host).get(a)?.failed === 1, 'the start to fail')
      expect(attemptedIn()).toBe(false)

      // Held while the provider comes up: the start is already kept as made…
      world.control.failResume = false
      let release = (): void => {}
      world.control.holdResume = new Promise<void>((resolve) => {
        release = resolve
      })
      world.clock += 60_000
      timerCall(wakeUpsOf(world.host).get(a)?.timer ?? null).fn()
      await waitFor(() => world.control.resumedAt.length > 0, 'the provider to be asked')
      expect(attemptedIn()).toBe(true)
      if (ending === 'quit') {
        let allowRollback = (): void => {}
        const heldRollback = new Promise<void>((resolve) => {
          allowRollback = resolve
        })
        const write = vi.fn(async (kept: KeptAttempts) => {
          await heldRollback
          scheduleAttemptsIn(world.db).write(kept)
        })
        world.control.writeAttempts = write
        let closed = false
        const closing = world.host.closeAll().then(() => {
          closed = true
        })
        try {
          await settle()
          expect(write).toHaveBeenCalledTimes(1)
          expect(attemptedIn()).toBe(true)
          expect(closed).toBe(false)
          expect(handlesOf(a)).toHaveLength(before)
          allowRollback()
          await closing
          expect(attemptedIn()).toBe(false)
          expect(handlesOf(a)).toHaveLength(before)

          // The late provider result must not submit another attempt write.
          const warnCount = world.warnSpy.mock.calls.length
          release()
          await waitFor(
            () =>
              world.warnSpy.mock.calls
                .slice(warnCount)
                .some(([line]) =>
                  String(line).includes(`could not start ${a} for its scheduled jobs`),
                ),
            'the held resume to observe cancellation',
          )
          expect(write).toHaveBeenCalledTimes(1)
          expect(attemptedIn()).toBe(false)
        } finally {
          allowRollback()
          release()
          await closing
        }
        return
      }
      // …so a host that starts meanwhile, from the file, makes no second start.
      const first = world.host
      restartsAt(world.clock + 1_000)
      await settle()
      expect(wakeUpsOf(world.host).has(a)).toBe(false)
      world.control.holdResume = undefined
      release()
      await waitFor(() => handlesOf(a).length === before + 1, 'the held start to come up')
      expect(first).not.toBe(world.host)
    },
  )

  it.each(['launch', 'quit during reserve', 'quit during renewal'] as const)(
    '🔴 the latest schedule plan owns the reservation through %s',
    async (outcome) => {
      const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A, LATER), 'agent-a')
      if (a === undefined) throw new Error('a conversation was opened')
      const before = handlesOf(a).length
      const earlierJob = JSON.stringify(['job', ONE_SHOT_A.id])
      const laterJob = JSON.stringify(['job', LATER.id])
      const consumed = (): Set<string> =>
        new Set(
          (scheduleAttemptsIn(world.db).read().conversations[a]?.attempts ?? [])
            .filter((one) => one.attempted)
            .map((one) => one.key),
        )
      // The provider is held as it comes up, so the file can be read before it is.
      let release = (): void => {}
      world.control.holdResume = new Promise<void>((resolve) => {
        release = resolve
      })
      let allowSave = (): void => {}
      let saveHeld = false
      if (outcome !== 'launch') {
        const heldSave = new Promise<void>((resolve) => {
          allowSave = resolve
        })
        const heldJob = outcome === 'quit during reserve' ? earlierJob : laterJob
        world.control.writeAttempts = async (kept) => {
          if (
            !saveHeld &&
            kept.conversations[a]?.attempts.some((one) => one.key === heldJob && one.attempted)
          ) {
            saveHeld = true
            await heldSave
          }
          scheduleAttemptsIn(world.db).write(kept)
        }
      }
      restartsAt(LATE)
      // The last look before the start is made a minute on: LATER's start has come due meanwhile.
      const looking = world.host['wakeUpArming']
      const look = looking.judgeItsWakeUpAgain.bind(looking)
      vi.spyOn(looking, 'judgeItsWakeUpAgain').mockImplementation((id) => {
        world.clock = local(9, 28, 14, 45, 31)
        return look(id)
      })
      if (outcome !== 'launch') {
        let closing: Promise<void> | undefined
        try {
          await waitFor(() => saveHeld, 'the selected reservation receipt to be held')
          expect(consumed()).toEqual(new Set(outcome === 'quit during renewal' ? [earlierJob] : []))
          let closed = false
          closing = world.host.closeAll().then(() => {
            closed = true
          })
          await settle()
          expect(closed).toBe(false)
          expect(world.control.resumedAt).toEqual([])
          allowSave()
          await closing
          expect(consumed()).toEqual(new Set())
          expect(world.control.resumedAt).toEqual([])
          expect(handlesOf(a)).toHaveLength(before)
        } finally {
          allowSave()
          release()
          await closing
        }
        return
      }
      await waitFor(() => world.control.resumedAt.length > 0, 'the provider to be asked')
      // ⚑ Both are kept as started for before the provider is up.
      expect(consumed()).toContain(earlierJob)
      expect(consumed()).toContain(laterJob)
      world.control.holdResume = undefined
      release()
      await waitFor(() => handlesOf(a).length === before + 1, 'A to be started')
      await settle()
      // …and a host rebuilt from the file, with no listing since and LATER's minute still ahead,
      // starts nothing for either.
      await world.host.close(a, THE_APP_ITSELF)
      await world.host.closeAll()
      restartsAt(local(9, 28, 14, 45, 40))
      await settle()
      expect(wakeUpsOf(world.host).has(a)).toBe(false)
      expect(handlesOf(a)).toHaveLength(before + 1)
    },
  )

  it('⛔ the last look’s plan asks more than was reserved, and that cannot be kept: no start is made', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A, LATER), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length
    restartsAt(LATE)
    const looking = world.host['wakeUpArming']
    const look = looking.judgeItsWakeUpAgain.bind(looking)
    vi.spyOn(looking, 'judgeItsWakeUpAgain').mockImplementation((id) => {
      world.clock = local(9, 28, 14, 45, 31)
      world.control.attemptsCannotBeKept = true
      return look(id)
    })
    await waitFor(() => wakeUpsOf(world.host).get(a)?.failed === 1, 'the start to be put off')
    expect(handlesOf(a)).toHaveLength(before)
    expect(world.control.resumedAt).toEqual([])
  })

  it('⛔ a start that fails, whose put-back cannot be written, stays kept as made — here and after a restart: no second start for it', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length
    world.control.failResume = true
    world.control.diskFillsOnResume = true
    restartsAt(LATE)
    await waitFor(() => wakeUpsOf(world.host).get(a)?.failed === 1, 'the start to fail')
    expect(
      world.warnSpy.mock.calls.some(([line]) => String(line).includes('stays kept as made')),
    ).toBe(true)
    const job = JSON.stringify(['job', ONE_SHOT_A.id])
    const attemptedIn = (kept: KeptAttemptsRead): boolean =>
      kept.conversations[a]?.attempts.some((one) => one.key === job && one.attempted) === true
    // Kept as made in this host's memory…
    const owner = (
      world.host as unknown as {
        scheduleAttemptBook: {
          keptFor(id: string): KeptAttemptsRead['conversations'][string] | undefined
        }
      }
    ).scheduleAttemptBook
    expect(owner.keptFor(a)?.attempts.some((one) => one.key === job && one.attempted)).toBe(true)
    // …and on disk…
    expect(attemptedIn(scheduleAttemptsIn(world.db).read())).toBe(true)
    // …so a host rebuilt from the file, the job's minute still ahead, starts nothing for it.
    world.control.failResume = false
    world.control.diskFillsOnResume = false
    world.control.attemptsCannotBeKept = false
    await world.host.closeAll()
    restartsAt(LATE + 5_000)
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(handlesOf(a)).toHaveLength(before)
  })

  it('⛔ a start refused because the saved key cannot be read waits for the key to change: no read on a timer, a relaunch reads it once, and one start once it is saved again', async () => {
    world.control.onTheKey = true
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length
    const keys = fakeKeys()
    world.control.keys = keys
    restartsAt(LATE)
    await waitFor(
      () => wakeUpsOf(world.host).get(a)?.waitingForItsKey === 'claude:api-key',
      'A to wait for its key',
    )
    expect(keys.reads).toBe(1)
    // ⛔ No timer at all: nothing will read the key again on its own.
    expect(wakeUpsOf(world.host).get(a)?.timer).toBeNull()
    // The Providers card's own fact is untouched.
    expect(await world.host.apiKeyStatus('claude')).toMatchObject({ readState: 'unreadable' })

    // A relaunch, the key still unreadable: read once, then it waits again; the back-off is not
    // started over.
    await world.host.closeAll()
    // A new process knows nothing of the read before it.
    keys.knownUnreadable = false
    restartsAt(LATE + 1_000)
    await waitFor(
      () => wakeUpsOf(world.host).get(a)?.waitingForItsKey === 'claude:api-key',
      'A to wait again',
    )
    expect(keys.reads).toBe(2)
    expect(wakeUpsOf(world.host).get(a)?.timer).toBeNull()
    // Across what the old back-off would have tried (1, 2, 4 and 8 minutes on), no read.
    world.clock += 16 * 60_000
    await settle()
    expect(keys.reads).toBe(2)
    expect(handlesOf(a)).toHaveLength(before)

    // Saved again: the start it is owed is made, once.
    await world.host.setApiKey('claude', 'sk-ant-api03-saved-again')
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started once its key is saved')
    await settle()
    expect(handlesOf(a)).toHaveLength(before + 1)
  })

  it('⚑ a person’s own start is not held back while a wake-up waits for the saved key', async () => {
    world.control.onTheKey = true
    const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const keys = fakeKeys()
    world.control.keys = keys
    restartsAt(LATE)
    await waitFor(
      () => wakeUpsOf(world.host).get(a)?.waitingForItsKey === 'claude:api-key',
      'A to wait for its key',
    )
    const reads = keys.reads
    // The person writes to it: that start is made, and reads the key as any launch does.
    await world.host.startAndSend(a, 'hello', world.window).catch(() => undefined)
    await settle()
    expect(keys.reads).toBeGreaterThan(reads)
  })
})
