import fs from 'node:fs'

/** The waits between tries of the removal: about 3.6 seconds in all, as the blocking retry had. */
const WAITS_MS = [100, 200, 300, 400, 500, 500, 600, 1000]

/**
 * Removes a test's temporary folder after its Chrome has closed. On Windows a scanner or a Chrome
 * process still leaving can hold a file for a moment, and a refused removal is tried again, waiting
 * with timers so this process keeps handling events (the blocking retry of `rmSync` did not). A
 * folder still held after the last try is told to the log and left in the system's temporary folder
 * for the system to clear: it is not what the test checks.
 */
export async function removeTempHome(
  home: string,
  remove: (path: string) => void = (path) => fs.rmSync(path, { recursive: true, force: true }),
  log: (line: string) => void = (line) => console.error(line),
): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      remove(home)
      return
    } catch (error) {
      const wait = WAITS_MS[tries]
      if (wait === undefined) {
        log(`The temporary folder ${home} stayed held and was left in place: ${String(error)}`)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
}

/** Removes each folder in turn. */
export async function removeTempHomes(homes: readonly string[]): Promise<void> {
  for (const home of homes) await removeTempHome(home)
}
