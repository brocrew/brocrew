import path from 'node:path'
import { configLocation, privateDirectory, readTokenPair } from '../../shared/config.js'
import { privateFolder } from '../../shared/private-paths.js'

export function loadConfig(env: NodeJS.ProcessEnv) {
  const { home, port, authPath } = configLocation(env, 'BROCREW_PRIVATE_SPEECH')
  privateDirectory(home)
  const folders = {
    /** The engine's program, copied here so it can run. */
    bin: path.join(home, 'bin'),
    /** Sound on its way through the converter. */
    scratch: path.join(home, 'scratch'),
  }
  for (const folder of Object.values(folders)) privateFolder(home, folder, true)
  return { home, port, ...folders, ...readTokenPair(authPath) }
}
