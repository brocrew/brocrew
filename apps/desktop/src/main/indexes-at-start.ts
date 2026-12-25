import { spawn } from 'node:child_process'
import { app } from 'electron'
import { ELECTRON_EXIT_GRACE_MS } from './app-lifetime'
import { armLastResortExit } from './last-resort-exit'

/** Ends this process within `withinMs` if it is still running then, from a closer of its own. */
export function armTheLastResort(withinMs: number): void {
  armLastResortExit(
    {
      spawn,
      now: () => Date.now(),
      execPath: process.execPath,
      pid: process.pid,
      env: process.env,
    },
    withinMs,
  )
}

/**
 * The routing indexes build on the storage worker after the migrations and hold SQLite's write
 * lock until they finish, so nothing on main writes before the open ends; meanwhile the recovery
 * window says the data is updating. Exiting joins every worker, and one inside the build would hold
 * the exit until it finished, so an exit during the build arms the closer first.
 */
export function indexesAtStart(
  updating: () => void,
  settled: () => void,
): { began(): void; ended(): void; exit(code: number): void } {
  let building = false
  return {
    began() {
      building = true
      updating()
    },
    ended() {
      building = false
      settled()
    },
    exit(code) {
      if (building) {
        try {
          armTheLastResort(ELECTRON_EXIT_GRACE_MS)
        } catch (error) {
          console.error('BroCrew could not arm its last-resort exit:', error)
        }
      }
      app.exit(code)
    },
  }
}
