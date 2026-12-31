/**
 * The database and the runtime host live as long as the app, not a window: macOS keeps an app alive
 * with no windows. So `window-all-closed` closes nothing; everything shuts down once, in order,
 * from {@link AppLifetime.beforeQuit}. A closing window's sessions are `index.ts`'s business.
 *
 * Nothing here imports Electron, so tests can run it.
 */

export interface AppLifetimeDeps {
  /** Save what is open before any shutdown work can wait. */
  recordOpenSessions?: () => void | Promise<void>
  /** Returning true keeps the app open. */
  holdQuit?: () => boolean
  /**
   * Tells every window the app is closing, before anything is awaited, so it stops asking a
   * database about to close and does not look hung.
   */
  announceClosing: () => void
  /**
   * The quit waits for this: provider children run in their own process groups and would outlive
   * the app.
   */
  closeAllSessions: (reason: 'quit' | 'relaunch') => Promise<void>
  /**
   * Asked after the sessions close, because a refused message goes back into its window's drafts.
   */
  keepUnsentDrafts?: () => Promise<void>
  /** Told when a quit is given up because the unsent drafts could not be kept; the app stays open. */
  quitGivenUp?: (error: unknown) => void
  /**
   * Stops new import work before the database closes. Work already running is {@link
   * AppLifetimeDeps.drainArchiveWork}'s.
   */
  stopArchiveWork: () => void
  /** Waits for the import work in flight, so the database does not close under it. */
  drainArchiveWork: () => Promise<void>
  /** Close the SQLite connection — after the sessions are down and the imports have drained. */
  closeDatabase: () => void
  /** End escaped command children only after database work and its workers have closed. */
  stopCommands?: () => Promise<void>
  /** Ask Electron to quit again, now that the deferral is over. */
  quit: () => void
  /** Finish quitting once every shutdown step has returned. Defaults to the ordinary quit. */
  quitAfterShutdown?: () => void
  /** Leaves at once, without teardown (`app.exit()`), so a quit can still be insisted on. */
  exit: (code: number) => void
  /**
   * A deadline held outside this process: once Electron begins to quit, main-process JavaScript
   * stops, so a timer here never fires. Must arm and return. It is not cancelled; it stands down
   * when this process is gone (`last-resort-exit.ts`).
   */
  armLastResort: (withinMs: number) => void
  log: (message: string, error?: unknown) => void
  /** Injected so a test owns the clock. */
  now: () => number
}

/**
 * How long a repeat quit, or a database close, may take before forced exit. A normal teardown takes
 * 1-2 s; this leaves room for it while keeping SIGTERM effective. Longer than the wait for a frozen
 * window's drafts (`drafts-file.ts`), so the database still closes in order after it.
 */
const IMPATIENT_EXIT_MS = 30_000

/**
 * How long Electron's own shutdown may take after ours is done; it can hang on its own. Every step
 * of ours has finished by then, so only Chromium's caches are at stake. A quit to process gone
 * measured about half a second.
 */
export const ELECTRON_EXIT_GRACE_MS = 2_000

/** A shutdown slower than this is logged as a warning. */
const SLOW_TEARDOWN_MS = 3_000

export interface AppLifetime {
  /** Save and finish normal teardown while keeping the process available for the update's quit. */
  prepareForQuit(): Promise<void>
  /**
   * Defers every quit until the teardown is done, including repeats: only the quit this module
   * issues goes through. A repeated press starts the {@link IMPATIENT_EXIT_MS} clock.
   */
  beforeQuit(event: { preventDefault(): void }): void
  /** Logs Electron's late quit phases, to tell a slow quit of ours from one of the engine's. */
  noteQuitPhase(phase: string): void
  /** On darwin the app lives on with no windows; elsewhere it quits, through {@link beforeQuit}. */
  windowAllClosed(platform: string): void
  /**
   * A POSIX quit signal. The first quits; repeats are absorbed, and the first repeat starts {@link
   * IMPATIENT_EXIT_MS}.
   *
   * Register it from `whenReady`: before that, Chromium's own handler takes the signal, and a
   * second one kills the process in the middle of the teardown.
   */
  quitSignal(signal: string): void
  /** The shutdown in flight, so a test can await it. */
  readonly shuttingDown: Promise<void> | null
}

/**
 * The final `quit()` must leave the `before-quit` callback's microtask drain. Called from there,
 * Electron overwrites its own `is_quitting_` flag with `false` and the app stays open with no
 * windows, forever.
 */
function leaveThisTurn(): Promise<void> {
  return new Promise<void>((resolve) => setImmediate(resolve))
}

export function createAppLifetime(deps: AppLifetimeDeps): AppLifetime {
  let shutdown: Promise<void> | null = null
  let preparation: Promise<void> | null = null
  /**
   * Set just before the quit this module issues itself. `shutdown` only says a teardown has
   * started.
   */
  let readyToExit = false
  let signalled = 0
  /** One deadline shared by database close and a repeat request to quit. */
  let forcedExit: ReturnType<typeof setTimeout> | null = null
  let quitRepeated = false
  let closingDatabase = false
  let quitStartedAt: number | null = null
  /**
   * True while this module calls `quit()`, so the `before-quit` it raises is not counted as someone
   * asking again. The first signal or the last window closing comes through here; the menu, the
   * Dock and Apple Events do not.
   */
  let issuingQuit = false

  const askElectronToQuit = (failure: string): void => {
    issuingQuit = true
    try {
      if (readyToExit && deps.quitAfterShutdown !== undefined) deps.quitAfterShutdown()
      else deps.quit()
    } catch (error) {
      deps.log(failure, error)
    } finally {
      issuingQuit = false
    }
  }

  const armForcedExit = (): void => {
    if (forcedExit !== null) return
    forcedExit = setTimeout(() => {
      deps.log(`BroCrew did not finish shutting down within ${IMPATIENT_EXIT_MS}ms; exiting now`)
      // Exiting joins every worker first, and a worker finishes its SQLite statement, so the
      // outside deadline bounds this exit too.
      try {
        deps.armLastResort(ELECTRON_EXIT_GRACE_MS)
      } catch (error) {
        deps.log('BroCrew could not arm its last-resort exit:', error)
      }
      try {
        deps.exit(1)
      } catch (error) {
        deps.log('BroCrew failed to exit:', error)
      }
    }, IMPATIENT_EXIT_MS)
    // Must not keep the process alive by itself.
    forcedExit.unref?.()
  }

  const clearForcedExit = (): void => {
    if (forcedExit !== null) clearTimeout(forcedExit)
    forcedExit = null
  }

  /** A repeat keeps any deadline already running. */
  const beImpatient = (asked: string): void => {
    if (quitRepeated) return
    quitRepeated = true
    deps.log(
      `BroCrew was asked to quit again (${asked}) while shutting down; finishing the teardown, ` +
        `and leaving in ${IMPATIENT_EXIT_MS / 1_000}s regardless`,
    )
    armForcedExit()
  }

  /**
   * The shutdown steps in their order: no new work, sessions, drafts, imports in flight, database,
   * commands. On a quit a failing step is logged and the rest still run, except unsaved drafts,
   * which keep the app open. An update's preparation stops at the first failure, except a failing
   * command cleanup, which is only logged. Commands end only once the database has closed.
   */
  const runShutdown = async (stopOnFailure: boolean): Promise<void> => {
    const spent: string[] = []
    let databaseClosed = false
    const keepUnsentDrafts = deps.keepUnsentDrafts
    for (const [what, run] of [
      ...(deps.recordOpenSessions === undefined
        ? []
        : ([['record open sessions', deps.recordOpenSessions]] as const)),
      ['stop archive work', deps.stopArchiveWork],
      ['close its sessions', () => deps.closeAllSessions(stopOnFailure ? 'relaunch' : 'quit')],
      ...(keepUnsentDrafts === undefined
        ? []
        : ([['keep its unsent drafts', keepUnsentDrafts]] as const)),
      ['drain its archive work', deps.drainArchiveWork],
      ['close its database', deps.closeDatabase],
      ...(deps.stopCommands === undefined
        ? []
        : ([['end its commands', deps.stopCommands]] as const)),
    ] as const) {
      if (run === deps.stopCommands && !databaseClosed) continue
      const began = deps.now()
      const closesDatabase = run === deps.closeDatabase
      if (closesDatabase) {
        closingDatabase = true
        if (shutdown !== null) armForcedExit()
      }
      try {
        const done = run()
        // A repeated quit's clock starts afresh here, so it cannot cut off the wait for the last
        // drafts. That wait's own clock must already run when the call returns: nothing may be
        // awaited before it.
        if (run === keepUnsentDrafts && forcedExit !== null) {
          clearForcedExit()
          armForcedExit()
        }
        await done
        if (closesDatabase) databaseClosed = true
      } catch (error) {
        deps.log(`BroCrew failed to ${what}:`, error)
        if ((stopOnFailure && run !== deps.stopCommands) || run === keepUnsentDrafts) throw error
      } finally {
        if (closesDatabase) {
          closingDatabase = false
          if (!quitRepeated) clearForcedExit()
        }
      }
      // A failed step still reports its time.
      spent.push(`${what} ${String(deps.now() - began)}ms`)
    }
    const finishedAt = deps.now()
    const total = finishedAt - (quitStartedAt ?? finishedAt)
    const report = `BroCrew shut down in ${String(total)}ms — ${spent.join(' · ')}`
    // Logged on every quit, so a slow one can be compared with a normal one.
    deps.log(
      total > SLOW_TEARDOWN_MS
        ? `${report} ⚠️ that is over ${String(SLOW_TEARDOWN_MS)}ms; if no step above accounts for ` +
            `it, the time went somewhere this report cannot see`
        : report,
    )
  }

  const prepareForQuit = (stopOnFailure = true): Promise<void> => {
    if (stopOnFailure && shutdown !== null)
      return Promise.reject(new Error('This workspace already started quitting'))
    if (preparation !== null) return preparation
    quitStartedAt = deps.now()
    try {
      deps.announceClosing()
    } catch (error) {
      deps.log('BroCrew could not tell its windows it is closing:', error)
    }
    preparation = runShutdown(stopOnFailure).catch((error: unknown) => {
      preparation = null
      throw error
    })
    return preparation
  }

  return {
    prepareForQuit,
    beforeQuit(event): void {
      if (readyToExit) return
      // Any other quit is deferred; the internal one below follows.
      event.preventDefault()
      if (deps.holdQuit?.()) return
      if (shutdown) {
        if (!issuingQuit) beImpatient('a quit gesture')
        return
      }
      // Before any `await`, so the window is told while it can still show it.
      shutdown = prepareForQuit(false)
        .then(leaveThisTurn)
        .then(() => {
          // Before the call: `app.quit()` raises `before-quit` synchronously.
          readyToExit = true
          // Armed first: after `quit()` no JavaScript runs.
          try {
            deps.armLastResort(ELECTRON_EXIT_GRACE_MS)
          } catch (error) {
            deps.log('BroCrew could not arm its last-resort exit:', error)
          }
          askElectronToQuit('BroCrew failed to quit:')
        })
        .catch((error: unknown) => {
          clearForcedExit()
          quitRepeated = false
          shutdown = null
          deps.log('BroCrew is staying open because its unsent drafts were not saved')
          deps.quitGivenUp?.(error)
        })
      // An update can already be preparing the same close when Electron asks to quit.
      if (closingDatabase) armForcedExit()
    },

    noteQuitPhase(phase): void {
      // With no quit of ours to measure from, the line says so.
      const at =
        quitStartedAt === null
          ? 'without a quit this module started'
          : `at +${String(deps.now() - quitStartedAt)}ms`
      deps.log(`BroCrew reached Electron's ${phase} ${at}`)
    },

    windowAllClosed(platform): void {
      if (platform !== 'darwin') askElectronToQuit('BroCrew failed to quit on the last window:')
    },

    quitSignal(signal): void {
      signalled += 1
      if (signalled === 1) {
        // Chromium's handler no longer makes this call once JavaScript owns the signal.
        askElectronToQuit(`BroCrew failed to quit on ${signal}:`)
        return
      }
      beImpatient(signal)
    },

    get shuttingDown(): Promise<void> | null {
      return shutdown
    },
  }
}
