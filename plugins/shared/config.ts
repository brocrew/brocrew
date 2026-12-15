import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export class ConfigError extends Error {}
const unavailable = () => new ConfigError('Plugin unavailable. Try again.')

export function configLocation(
  env: Record<string, string | undefined>,
  prefix: string,
  { readPortFirst = false } = {},
) {
  const home = env[prefix + '_DATA']
  const authPath = env[prefix + '_AUTH']
  const readPort = () => Number(env[prefix + '_PORT'] ?? '0')
  const earlyPort = readPortFirst ? readPort() : undefined
  if (!home || !path.isAbsolute(home) || !authPath || !path.isAbsolute(authPath))
    throw unavailable()
  const port = earlyPort ?? readPort()
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw unavailable()
  return { home, authPath, port }
}

export function privateDirectory(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw unavailable()
}

export function readTokenPair(authPath: string, { requireRegularFile = true } = {}) {
  let auth: unknown
  try {
    const stat = lstatSync(authPath)
    if ((requireRegularFile && !stat.isFile()) || stat.size > 16384) throw new Error()
    auth = JSON.parse(readFileSync(authPath, 'utf8'))
  } catch {
    throw unavailable()
  }
  const pair = auth as { mcpToken?: unknown; adminToken?: unknown } | null
  const valid = (v: unknown): v is string =>
    typeof v === 'string' && /^[\x21-\x7e]{32,4096}$/.test(v)
  if (!valid(pair?.mcpToken) || !valid(pair?.adminToken) || pair.mcpToken === pair.adminToken)
    throw unavailable()
  return { token: pair.mcpToken, adminToken: pair.adminToken }
}
