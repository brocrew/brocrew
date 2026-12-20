import { configLocation, privateDirectory, readTokenPair } from '../../shared/config.js'

export function loadConfig(env: NodeJS.ProcessEnv) {
  const { home, port, authPath } = configLocation(env, 'BROCREW_ELEVENLABS')
  privateDirectory(home)
  return { home, port, ...readTokenPair(authPath, { requireRegularFile: false }) }
}
