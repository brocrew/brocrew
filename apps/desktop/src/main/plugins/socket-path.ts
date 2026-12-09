import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

/** The longest socket file path accepted; macOS allows 103 bytes. */
export const SOCKET_PATH_BYTES = 100

const fits = (path: string) => Buffer.byteLength(path) <= SOCKET_PATH_BYTES
const underRoot = (root: string) => [
  join(root, 'supervisor', 'owner.sock'),
  join(root, 'person-control', 'person.sock'),
]

const MACOS_TEMP_FOLDER = /^(\/private)?\/var\/folders\/[^/]+\/[^/]+\/T$/

/**
 * Only TMPDIR in macOS's own layout counts, and only if its sibling cache folder C is a directory.
 */
function cacheBesideTemp(): string | undefined {
  const temp = tmpdir().replace(/\/$/, '')
  if (!MACOS_TEMP_FOLDER.test(temp)) return undefined
  const folder = join(dirname(temp), 'C')
  try {
    return statSync(folder).isDirectory() ? folder : undefined
  } catch {
    return undefined
  }
}

/* Looked up once per process; a failed or timed-out lookup is cached too. */
let userCache: { folder: string | undefined } | undefined
/** Short, and not purged by age the way T is. With no answer, sockets stay under the root. */
function darwinUserCache(): string | undefined {
  // /private/var and /var are one folder; the short spelling keeps the socket paths within the limit.
  userCache ??= { folder: (cacheBesideTemp() ?? askMacOs())?.replace(/^\/private(?=\/var\/)/, '') }
  return userCache.folder
}
function askMacOs(): string | undefined {
  try {
    const folder = execFileSync('/usr/bin/getconf', ['DARWIN_USER_CACHE_DIR'], {
      encoding: 'utf8',
      timeout: 1000,
    }).trim()
    return isAbsolute(folder) ? folder : undefined
  } catch {
    return undefined
  }
}

export function pluginSocketsPlaceable(
  root: string,
  platform: NodeJS.Platform = process.platform,
  cache: () => string | undefined = darwinUserCache,
): boolean {
  return underRoot(root).every(fits) || (platform === 'darwin' && cache() !== undefined)
}

/**
 * Under the root when that path fits. The app and the plugin service each compute it rather than
 * pass it.
 */
export function pluginSocketPath(
  root: string,
  folder: 'supervisor' | 'person-control',
  name: 'owner.sock' | 'person.sock',
  platform: NodeJS.Platform = process.platform,
  cache: () => string | undefined = darwinUserCache,
): string {
  const usual = join(root, folder, name)
  const short = platform === 'darwin' && !fits(usual) ? cache() : undefined
  if (!short) return usual
  const id = createHash('sha256').update(root).digest('hex').slice(0, 16)
  return join(short, `brocrew-plugins-${id}`, name)
}

/**
 * Only the cache-folder socket directory; folders under the root come from SupervisorStorage /
 * privateChild.
 */
export function ensureSocketFolder(root: string, socket: string): void {
  const folder = dirname(socket)
  if (dirname(folder) === root) return
  try {
    mkdirSync(folder, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}
