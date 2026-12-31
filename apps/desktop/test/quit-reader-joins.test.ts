import { expect, it } from 'vitest'
import { RuntimeHost } from '../src/main/runtime/runtime-host'

const failureWords: Record<string, string> = {
  'sign-in failure': 'sign-in failed',
  'session failure': 'session failed',
  'link reader failure': 'link reader failed',
}

it.each(['success', 'sign-in failure', 'session failure', 'link reader failure'])(
  'joins every admitted reader on %s and repeats the same shutdown',
  async (mode) => {
    const finished: string[] = []
    const release: Array<() => void> = []
    let finishSession!: () => void
    let sessionStarted!: () => void
    const sessionActive = new Promise<void>((resolve) => {
      sessionStarted = resolve
    })
    const finalWrite = new Promise<void>((resolve) => {
      finishSession = resolve
    })
    let finalWriteFinished = false
    const names = [
      'memoryKnowledge',
      'limitsReader',
      'modelLink',
      'workSearchReader',
      'pastWorkSearchReader',
      'windowReader',
      'filesLibraries',
      'teamProfileGraphs',
    ]
    const closers = Object.fromEntries(
      names.map((name) => [
        name,
        {
          close: () =>
            new Promise<void>((resolve, reject) =>
              release.push(() => {
                finished.push(name)
                if (name === 'modelLink' && mode === 'link reader failure')
                  reject(new Error('fictional link reader failed'))
                else resolve()
              }),
            ),
        },
      ]),
    )
    const { modelLink, ...deps } = closers
    // Only the surrounding host effects are fictional; closeAll and its join are the product methods.
    const host = Object.assign(Object.create(RuntimeHost.prototype), {
      deps: { ...deps, store: {} },
      modelLink,
      startupRepairs: new Set<string>(),
      agentKnowledgeOperations: new Set<Promise<unknown>>(),
      recordDeletions: new Map(),
      scheduleReservationCompletions: Promise.resolve(),
      startsReserved: new Map(),
      scheduleAttemptBook: { drain: () => Promise.resolve() },
      recordOpenForQuit() {},
      quitRecord: { whenRecorded: () => Promise.resolve(), pickSaves: undefined },
      stopHearingCommits() {},
      windowIncidentReads: { invalidate() {} },
      windowReading: { stopCheckpointing() {} },
      windowReads: { forgetKept() {} },
      changeTracking: { pendingFlush: undefined },
      listingsAndWindowReads: { closeWaitingCount() {} },
      serverConversations: { stop() {} },
      launches: {
        closeAdmission() {},
        subjects: () => [],
        pending: () => Promise.resolve(),
        size: 0,
      },
      providerLimitExpiry: null,
      providerLimitFacts: { invalidate() {} },
      signInReopens: { close() {} },
      assistant: { theAppCloses() {} },
      signIns: new Map([['fictional-sign-in', { signIn: {} }]]),
      teardown: {
        boundedCancel: async () => {
          if (mode === 'sign-in failure') throw new Error('fictional sign-in failed')
        },
      },
      wakeUps: new Map(),
      limitHold: { close() {} },
      slots: new Map([
        ['fictional-failure', {}],
        ['fictional-final-write', {}],
      ]),
      close: async (id: string) => {
        if (id === 'fictional-failure') {
          if (mode === 'session failure') throw new Error('fictional session failed')
          return
        }
        sessionStarted()
        await finalWrite
        finalWriteFinished = true
      },
      closeDrainTimeoutMs: 100,
    }) as RuntimeHost
    let settled = false
    const closing = host.closeAll()
    const outcome = closing
      .then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error }),
      )
      .finally(() => {
        settled = true
      })
    expect(host.closeAll()).toBe(closing)
    // All readers are admitted in the next microtask, without a scheduling sleep.
    await Promise.resolve()
    await Promise.resolve()
    expect(release).toHaveLength(names.length)
    expect(settled).toBe(false)
    for (const finish of release.slice(0, -1)) finish()
    await Promise.resolve()
    expect(settled).toBe(false)
    release.at(-1)!()
    await sessionActive
    await Promise.resolve()
    expect(settled).toBe(false)
    expect(finalWriteFinished).toBe(false)
    finishSession()
    const result = await outcome
    expect(finalWriteFinished).toBe(true)
    expect(finished).toEqual(names)
    if (mode === 'success') expect(result.ok).toBe(true)
    else {
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toBeInstanceOf(AggregateError)
        expect((result.error as AggregateError).errors[0].message).toContain(failureWords[mode]!)
      }
    }
  },
)
