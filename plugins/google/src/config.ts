import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { privateFolder } from '../../shared/private-paths.js'

export class ConfigError extends Error {}
export interface GoogleConfig {
  port: number
  home: string
  /** What gmail_download_attachment and drive_download save. */
  downloads: string
  token: string
  adminToken: string
}

const unavailable = () => new ConfigError('Plugin unavailable. Try again.')
const tokenLike = (v: unknown): v is string =>
  typeof v === 'string' && /^[\x21-\x7e]{32,4096}$/.test(v)

function privateDirectory(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw unavailable()
}

export function loadConfig(env: Record<string, string | undefined>): GoogleConfig {
  const home = env.BROCREW_GOOGLE_DATA
  const authPath = env.BROCREW_GOOGLE_AUTH
  const port = Number(env.BROCREW_GOOGLE_PORT ?? '0')
  if (!home || !path.isAbsolute(home) || !authPath || !path.isAbsolute(authPath))
    throw unavailable()
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw unavailable()
  privateDirectory(home)
  let auth: { mcpToken?: unknown; adminToken?: unknown } | null
  try {
    if (lstatSync(authPath).size > 16384) throw new Error()
    auth = JSON.parse(readFileSync(authPath, 'utf8'))
  } catch {
    throw unavailable()
  }
  if (
    !tokenLike(auth?.mcpToken) ||
    !tokenLike(auth.adminToken) ||
    auth.mcpToken === auth.adminToken
  )
    throw unavailable()
  const downloads = path.join(home, 'downloads')
  privateFolder(home, downloads, true)
  privateDirectory(downloads)
  return { port, home, downloads, token: auth.mcpToken, adminToken: auth.adminToken }
}
