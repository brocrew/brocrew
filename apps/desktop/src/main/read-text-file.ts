import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { isAbsolute } from 'node:path'

/** What a successful read yields. `bytes` is the file's real size, so a cut can say what it left. */
export interface TextFile {
  text: string
  /** True when the file was longer than the caller's ceiling and `text` is the head of it. */
  truncated: boolean
  bytes: number
}

export type ReadRefusal = 'gone' | 'not-readable' | 'unreadable'

/**
 * Resolved separately so callers can use the real path, for example to find a sidecar
 * beside it. Tagged so that a failure word cannot pass for a path: `string | ReadRefusal`
 * collapses to `string`.
 */
export type RealPath = { ok: true; path: string } | { ok: false; reason: ReadRefusal }

export function realPathOf(path: string): RealPath {
  // realpath throws on a NUL, which would read as 'gone'.
  if (path.includes('\0')) return { ok: false, reason: 'not-readable' }
  if (!isAbsolute(path)) return { ok: false, reason: 'not-readable' }
  try {
    return { ok: true, path: realpathSync.native(path) }
  } catch {
    return { ok: false, reason: 'gone' }
  }
}

/**
 * Classify by what is at the path, since platforms report a socket with different error codes.
 * Apart from a link loop (ELOOP): a regular file is 'unreadable', any other kind
 * 'not-readable', and a path that cannot be stat'ed 'gone'.
 */
function whyItDidNotOpen(realPath: string, error: unknown): ReadRefusal {
  try {
    if ((error as { code?: unknown }).code === 'ELOOP')
      return lstatSync(realPath).isDirectory() ? 'not-readable' : 'gone'
    return statSync(realPath).isFile() ? 'unreadable' : 'not-readable'
  } catch {
    return 'gone'
  }
}

/**
 * O_NONBLOCK keeps a fifo with no writer from hanging the open before the file-kind check.
 * Checking and reading one descriptor keeps a rename from swapping the file. A NUL anywhere
 * in the bytes read makes it 'not-readable'; otherwise it is decoded as UTF-8.
 */
export function readTextFile(realPath: string, max: number): TextFile | ReadRefusal {
  let fd: number
  try {
    fd = openSync(realPath, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch (error) {
    return whyItDidNotOpen(realPath, error)
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) return 'not-readable'
    const bytes = stat.size
    const take = Math.min(bytes, max)
    const buffer = Buffer.allocUnsafe(take)
    let filled = 0
    // A short read can leave more bytes available; keep reading until the requested head or EOF.
    while (filled < take) {
      const got = readSync(fd, buffer, filled, take - filled, filled)
      if (got <= 0) break
      filled += got
    }
    const head = buffer.subarray(0, filled)
    if (head.includes(0)) return 'not-readable'
    return { text: head.toString('utf8'), truncated: bytes > take, bytes }
  } catch {
    return 'unreadable'
  } finally {
    closeSync(fd)
  }
}
