import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'
import { assertPortNotShared } from './smoke-target.mjs'

/**
 * The app step 82 drives when it is already open: a test app on the lane, never a real workspace.
 * Its data folder must be inside the lane's test root once links are resolved, it must hold the
 * database the step reads, and the port must be neither the shared one nor the person's own. The
 * step still checks that the process listening there runs from `ownerRoot`. The run never stops
 * this app: whoever opened it closes it.
 */
export function attachedLaneApp({ port, userDataDir, laneRoot }) {
  assertPortNotShared(port)
  if (!userDataDir) {
    throw new Error(
      'step 82 attaches to an open app only when BROBOT_ATTACH_USER_DATA names its data folder',
    )
  }
  let folder
  let root
  try {
    folder = realpathSync(userDataDir)
    root = realpathSync(laneRoot)
  } catch (error) {
    throw new Error(
      `the attached app's data folder or the lane root cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  if (!folder.startsWith(`${root}${sep}`)) {
    throw new Error(
      `the attached app's data folder ${folder} is outside the lane ${root}; step 82 drives only a lane test app`,
    )
  }
  if (!existsSync(join(folder, 'brobot2.sqlite'))) {
    throw new Error(`${folder} holds no brobot2.sqlite, so it is not the data folder of an app`)
  }
  return Object.freeze({
    attached: true,
    userDataDir: folder,
    ownerRoot: laneRoot,
    electronArgs: Object.freeze([]),
    stop() {},
  })
}

/** The command line of `pid`, or '' when it cannot be read. Read-only. */
function defaultArgsOf(pid) {
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'args='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

/**
 * Throw unless the app listening on the port was started on the data folder this run was told:
 * gestures go to the app on the port and the ledger is read from the folder, so the two must be
 * one workspace. The folder is what the app's own command line says, resolved the same way.
 */
export function assertListenerRunsOn(app, pid, argsOf = defaultArgsOf) {
  const args = argsOf(pid)
  const given = /--user-data-dir=(.*?)(?= --|$)/.exec(args)?.[1]
  if (given === undefined) {
    throw new Error(
      `the app on the port (pid ${pid}) was not started with --user-data-dir, so step 82 cannot prove its data folder is ${app.userDataDir}`,
    )
  }
  let folder
  try {
    folder = realpathSync(given)
  } catch (error) {
    throw new Error(`the app on the port runs on ${given}, which cannot be read`, { cause: error })
  }
  if (folder !== app.userDataDir) {
    throw new Error(
      `the app on the port runs on ${folder}, not on ${app.userDataDir}; step 82 reads the ledger of the folder it was told`,
    )
  }
}
