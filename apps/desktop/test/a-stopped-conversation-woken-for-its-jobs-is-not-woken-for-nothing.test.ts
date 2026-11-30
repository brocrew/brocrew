import { local } from './lib/scheduled-wall-time'
import { describe, expect, it } from 'vitest'
import { aJobCancelled, aJobMade, throughClaudesHooks } from './lib/scheduling-calls-fixture'
import { THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { withoutWhatThisAppAdds } from './lib/what-this-app-adds'
import { LEAD, DUE, LATE, ONE_SHOT_A } from './scheduled-jobs-clock-fixture'
import { NIGHTLY, settle, waitFor, type Job } from './scheduled-jobs-provider-fixture'
import {
  aWakeUpWorld,
  type TimerCall,
  aRestartFindsNoWakeUpUntilAMessageRelistsIt,
} from './lib/wake-up-world'

/**
 * D-029: a stop arms the wake-up; repeating jobs, give-ups after starts with no word, a message
 * that plans first, and retries of a failed start. The world is test/lib/wake-up-world.ts.
 */

const world = aWakeUpWorld()
const {
  wakeUpsOf,
  timerCall,
  stateOf,
  ledger,
  wordsIn,
  noticesIn,
  heldNotices,
  handlesOf,
  doubleOf,
  runningOf,
  liveCountdowns,
  levelRows,
  opens,
  makes,
  lists,
  aFirstLife,
  restartsAt,
  theHeldNotice,
  NOT_LISTED_SINCE_A_RESET,
  NO_LONGER_STARTED,
  newestLevel,
} = world

describe('D-029 · the host starts a stopped conversation in time for the jobs it scheduled', () => {
  it('a stop arms the wake-up of what its ledger holds, so the conversation reads scheduled until it is started', async () => {
    world.clock = local(9, 28, 12, 0)
    const f = await opens('agent-f')
    const g = await opens('agent-g')
    await makes(f, NIGHTLY)
    doubleOf(g).simulateScheduledWork({ jobs: [] })
    await settle()

    await world.host.close(f, THE_APP_ITSELF)
    await world.host.close(g, THE_APP_ITSELF)
    await settle()

    // F took its jobs with it, and the stop armed their wake-up: scheduled · 03:00, started the
    // lead before.
    expect(runningOf(f)).toBe('not-running')
    expect(wakeUpsOf(world.host).get(f)?.startAt).toBe(local(9, 29, 3, 0) - LEAD)
    expect(stateOf(world.host, f)).toEqual({ is: 'scheduled', dueAt: local(9, 29, 3, 0) })
    expect(noticesIn(f)).toEqual([])
    // G, the same stop with the provider having said nothing is scheduled: idle, and unarmed.
    expect(runningOf(g)).toBe('not-running')
    expect(wakeUpsOf(world.host).has(g)).toBe(false)
    expect(stateOf(world.host, g)).toEqual({ is: 'idle' })
  })

  /** The watches a life started for its jobs arms, to let go of them once its provider says nothing. */
  const letGo = (): TimerCall[] =>
    world.setTimeoutSpy.mock.calls
      .filter(([fn]) => String(fn).includes('has said nothing of the jobs'))
      .map(([fn, delay]) => ({ fn: fn as () => void, delay: Number(delay) }))

  it.each([
    ['silent', []],
    [
      'only listing and setting a wake-up',
      [
        ['CronList', {}, { jobs: [] }],
        ['ScheduleWakeup', { delaySeconds: 600 }, { scheduledFor: DUE + 600_000 }],
      ],
    ],
  ] as const)(
    'a life started for its jobs holds them from its first moment, so the idle stop leaves it alone, until they could no longer run and its provider, %s, has said nothing of them',
    async (_, calls) => {
      const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
      if (a === undefined) throw new Error('a conversation was opened')
      const before = handlesOf(a).length

      // Inside the lead: the start is owed at once.
      restartsAt(LATE)
      await waitFor(() => handlesOf(a).length === before + 1, 'A to be started for its job')
      // The provider says nothing; the life reads what its wake-up held.
      expect(stateOf(world.host, a)).toEqual({ is: 'scheduled', dueAt: DUE })

      // A plain conversation in the same host IS counted at once; A, scheduled from its seed, is not.
      const h = await opens('agent-h')
      await settle()
      expect(h).not.toBe(a)
      expect(liveCountdowns()).toBe(1)
      expect(letGo()).toHaveLength(1)

      // Before the job's minute plus the lead, the let-go looks again and holds on.
      // ⚑ Its minute is behind us, so the word is plain *scheduled*: no time is promised, and it is
      // not idle.
      world.clock = local(9, 28, 14, 45, 20)
      letGo()[0]?.fn()
      expect(letGo()).toHaveLength(2)
      expect(stateOf(world.host, a)).toEqual({ is: 'scheduled', dueAt: null })
      // ⚑ The zone moving reads its jobs again, and the watch holds on.
      world.host.placeTheWakeUpsAgain()
      await settle()
      expect(stateOf(world.host, a)).toEqual({ is: 'scheduled', dueAt: null })
      // ⚑ A listing or a wake-up call says nothing of its jobs.
      const rows = levelRows(a)
      for (const [tool, input, response] of calls) {
        const { receipt } = throughClaudesHooks(tool, `toolu_${tool}`, input, response, world.clock)
        doubleOf(a).simulateScheduledWork({ jobs: undefined, receipt })
      }
      await waitFor(() => levelRows(a) >= rows + calls.length, 'its receipts to be kept')

      // Past it, with nothing said, the life holds none of them, and D-018 may count it again.
      world.clock = local(9, 28, 14, 45, 40)
      letGo().at(-1)?.fn()
      await settle()
      expect(stateOf(world.host, a)).toEqual({ is: 'idle' })
      expect(
        world.infoSpy.mock.calls.some(([line]) => String(line).includes('holds none of them now')),
      ).toBe(true)
      expect(liveCountdowns()).toBe(2)
    },
  )

  it.each([
    [
      'made',
      () => aJobMade({ id: 'job-z', schedule: '0 9 * * *', recurring: true }, 'toolu_z', LATE),
    ],
    ['cancelled', () => aJobCancelled('job-y', 'job-y', 'toolu_y', LATE)],
  ])(
    '⚑ a job %s is its provider speaking of its jobs: the life stops watching and lets go of nothing',
    async (_, said) => {
      const [a] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
      if (a === undefined) throw new Error('a conversation was opened')
      const before = handlesOf(a).length
      restartsAt(LATE)
      await waitFor(() => handlesOf(a).length === before + 1, 'A to be started for its job')
      const rows = levelRows(a)
      doubleOf(a).simulateScheduledWork(said())
      await waitFor(() => levelRows(a) > rows, 'its receipt to be kept')
      expect(letGo()).toHaveLength(1)
      world.clock = local(9, 28, 14, 45, 40)
      letGo().at(-1)?.fn()
      await settle()
      expect(letGo()).toHaveLength(1)
      expect(
        world.infoSpy.mock.calls.some(([line]) => String(line).includes('holds none of them now')),
      ).toBe(false)
    },
  )

  it('⛔ a conversation woken for its job that stops before its provider says anything is not woken again; one whose provider listed the job again is', async () => {
    const jobB: Job = { ...ONE_SHOT_A, id: 'job-b' }
    const [a, b] = await aFirstLife(
      async ([first, second]) => {
        await makes(first!, ONE_SHOT_A)
        await makes(second!, jobB)
      },
      'agent-a',
      'agent-b',
    )
    if (a === undefined || b === undefined) throw new Error('two conversations were opened')
    const before = { a: handlesOf(a).length, b: handlesOf(b).length }

    restartsAt(LATE)
    await waitFor(
      () => handlesOf(a).length === before.a + 1 && handlesOf(b).length === before.b + 1,
      'both to be started for their jobs',
    )
    await settle()

    // B's provider lists its job again: it brought the job back, and runs it from here.
    await lists(b, jobB)

    await world.host.close(a, THE_APP_ITSELF)
    await world.host.close(b, THE_APP_ITSELF)

    // B's provider brought the job back, so its stop is woken for it afresh.
    await waitFor(() => handlesOf(b).length === before.b + 2, 'B to be started again for its job')
    await settle()
    // A's provider never spoke: the start made for its job is not made a second time.
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(stateOf(world.host, a)).toEqual({ is: 'idle' })
    expect(runningOf(a)).toBe('not-running')
    expect(handlesOf(a)).toHaveLength(before.a + 1)
  })

  it('🔴 a repeating job is started in time for each run, not at once because a run passed; and not run after run once a start did not bring it back', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, NIGHTLY), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length

    // A run passed while it was stopped: that is told, at once.
    restartsAt(local(9, 29, 12, 0))
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started to be told')
    await settle()
    // ⚑ That start was made long before the next run, so it is not that run's: stopped now, it is
    // woken just before that run.
    await world.host.close(a, THE_APP_ITSELF)
    await settle()
    const wakeUp = wakeUpsOf(world.host).get(a)
    expect(wakeUp?.startAt).toBe(local(9, 30, 3, 0) - LEAD)
    expect(stateOf(world.host, a)).toEqual({ is: 'scheduled', dueAt: local(9, 30, 3, 0) })

    // Its time comes: it is started for that run.
    world.clock = local(9, 30, 3, 0) - LEAD
    timerCall(wakeUp?.timer ?? null).fn()
    await waitFor(() => handlesOf(a).length === before + 2, 'A to be started for its run')
    await settle()

    // All the time the run could take goes by, and its provider says nothing of the job: it did not
    // bring it back.
    world.clock = local(9, 30, 3, 31)
    await world.host.close(a, THE_APP_ITSELF)
    await settle()
    // ⛔ So no start is made for the run after.
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
    expect(handlesOf(a)).toHaveLength(before + 2)
    // ⚑ Never silently: the job's own row says so, and the words wait for its next start.
    expect(newestLevel(a)).toMatchObject({
      source: 'app/receipts',
      jobs: [{ id: 'nightly', notStarted: 'no-word-from-its-provider' }],
    })
    expect(heldNotices(a).at(-1)?.text).toBe(
      `Your scheduled job (“run the nightly check”) ${NO_LONGER_STARTED}`,
    )
  })

  it('⛔ a run whose minute has come, though it may yet run late, is told of once and never started for at once, life after life', async () => {
    const [a] = await aFirstLife(async ([first]) => makes(first!, NIGHTLY), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length

    // Ten minutes after its minute, inside the half hour it may still run in: one start, to tell
    // it that a run may have been missed.
    restartsAt(local(9, 29, 3, 10))
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started to be told')
    await settle()
    // Its provider lists the job in that life, and the life stops: the start owed is the next
    // run's, a day on, and none at once.
    await lists(a, NIGHTLY)
    await world.host.close(a, THE_APP_ITSELF)
    await settle()
    expect(wakeUpsOf(world.host).get(a)?.startAt).toBe(local(9, 30, 3, 0) - LEAD)

    // …and the same at a restart, still inside that half hour.
    await world.host.closeAll()
    restartsAt(local(9, 29, 3, 20))
    await settle()
    expect(wakeUpsOf(world.host).get(a)?.startAt).toBe(local(9, 30, 3, 0) - LEAD)
    expect(handlesOf(a)).toHaveLength(before + 1)
    expect(heldNotices(a)).toHaveLength(1)
  })

  it('⚑ a life started for a run that stops before the run leaves the next run owed, and is not started again for that one', async () => {
    world.clock = local(9, 28, 12, 0)
    const f = await opens('agent-f')
    await makes(f, NIGHTLY)
    await world.host.close(f, THE_APP_ITSELF)
    await settle()
    const wakeUp = wakeUpsOf(world.host).get(f)
    expect(wakeUp?.startAt).toBe(local(9, 29, 3, 0) - LEAD)

    world.clock = local(9, 29, 3, 0) - LEAD
    timerCall(wakeUp?.timer ?? null).fn()
    await waitFor(() => handlesOf(f).length === 2, 'F to be started for its run')
    await settle()

    // Stopped ten seconds before the run: the start for that run was made, so the next is owed.
    world.clock = local(9, 29, 2, 59, 50)
    await world.host.close(f, THE_APP_ITSELF)
    await settle()
    expect(wakeUpsOf(world.host).get(f)?.startAt).toBe(local(9, 30, 3, 0) - LEAD)
    expect(handlesOf(f)).toHaveLength(2)
    // ⚑ Its time is the run it will be started for, not the one ten seconds off that it will miss.
    expect(stateOf(world.host, f)).toEqual({ is: 'scheduled', dueAt: local(9, 30, 3, 0) })
  })

  it('⛔ its provider’s conversation is reset and it stops with no level since: no start is made on what was recorded before the reset — until its provider lists the job again', async () => {
    world.clock = local(9, 28, 12, 0)
    const f = await opens('agent-f')
    await makes(f, NIGHTLY)
    // The control: stopped now, it would be started for the job's next run.
    doubleOf(f).simulateConversationReset()
    await waitFor(
      () => ledger(f).some((event) => event.type === 'scheduled_work' && 'reset' in event),
      'the reset to be marked',
    )
    await settle()
    // ⚑ Said at once on the job's own row, while the conversation is still open.
    expect(newestLevel(f)).toMatchObject({
      source: 'app/receipts',
      jobs: [{ id: 'nightly', notStarted: 'no-word-since-a-reset' }],
    })

    await world.host.close(f, THE_APP_ITSELF)
    await settle()
    // ⛔ No wake-up: nothing says the job outlived the reset.
    expect(wakeUpsOf(world.host).has(f)).toBe(false)
    expect(stateOf(world.host, f)).toEqual({ is: 'idle' })
    expect(heldNotices(f).at(-1)?.text).toBe(
      `Your scheduled job (“run the nightly check”) ${NOT_LISTED_SINCE_A_RESET}`,
    )
    // …and a restart finds the same. A person writes to it, and its provider lists the job: it
    // outlived the reset, its time is as known as before, and a stop is woken in time for its next
    // run.
    await aRestartFindsNoWakeUpUntilAMessageRelistsIt(world, f)
    expect(newestLevel(f)).not.toHaveProperty('jobs.0.notStarted')
    // ⚑ Its time is known again: what it says of the job, open or stopped, is its next run.
    expect(newestLevel(f)).toMatchObject({
      jobs: [{ id: 'nightly', nominalAt: local(9, 29, 3, 0) }],
    })
    await world.host.close(f, THE_APP_ITSELF)
    await settle()
    expect(newestLevel(f)).not.toHaveProperty('jobs.0.notStarted')
  })

  it('⛔ three starts of this app’s own in a row with no word of the job from its provider: no more are made for it, and it says so', async () => {
    world.clock = local(9, 28, 12, 0)
    const f = await opens('agent-f')
    await makes(f, NIGHTLY)
    await world.host.close(f, THE_APP_ITSELF)
    await settle()

    for (const day of [29, 30, 31]) {
      const wakeUp = wakeUpsOf(world.host).get(f)
      expect(wakeUp?.startAt, `the run of the ${String(day)}th`).toBe(local(9, day, 3, 0) - LEAD)
      const before = handlesOf(f).length
      world.clock = local(9, day, 3, 0) - LEAD
      timerCall(wakeUp?.timer ?? null).fn()
      await waitFor(() => handlesOf(f).length === before + 1, 'F to be started for its run')
      await settle()
      // Stopped before the run, its provider having said nothing of the job.
      world.clock = local(9, day, 2, 59, 50)
      await world.host.close(f, THE_APP_ITSELF)
      await settle()
    }
    expect(wakeUpsOf(world.host).has(f)).toBe(false)
    expect(handlesOf(f)).toHaveLength(4)
    expect(newestLevel(f)).toMatchObject({
      source: 'app/receipts',
      jobs: [{ id: 'nightly', notStarted: 'no-word-from-its-provider' }],
    })
    expect(heldNotices(f).at(-1)?.text).toContain(
      `Your scheduled job (“run the nightly check”) ${NO_LONGER_STARTED}`,
    )
    // ⚑ Its provider lists the job again, in a life a person began: it is started for once more.
    const sent = await world.host.startAndSend(f, 'hello', world.window)
    expect('notSent' in sent, JSON.stringify(sent)).toBe(false)
    await waitFor(() => handlesOf(f).length === 5, 'F to be started by the message')
    await settle()
    await lists(f, NIGHTLY)
    expect(newestLevel(f)).not.toHaveProperty('jobs.0.notStarted')
    expect(newestLevel(f)).toMatchObject({
      jobs: [{ id: 'nightly', nominalAt: local(10, 1, 3, 0) }],
    })
    await world.host.close(f, THE_APP_ITSELF)
    await settle()
    expect(newestLevel(f)).not.toHaveProperty('jobs.0.notStarted')
  })

  it.each([
    ['with a notice already held', true],
    ['with no notice held', false],
  ] as const)('records a missing provider file on scheduled wake %s', async (_, hadNotice) => {
    const [conversation] = await aFirstLife(async ([first]) => makes(first!, ONE_SHOT_A), 'agent-a')
    if (conversation === undefined) throw new Error('no conversation was opened')
    world.issued.forgetAll()
    const idsBefore = world.store.recorded().map(({ sessionId }) => sessionId)
    const handlesBefore = world.handles.length
    const onlyTheOriginal = () => {
      expect(wakeUpsOf(world.host).has(conversation)).toBe(false)
      expect(world.store.recorded().map(({ sessionId }) => sessionId)).toEqual(idsBefore)
      expect(world.store.replacements()).toEqual([])
      expect(world.handles.length).toBe(handlesBefore)
    }
    const detail =
      'This conversation could not wake: its provider session file is missing. Nothing ran.'
    restartsAt(local(9, 28, hadNotice ? 15 : 14, hadNotice ? 0 : 40))
    if (hadNotice) {
      await waitFor(
        () => ledger(conversation).some((event) => event.type === 'message_unqueued'),
        'the held notice to be ended',
      )
      const ended = ledger(conversation).find((event) => event.type === 'message_unqueued')
      expect(ended).toMatchObject({ reason: 'abandoned', detail, text: theHeldNotice(DUE) })
      await settle()
      expect(stateOf(world.host, conversation)).toEqual({ is: 'idle' })
      onlyTheOriginal()
      expect(
        await world.host.startAndSend(conversation, 'are you there', world.window),
      ).toMatchObject({
        notSent: { refusedBy: 'the-start', running: null },
      })
      expect(wordsIn(conversation).some((one) => one.text.includes('are you there'))).toBe(false)
    } else {
      expect(heldNotices(conversation)).toEqual([])
      const wake = wakeUpsOf(world.host).get(conversation)
      expect(wake?.startAt).toBe(DUE - LEAD)
      world.clock = DUE - LEAD
      timerCall(wake?.timer ?? null).fn()
      await waitFor(
        () => ledger(conversation).some((row) => row.type === 'error' && row.message === detail),
        'the missing session wake row',
      )
      expect(ledger(conversation)).toContainEqual({ type: 'error', message: detail, fatal: false })
    }
    onlyTheOriginal()
  })

  it('a message that starts a stopped conversation plans its jobs again first, so a one-shot that passed since the wake-up was armed is told', async () => {
    const jobB: Job = { id: 'job-b', schedule: '15 16 28 9 *', recurring: false, prompt: 'ship it' }
    const [a, b] = await aFirstLife(
      async ([first, second]) => {
        await makes(first!, ONE_SHOT_A)
        await makes(second!, jobB)
      },
      'agent-a',
      'agent-b',
    )
    if (a === undefined || b === undefined) throw new Error('two conversations were opened')

    // Both armed at noon, neither started.
    restartsAt(local(9, 28, 12, 0))
    expect([...wakeUpsOf(world.host).keys()].sort()).toEqual([a, b].sort())
    expect(noticesIn(a)).toEqual([])

    // The Mac slept: no timer ran, and a person writes to both at ten to three.
    world.clock = local(9, 28, 14, 50)
    const toA = await world.host.startAndSend(a, 'hello', world.window)
    const toB = await world.host.startAndSend(b, 'hello', world.window)
    expect('notSent' in toA, JSON.stringify(toA)).toBe(false)
    expect('notSent' in toB, JSON.stringify(toB)).toBe(false)

    // A's one-shot passed since the wake-up was armed: told once…
    expect(heldNotices(a)).toHaveLength(1)
    expect(heldNotices(a)[0]?.text).toBe(theHeldNotice(DUE))
    // …its words are the start's first turn, sent once, and the person's own wait behind them.
    await waitFor(
      () =>
        ledger(a).some(
          (event) =>
            event.type === 'assistant_message' &&
            withoutWhatThisAppAdds(event.text) === `echo: ${theHeldNotice(DUE)}`,
        ),
      'A to be told as its start first turn',
    )
    const rowsOfA = ledger(a)
    const noticeTurn = rowsOfA.findIndex(
      (event) => event.type === 'user_turn' && event.text === theHeldNotice(DUE),
    )
    const helloHeld = rowsOfA.findIndex(
      (event) => event.type === 'message_queued' && event.text === 'hello',
    )
    expect(noticeTurn).toBeGreaterThan(-1)
    expect(helloHeld).toBeGreaterThan(noticeTurn)
    expect(rowsOfA.filter((event) => event.type === 'user_turn')).toHaveLength(1)
    expect(wakeUpsOf(world.host).has(a)).toBe(false)

    // B, the same start and the same message with its one-shot still ahead: nothing told, and the
    // person's words are its first turn.
    expect(noticesIn(b)).toEqual([])
    await waitFor(
      () =>
        ledger(b).some(
          (event) =>
            event.type === 'assistant_message' &&
            withoutWhatThisAppAdds(event.text).endsWith('\n\nhello'),
        ),
      'B to answer the person',
    )
    const rowsOfB = ledger(b)
    expect(rowsOfB.some((event) => event.type === 'user_turn' && event.text === 'hello')).toBe(true)
    expect(
      rowsOfB.some((event) => 'text' in event && String(event.text).includes('was due while')),
    ).toBe(false)
    expect(wakeUpsOf(world.host).has(b)).toBe(false)
  })

  it('a failed wake-up start is tried again after a minute, twice as long after each failure, up to half an hour', async () => {
    // First life at two in the morning: its provider makes a nightly job, then the quit.
    world.clock = local(9, 28, 2, 0)
    const [a] = await aFirstLife(async ([first]) => makes(first!, NIGHTLY), 'agent-a')
    if (a === undefined) throw new Error('a conversation was opened')
    const before = handlesOf(a).length

    // The machine cannot spawn a process; this morning's 03:00 has passed, so a start is owed.
    world.control.failResume = true
    restartsAt(local(9, 28, 12, 0))
    const wake = wakeUpsOf(world.host).get(a)
    if (wake === undefined) throw new Error('A holds no wake-up')
    expect(wake.startAt).toBeLessThanOrEqual(world.clock)
    await waitFor(() => wake.failed === 1, 'the first start to fail')
    // Tried again a minute on, on the same wake-up.
    expect(wake.startAt - world.clock).toBeGreaterThan(59_000)
    expect(wake.startAt - world.clock).toBeLessThanOrEqual(60_000)
    expect(wakeUpsOf(world.host).get(a)).toBe(wake)
    expect(handlesOf(a)).toHaveLength(before)
    // It is told, once, that a run may have been missed: nothing says whether it was.
    expect(heldNotices(a)).toHaveLength(1)
    expect(heldNotices(a)[0]?.text).toContain(
      'may have missed one or more runs while this conversation was stopped',
    )

    // Each failure doubles the wait: 2, 4, 8 and 16 minutes, then the half hour, and the half hour.
    const waits = [120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000]
    for (const [index, expected] of waits.entries()) {
      world.clock = wake.startAt + 1_000
      timerCall(wake.timer).fn()
      await waitFor(() => wake.failed === index + 2, `start ${String(index + 2)} to fail`)
      expect(wake.startAt - world.clock, `after failure ${String(index + 2)}`).toBeGreaterThan(
        expected - 1_000,
      )
      expect(wake.startAt - world.clock, `after failure ${String(index + 2)}`).toBeLessThanOrEqual(
        expected,
      )
      expect(
        world.warnSpy.mock.calls.some(([line]) =>
          String(line).includes(`tries again in ${String(expected)}ms`),
        ),
      ).toBe(true)
    }
    expect(heldNotices(a)).toHaveLength(1)

    // The paired positive: the same wake-up, once the machine can spawn, starts and is taken.
    world.control.failResume = false
    world.clock = wake.startAt + 1_000
    timerCall(wake.timer).fn()
    await waitFor(() => handlesOf(a).length === before + 1, 'A to be started at last')
    await settle()
    expect(wakeUpsOf(world.host).has(a)).toBe(false)
  })
})
