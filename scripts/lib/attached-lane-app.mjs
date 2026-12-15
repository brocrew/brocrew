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
