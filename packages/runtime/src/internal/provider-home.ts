import {
  type BigIntStats,
  type Stats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { hostname } from 'node:os'
import { dirname, resolve, sep } from 'node:path'

/** Bound the wait for the per-home provisioning lock, then fail rather than hang. */
const LOCK_TIMEOUT_MS = 10_000
const LOCK_POLL_MS = 25

/**
 * A lockfile with no readable owner older than this is treated as abandoned: a live holder stamps it
 * within microseconds of making it.
 */
const LOCK_UNSTAMPED_GRACE_MS = 2_000

/** Who holds a lockfile, as it wrote itself down. `null` when the file says nothing readable. */
interface LockOwner {
  readonly host: string
  readonly pid: number
}

/** `<hostname>\n<pid>\n<iso>` — the same decidable shape Chromium's `SingletonLock` symlink carries. */
function ownerStamp(): string {
  return `${hostname()}\n${process.pid}\n${new Date().toISOString()}\n`
}

function ownerOf(text: string): LockOwner | null {
  const [host, pid] = text.split('\n')
  const numeric = Number(pid)
  if (!host || !Number.isInteger(numeric) || numeric <= 0) return null
  return { host, pid: numeric }
}

function lockText(lockPath: string): string {
  try {
    return readFileSync(lockPath, 'utf8')
  } catch {
    return '' // unreadable or gone: judged by age like any unstamped lock
  }
}

/**
 * Is the process that stamped this lockfile gone? A live pid on this host holds it; a pid on another
 * host cannot be judged, so the caller keeps waiting; an unstamped file is judged by its age.
 * `process.kill(pid, 0)` cannot tell a reused pid from ours, which errs towards waiting.
 */
function ownerIsGone(lockPath: string, owner: LockOwner | null): boolean {
  if (owner === null) {
    const stat = lstatOrNull(lockPath)
    return stat !== null && Date.now() - stat.mtimeMs > LOCK_UNSTAMPED_GRACE_MS
  }
  if (owner.host !== hostname()) return false
  if (owner.pid === process.pid) return false // our own hold; wait, do not break
  try {
    process.kill(owner.pid, 0)
    return false
  } catch (error) {
    // EPERM means a process with that pid exists and belongs to somebody else — alive, so wait.
    return errno(error) !== 'EPERM'
  }
}

function removed(path: string): boolean {
  try {
    unlinkSync(path)
    return true
  } catch {
    return false
  }
}

/** `lstat` or null (path missing) — never throws for a missing path. */
function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

/** `stat` (it follows a link) or null. */
function statOrNull(path: string): Stats | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/**
 * A file's identity on its disk: the device and the number there, as exact integers. Never JavaScript
 * numbers: on Windows a file number is 64 bits wide and two files can round to the same value.
 */
export interface FileIdentity {
  readonly dev: bigint
  readonly ino: bigint
}

/** Whether two looks found the same file. */
export function isTheSameFile(one: FileIdentity, other: FileIdentity): boolean {
  return one.dev === other.dev && one.ino === other.ino
}

/** `lstat` with exact numbers, or null when nothing is at `path`. */
export function exactLstatOrNull(path: string): BigIntStats | null {
  try {
    return lstatSync(path, { bigint: true })
  } catch {
    return null
  }
}

/** `fstat` with exact numbers, or null. */
function exactFstatOrNull(fd: number): BigIntStats | null {
  try {
    return fstatSync(fd, { bigint: true })
  } catch {
    return null
  }
}

/**
 * Whether `path`, looked at again, is the regular file the descriptor `fd` holds, and not a link.
 * Windows has no `O_NOFOLLOW`: an open there follows a link put at the path, so a read that must not
 * follow one asks this once the file is open.
 */
export function isStillTheFileOpened(path: string, fd: number): boolean {
  const now = exactLstatOrNull(path)
  const opened = exactFstatOrNull(fd)
  return now !== null && opened !== null && now.isFile() && isTheSameFile(now, opened)
}

/**
 * Opens `path` to read with `flags`, never through a link at its name, as `O_NOFOLLOW` does on
 * macOS and Linux, where that is the whole of it. Where there is no `O_NOFOLLOW` (Windows), the open
 * follows a link; there the name, looked at once the file is open, must still be the regular file
 * opened ({@link isStillTheFileOpened}), or the file is closed unread, as `ELOOP`.
 */
export function openNotThroughALink(path: string, flags: number): number {
  const noFollow = constants.O_NOFOLLOW as number | undefined
  if (noFollow !== undefined) return openSync(path, flags | noFollow)
  const fd = openSync(path, flags)
  if (isStillTheFileOpened(path, fd)) return fd
  closeQuietly(fd)
  const error = new Error(`ELOOP: ${path} is a link, so it was not read`)
  throw Object.assign(error, { code: 'ELOOP', path, syscall: 'open' })
}

/**
 * Makes `path` a new file and opens it to write, refusing anything already at the name, a link
 * included, as `O_CREAT | O_EXCL` does on macOS and Linux.
 *
 * Where there is no `O_NOFOLLOW` (Windows), an exclusive create follows a link left at the name
 * and makes the file wherever it points. There, anything already at the name is refused first, as
 * `EEXIST`; and once the file is open, it must be the only name of the file opened
 * ({@link isTheOnlyNameOf}), or it is closed before a byte is written, as `ELOOP`. A link put there
 * in that moment leaves an empty file where it points.
 */
export function createFreshFile(path: string, mode = 0o600): number {
  const flags = constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY
  const noFollow = constants.O_NOFOLLOW as number | undefined
  if (noFollow !== undefined) return openSync(path, flags | noFollow, mode)
  if (exactLstatOrNull(path) !== null) throw notMade('EEXIST', path)
  const fd = openSync(path, flags, mode)
  if (isTheOnlyNameOf(path, fd)) return fd
  closeQuietly(fd)
  throw notMade('ELOOP', path)
}

/**
 * Whether `path` is the one name of the regular file `fd` holds: the name is looked at, then the
 * file is asked how many names it has, then the name is looked at again. A link put at the name
 * and traded for a second name of the file it made (a hard link) is the same file at the name, but
 * a file of two names. Taking one of its names away and giving it back between the looks would
 * pass; these are three looks, not one.
 */
function isTheOnlyNameOf(path: string, fd: number): boolean {
  const before = exactLstatOrNull(path)
  const opened = exactFstatOrNull(fd)
  const after = exactLstatOrNull(path)
  return (
    before !== null &&
    opened !== null &&
    after !== null &&
    before.isFile() &&
    after.isFile() &&
    opened.nlink === 1n &&
    isTheSameFile(before, opened) &&
    isTheSameFile(after, opened)
  )
}

function notMade(code: 'EEXIST' | 'ELOOP', path: string): NodeJS.ErrnoException {
  const why = code === 'EEXIST' ? 'something is already at' : 'a link was put at'
  return Object.assign(new Error(`${code}: ${why} ${path}, so nothing was written there`), {
    code,
    path,
    syscall: 'open',
  })
}

function closeQuietly(fd: number): void {
  try {
    closeSync(fd)
  } catch {
    // the descriptor is going out of scope either way
  }
}

function errno(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

/**
 * Refuse a provider home outside the managed root, so a wrong path can never put a profile's files,
 * or a sign-in copy, into a folder of the person's own such as `~/.codex`.
 */
export function requireUnderManagedRoot(managedRoot: string, providerHome: string): void {
  const root = resolve(managedRoot)
  const home = resolve(providerHome)
  if (home !== root && !home.startsWith(root + sep)) {
    throw new Error(`providerHome ${home} is not under the managed root ${root}`)
  }
}

/**
 * Wait `ms` without blocking the thread. Not `unref`'d: a provisioning in flight must keep the
 * process alive.
 */
function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/**
 * Run `fn` holding an exclusive cross-process lock for `providerHome`: an `O_EXCL` sidecar
 * `<home>.lock` stamped with `<host>\n<pid>\n<iso>`. The wait is bounded and asynchronous, so it does
 * not block the Electron main thread; the lock is released in `finally`.
 *
 *  - A lock whose owner is gone (dead pid on this host, or unstamped and past the grace period) is
 *    removed rather than honoured, so a crash cannot leave a home locked for good.
 *  - Do not nest: an inner acquisition will not break our own pid's lock and times out.
 *  - While a contended provision waits, a profile directory can exist before its provider leaf does.
 */
export async function withProviderHomeLock<T>(
  providerHome: string,
  fn: () => T | Promise<T>,
  opts: { timeoutMs?: number; pollMs?: number } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? LOCK_TIMEOUT_MS
  const pollMs = opts.pollMs ?? LOCK_POLL_MS
  const home = resolve(providerHome)
  const lockPath = `${home}.lock`
  // The lock's parent must exist for the lockfile; in the real flows the caller already made it.
  mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 })

  const start = Date.now()
  let fd: number
  for (;;) {
    try {
      fd = openSync(lockPath, 'wx', 0o600)
    } catch (error) {
      if (errno(error) !== 'EEXIST') throw error
      const owner = ownerOf(lockText(lockPath))
      if (ownerIsGone(lockPath, owner) && removed(lockPath)) continue
      if (Date.now() - start > timeoutMs) {
        const held =
          owner === null
            ? 'the lockfile names no owner'
            : `held by pid ${owner.pid} on ${owner.host}`
        throw new Error(`timed out acquiring provisioning lock for ${home} (${held})`, {
          cause: error,
        })
      }
      await delay(pollMs)
      continue
    }
    try {
      writeSync(fd, ownerStamp())
    } catch {
      // an unstamped lock is decided by age instead — see LOCK_UNSTAMPED_GRACE_MS
    }
    break
  }
  try {
    // Awaited so a body returning a promise stays under the lock until it settles.
    return await fn()
  } finally {
    closeQuietly(fd)
    removed(lockPath)
  }
}

/**
 * Ensure the app-owned provider home exists as a directory under `managedRoot`: it refuses a path
 * outside the root and anything but a directory at the home path, and leaves an existing
 * directory's permissions unchanged. The leaf is made under the per-home lock.
 *
 * Deriving the `<userData>/provider-homes/default/<profile>/…` path is the caller's job; this accepts
 * an absolute `providerHome`. It never falls back to a personal provider home.
 */
export async function provisionProviderHome(
  managedRoot: string,
  providerHome: string,
): Promise<void> {
  requireUnderManagedRoot(managedRoot, providerHome)
  const home = resolve(providerHome)
  mkdirSync(dirname(home), { recursive: true, mode: 0o700 })
  await withProviderHomeLock(home, () => {
    if (lstatOrNull(home) === null) {
      mkdirSync(home, { mode: 0o700 })
      return
    }
    if (!statOrNull(home)?.isDirectory()) {
      throw new Error(`providerHome exists but is not a directory: ${home}`)
    }
  })
}
