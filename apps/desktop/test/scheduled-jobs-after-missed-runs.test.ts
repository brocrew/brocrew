import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { scheduleAttemptsIn } from '../src/main/schedule-attempts-file'
import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  ObservedProviderLaunches,
  RecordingSink,
  waitFor,
} from './lib/host-fixture'
import { local } from './lib/scheduled-wall-time'
import { aJobCancelled, aJobMade } from './lib/scheduling-calls-fixture'
import { DUE, LEAD, LISTED, ONE_SHOT_A } from './scheduled-jobs-clock-fixture'
import { LATER, NIGHTLY, settle, type Job } from './scheduled-jobs-provider-fixture'

describe('scheduled jobs after missed runs and conversation changes', () => {
  let userData: string
  let db: ReturnType<typeof fixtureDatabase>
  let store: ReturnType<typeof createSessionStore>
  let host: RuntimeHost
  let hosts: RuntimeHost[]
  let handles: FakeSessionHandle[]
  let clock: number
  let window: RecordingSink
  let timeouts: MockInstance<typeof setTimeout>
  let buildHost: () => void

  beforeEach(() => {
    userData = fixtureFolder('schedule-')
    db = fixtureDatabase(userData)
    clock = LISTED
    const now = () => clock++
    store = createSessionStore(db, now)
    hosts = []
    handles = []
    window = new RecordingSink('webContents:1')
    timeouts = vi.spyOn(globalThis, 'setTimeout')
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const paths = numberedFixtureHostPaths(() => userData, now)
    const sessions = new FakeProviderSessions()
    buildHost = () => {
      host = new RuntimeHost({
        ...paths,
        store,
        createRuntime: (provider) =>
          new ObservedProviderLaunches(provider, sessions, (_kind, _options, handle) => {
            handles.push(handle)
          }),
        statesMoved: () => {},
        scheduleAttempts: scheduleAttemptsIn(db),
        startGapMs: 120,
        idleStopAfterMs: 7_654_321,
      })
      hosts.push(host)
    }
    buildHost()
  })

  afterEach(async () => {
    try {
      await closeHostFixture(hosts, db, userData)
    } finally {
      vi.restoreAllMocks()
    }
  })

  const restartsAt = (at: number) => {
    clock = at
    buildHost()
  }

  const ledger = (id: string) => store.events(id).map(({ event }) => event)
  const levelRows = (id: string) =>
    ledger(id).filter(({ type }) => type === 'scheduled_work').length
  const newestLevel = (id: string) =>
    ledger(id)
      .filter((event) => event.type === 'scheduled_work' && 'jobs' in event)
      .at(-1)
  const noticesIn = (id: string) =>
    ledger(id).filter(
      (row) =>
        (row.type === 'user_turn' || row.type === 'message_queued') &&
        'appNotice' in row &&
        row.appNotice === 'a-scheduled-job-that-will-not-run',
    )
  const heldNotices = (id: string) => noticesIn(id).filter((row) => row.type === 'message_queued')
  const stateOf = (id: string) => host.agentCard(id, THE_APP_ITSELF, id)?.state
  const handlesOf = (id: string) => {
    const ref = store.find(id)?.ref
    if (ref === undefined) throw new Error('the conversation has no provider ref')
    return handles.filter(({ ref: handle }) => handle.sessionId === ref.sessionId)
  }
  const doubleOf = (id: string) => {
    const handle = handlesOf(id).at(-1)
    if (handle === undefined) throw new Error('the conversation has no provider double')
    return handle
  }

  // Look up the actual host callback so the clock can jump without waiting for a wall-clock timer.
  const wakeOf = (id: string) =>
    (
      host as unknown as { wakeUps: Map<string, { timer: ReturnType<typeof setTimeout> | null }> }
    ).wakeUps.get(id)
  const dueCallback = (id: string) => {
    const timer = wakeOf(id)?.timer
    if (timer == null) throw new Error('the conversation has no wake-up timer')
    const at = timeouts.mock.results.findIndex(({ value }) => value === timer)
    const callback = timeouts.mock.calls[at]?.[0]
    if (typeof callback !== 'function') throw new Error('the wake-up timer has no callback')
    return () => {
      clearTimeout(timer)
      callback()
    }
  }

  const opens = async () =>
    (
      await host.createSession(
        { provider: 'claude', profileId: 'agent-a', approvalMode: 'ask', cwd: userData },
        window,
      )
    ).sessionId

  const lists = async (id: string, ...jobs: Job[]) => {
    const before = levelRows(id)
    doubleOf(id).simulateScheduledWork({ jobs })
    await waitFor(() => levelRows(id) > before, 'the conversation to list its jobs')
    await settle()
  }

  const makes = async (id: string, ...jobs: Job[]) => {
    const before = levelRows(id)
    const handle = doubleOf(id)
    for (const job of jobs) handle.simulateScheduledWork(aJobMade(job, `toolu_${job.id}`, clock))
    await lists(id, ...jobs)
    await waitFor(() => levelRows(id) > before + jobs.length, 'the scheduling calls to be recorded')
  }

  const quitsWith = async (job: Job) => {
    const id = await opens()
    await makes(id, job)
    await host.closeAll()
    return id
  }

  it.each(['restart', 'clock jump'] as const)(
    'coalesces several missed daily occurrences into one notice after a %s',
    async (how) => {
      const id = await quitsWith(NIGHTLY)
      const before = handlesOf(id).length
      const afterThreeRuns = local(10, 1, 12, 0)
      if (how === 'restart') {
        restartsAt(afterThreeRuns)
      } else {
        restartsAt(local(9, 28, 12, 0))
        expect(stateOf(id)).toEqual({ is: 'scheduled', dueAt: local(9, 29, 3, 0) })
        clock = afterThreeRuns
        dueCallback(id)()
      }
      await waitFor(
        () => noticesIn(id).some((row) => row.type === 'user_turn'),
        'the resumed conversation to receive its missed-runs notice',
      )
      expect(noticesIn(id).filter((row) => row.type === 'user_turn')).toEqual([
        expect.objectContaining({
          text: expect.stringContaining('may have missed one or more runs'),
        }),
      ])
      expect(handlesOf(id)).toHaveLength(before + 1)

      await lists(id, NIGHTLY)
      await host.closeAll()
      restartsAt(afterThreeRuns + 60_000)
      await settle()
      expect(handlesOf(id)).toHaveLength(before + 1)
      expect(heldNotices(id)).toHaveLength(1)
      const nextDue = local(10, 2, 3, 0)
      expect(stateOf(id)).toEqual({ is: 'scheduled', dueAt: nextDue })
      clock = nextDue - LEAD - 1_000
      dueCallback(id)()
      await settle()
      expect(handlesOf(id)).toHaveLength(before + 1)

      clock = nextDue - LEAD + 1_000
      dueCallback(id)()
      await waitFor(() => handlesOf(id).length === before + 2, 'the next normal wake')
      await settle()
      expect(handlesOf(id)).toHaveLength(before + 2)
      expect(heldNotices(id)).toHaveLength(1)
    },
  )

  it.each(['archived', 'deleted'] as const)(
    'does not wake a conversation %s after the job timer was armed',
    async (disposition) => {
      const id = await opens()
      await makes(id, ONE_SHOT_A)
      await host.close(id, THE_APP_ITSELF)
      expect(stateOf(id)).toEqual({ is: 'scheduled', dueAt: DUE })
      const callback = dueCallback(id)
      const before = handles.length

      const result =
        disposition === 'archived'
          ? await host.archiveConversation(id)
          : await host.deleteConversation(id, ['records'], window)
      expect(result).toMatchObject({ done: true })

      clock = DUE
      callback()
      await settle()
      expect(handles).toHaveLength(before)
      if (disposition === 'archived') expect(noticesIn(id)).toEqual([])
      else expect(store.find(id)).toBeNull()
    },
  )

  it('keeps a simultaneous job when its running conversation cancels the other', async () => {
    const id = await opens()
    const alsoDue = { ...LATER, schedule: ONE_SHOT_A.schedule }
    await makes(id, ONE_SHOT_A, alsoDue)
    clock = DUE - LEAD
    const callsBeforeCancel = levelRows(id)
    doubleOf(id).simulateScheduledWork(
      aJobCancelled(ONE_SHOT_A.id, ONE_SHOT_A.id, 'toolu_cancel', clock),
    )
    await waitFor(() => levelRows(id) > callsBeforeCancel, 'cancellation to reach the ledger')
    expect(handlesOf(id)).toHaveLength(1)
    await host.close(id, THE_APP_ITSELF)
    expect(stateOf(id)).toEqual({ is: 'scheduled', dueAt: DUE })
    clock = DUE - LEAD + 1_000
    dueCallback(id)()
    await waitFor(() => handlesOf(id).length === 2, 'the remaining job to wake its conversation')
    await settle()
    expect(handlesOf(id)).toHaveLength(2)
    expect(newestLevel(id)).toMatchObject({ jobs: [{ id: alsoDue.id }] })
  })

  it('does not start a second provider when a scheduled conversation is still working', async () => {
    const id = await quitsWith(ONE_SHOT_A)
    restartsAt(local(9, 28, 14, 44))
    expect(stateOf(id)).toEqual({ is: 'scheduled', dueAt: DUE })
    const callback = dueCallback(id)

    await host.resumeSession(id, window)
    const handle = doubleOf(id)
    handle.holdNextTurn()
    await host.queueMessage(id, 'Check the fictional inventory', window)
    expect(stateOf(id)).toEqual({ is: 'active' })
    const before = handlesOf(id).length

    clock = DUE
    callback()
    await settle()
    expect(stateOf(id)).toEqual({ is: 'active' })
    expect(handlesOf(id)).toHaveLength(before)
    expect(noticesIn(id)).toEqual([])
    await handle.interrupt()
  })
})
