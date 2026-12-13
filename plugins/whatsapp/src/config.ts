import path from 'node:path'
import { privateFolder } from './privatePaths.js'
import { configLocation, privateDirectory, readTokenPair } from '../../shared/config.js'
export { ConfigError, privateDirectory } from '../../shared/config.js'
export interface WhatsAppConfig {
  port: number
  home: string
  authPath: string
  /** Files an agent puts here can be sent to a group. */
  files: string
  /** Media get_media saves. */
  downloads: string
  /** The bridge's WhatsApp session and message store. Only the bridge opens it. */
  bridgeData: string
  /** The bridge's working copies of files it uploads. */
  scratch: string
  /** The bridge program, copied here so it can run. */
  bin: string
  token: string
  adminToken: string
}

export function loadConfig(env: Record<string, string | undefined>): WhatsAppConfig {
  const { home, authPath, port } = configLocation(
    env.BROCREW_WHATSAPP_DATA,
    env.BROCREW_WHATSAPP_AUTH,
    env.BROCREW_WHATSAPP_PORT,
  )
  privateDirectory(home)
  const pair = readTokenPair(authPath)
  const folders = {
    files: path.join(home, 'files'),
    downloads: path.join(home, 'downloads'),
    bridgeData: path.join(home, 'bridge'),
    scratch: path.join(home, 'scratch'),
    bin: path.join(home, 'bin'),
  }
  for (const dir of Object.values(folders)) {
    privateFolder(home, dir, true)
    privateDirectory(dir)
  }
  return {
    port,
    home,
    authPath,
    ...folders,
    token: pair.token,
    adminToken: pair.adminToken,
  }
}
