import { closeSync, fstatSync, openSync, readSync, statfsSync } from 'node:fs'

/** A pull of lines from a file, and where to carry on from. */
export interface LineChunk {
  lines: string[]
  /** Byte offset just past the last line returned — the `from` of the next pull. */
  offset: number
  /** True once the file has been read to its end. */
  done: boolean
  /**
   * True when the last returned line had no newline after it (set only on the final pull).
   * Such a line may be a record still being written: deriveLedger abandons the import as
   * 'still-writing'.
   */
  partial: boolean
  /**
   * Which version of the file this pull read: its inode, size and modification time, taken from the
   * descriptor that was read. Two pulls of one import that disagree read two versions of the file.
   */
  version?: string
}

/**
 * Read at most `maxLines` lines starting at byte offset `from`, so callers can yield to the
 * event loop between pulls. Blank lines are kept, and a trailing newline adds no empty
 * line: "a\nb\n" and "a\nb" both give ["a", "b"].
 */
export function readLines(path: string, from: number, maxLines: number): LineChunk {
  // A budget of zero or less would return no lines with done: false, so a caller that loops
  // until done would hang.
  if (maxLines <= 0) throw new Error(`readLines needs a positive line budget, got ${maxLines}`)
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    const version = `${stat.ino}:${stat.size}:${stat.mtimeMs}`
    const lines: string[] = []
    const chunk = Buffer.alloc(64 * 1024)
    let pending = Buffer.alloc(0)
    let position = from
    let consumed = 0

    for (;;) {
      if (lines.length >= maxLines)
        return { lines, offset: from + consumed, done: false, partial: false, version }
      const read = readSync(fd, chunk, 0, chunk.length, position)
      position += read
      const end = read === 0
      // A copy, because `chunk` is reused by the next read.
      if (!end) pending = Buffer.concat([pending, chunk.subarray(0, read)])

      // Split and count raw bytes, and decode only finished lines, so the offset stays a byte
      // position whatever multi-byte or invalid UTF-8 a line holds.
      let start = 0
      for (let at = pending.indexOf(0x0a, start); at !== -1; at = pending.indexOf(0x0a, start)) {
        lines.push(pending.toString('utf8', start, at))
        consumed += at - start + 1 // the '\n' that ended it
        start = at + 1
        if (lines.length >= maxLines) {
          // Everything after the cut is re-read on the next pull; the offset says exactly where.
          return { lines, offset: from + consumed, done: false, partial: false, version }
        }
      }
      pending = pending.subarray(start)

      if (end) {
        // A last line with no newline after it is still returned; `partial` flags it.
        if (pending.length > 0) {
          lines.push(pending.toString('utf8'))
          consumed += pending.length
        }
        return { lines, offset: from + consumed, done: true, partial: pending.length > 0, version }
      }
    }
  } finally {
    closeSync(fd)
  }
}

/**
 * Bytes the user can use on the volume holding `path`: bavail, not bfree, because bfree also
 * counts blocks reserved for root. Returns null when statfs fails, so checkFreeSpace reports
 * that it could not determine the space instead of reporting a full disk.
 */
export function freeBytesOn(path: string): number | null {
  try {
    const stats = statfsSync(path)
    return Number(stats.bavail) * Number(stats.bsize)
  } catch {
    return null
  }
}
