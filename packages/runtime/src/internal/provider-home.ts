import { randomUUID } from 'node:crypto'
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
import { rename } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { retrying } from './briefly-held.ts'

/** Bound the wait for the per-home provisioning lock, then fail rather than hang. */
const LOCK_TIMEOUT_MS = 10_000
const LOCK_POLL_MS = 25

/**
 * An unstamped lockfile older than this counts as abandoned; a live holder stamps it right after
 * creating it.
 */
const LOCK_UNSTAMPED_GRACE_MS = 2_000

interface LockOwner {
  readonly host: string
  readonly pid: number
}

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
 * A pid on another host cannot be checked, so it counts as held.
 * `kill(pid, 0)` cannot tell a reused pid from the owner, which errs towards waiting.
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

async function releaseOwnedLock(path: string): Promise<void> {
  if (process.platform !== 'win32') {
    removed(path)
    return
  }

  // Windows can deny exclusive creation while a delete handle still owns the name. A lock left
  // behind names this process, so the home would stay locked until it ends.
  const released = join(dirname(path), `.provider-lock-${randomUUID()}`)
  try {
    await retrying(() => rename(path, released))
  } catch {
    return
  }
  removed(released)
}

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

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

export function isTheSameFile(one: FileIdentity, other: FileIdentity): boolean {
  return one.dev === other.dev && one.ino === other.ino
}

export function exactLstatOrNull(path: string): BigIntStats | null {
  try {
    return lstatSync(path, { bigint: true })
  } catch {
    return null
  }
}

function exactFstatOrNull(fd: number): BigIntStats | null {
  try {
    return fstatSync(fd, { bigint: true })
  } catch {
    return null
  }
}

/**
 * For opens without O_NOFOLLOW (Windows), which follow a link: checks that the path is still the
 * opened file.
 */
export function isStillTheFileOpened(path: string, fd: number): boolean {
  const now = exactLstatOrNull(path)
  const opened = exactFstatOrNull(fd)
  return now !== null && opened !== null && now.isFile() && isTheSameFile(now, opened)
}

/**
 * Without O_NOFOLLOW (Windows) the open follows a link, so if the path is no longer
 * the opened regular file, the fd is closed and ELOOP thrown.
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
 * Without O_NOFOLLOW (Windows) an exclusive create follows a link at the name, so an existing
 * name throws EEXIST first, and the fd is closed unwritten (ELOOP) unless the name is its only
 * link. A link swapped in between can still leave an empty file where it points.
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
 * nlink === 1 catches a link swapped for a hard link to the new file.
 * The three looks are not atomic: removing and restoring a name between them passes.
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
 * Keeps a wrong path from putting a profile's files or a sign-in copy in the person's own folder,
 * such as `~/.codex`. The check is on the resolved path; links are not followed.
 */
export function requireUnderManagedRoot(managedRoot: string, providerHome: string): void {
  const root = resolve(managedRoot)
  const home = resolve(providerHome)
  if (home !== root && !home.startsWith(root + sep)) {
    throw new Error(`providerHome ${home} is not under the managed root ${root}`)
  }
}

/** Not `unref`'d, so a lock wait keeps the process alive. */
function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/**
 * Cross-process lock: an exclusive-create `<home>.lock` stamped with host and pid.
 * The wait polls asynchronously so the Electron main thread is not blocked.
 * A lock whose owner is gone is removed. Do not nest: our own pid's lock is not broken.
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
    await releaseOwnedLock(lockPath)
  }
}

/**
 * An existing directory, or a link to one, is kept as is, permissions included;
 * anything else at the path throws. The leaf is made under the per-home lock.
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
