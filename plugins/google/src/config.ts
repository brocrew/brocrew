import path from 'node:path'
import { configLocation, privateDirectory, readTokenPair } from '../../shared/config.js'
import { privateFolder } from '../../shared/private-paths.js'

export { ConfigError } from '../../shared/config.js'
export interface GoogleConfig {
  port: number
  home: string
  /** What gmail_download_attachment and drive_download save. */
  downloads: string
  token: string
  adminToken: string
}

export function loadConfig(env: Record<string, string | undefined>): GoogleConfig {
  const { home, authPath, port } = configLocation(env, 'BROCREW_GOOGLE', { readPortFirst: true })
  privateDirectory(home)
  const pair = readTokenPair(authPath, { requireRegularFile: false })
  const downloads = path.join(home, 'downloads')
  privateFolder(home, downloads, true)
  privateDirectory(downloads)
  return { port, home, downloads, ...pair }
}
