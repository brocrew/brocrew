import { closeSync, fstatSync, openSync, readSync, statfsSync } from 'node:fs'

/** A pull of lines from a file, and where to carry on from. */
export interface LineChunk {
  lines: string[]
  /** Byte offset just past the last line returned — the `from` of the next pull. */
  offset: number
  /** True once the file has been read to its end. */
  done: boolean
  /**
   * **The last line came with no newline after it** (070, from 068 finding 3).
   *
   * Only ever true alongside {@link done} — a mid-file pull always cuts on a newline. It is the one
   * fact that distinguishes *"this file ends here"* from *"this file has not finished being written"*,
   * and the two are indistinguishable from the bytes alone: a JSONL writer appends the object and
   * then the newline, so a reader that arrives between the two sees a truncated object that looks
   * exactly like a final line.
   *
   * A derive leaves it unread (`deriveLedger`), so a ledger never records half a record.
   */
  partial: boolean
  /**
   * Which version of the file this pull read: its inode, size and modification time, taken from the
   * descriptor that was read. Two pulls of one import that disagree read two versions of the file.
   */
  version?: string
}

/**
 * Read AT MOST `maxLines` starting at a byte offset (046), so a caller can yield to the event loop
 * between pulls: over a 1.53 GB rollout a single synchronous read is a multi-minute freeze of the
 * process that paints the window.
 *
 * EVERY line is emitted, blank ones included, minus the empty piece a trailing newline leaves
 * behind: `"a\nb\n"` and `"a\nb"` both give `["a", "b"]`, and `"a\n\nb\n"` gives `["a", "", "b"]`.
 * That rule is what makes `frames.join('\n') + '\n'` give the file back byte for byte. The offset is
 * counted in BYTES of the file, never of the decoded text, so it is exact whatever the bytes are, and
 * a multi-byte character is only ever decoded whole, inside its own line.
 */
export function readLines(path: string, from: number, maxLines: number): LineChunk {
  // A pull of nothing would return `{lines: [], done: false}` forever, and every caller here loops
  // until `done`. Refused loudly rather than hanging.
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

      // The bytes are split and counted as bytes, and only each finished line is decoded, so the
      // offset is where the next line starts in the file whatever the bytes are: a damaged byte
      // decodes to a three-byte replacement character, and its length is never the file's.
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
        // A final line with no newline after it is still a line — and consumed one byte less. It is
        // also the only line this function cannot vouch for, which is what `partial` says (070).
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
 * Bytes available on the volume holding `path` — for the recovery copy and the launch compaction.
 *
 * `bavail` and not `bfree`: the two differ by the blocks the filesystem reserves for root, and the
 * app runs as the user. On this machine that gap is real — `bfree` agreed with `df` at 175.3 GB
 * while `bavail` reported 169.2 GB — and a floor built on space we cannot actually have is not a
 * floor. The conservative number is the correct one here.
 *
 * `null`, not 0, when the volume cannot be interrogated. Only one of them is a claim about the disk: reporting 0 for a probe that
 * failed would put "0 bytes free" in a log that a person — or a monitor — would read as a full disk.
 */
export function freeBytesOn(path: string): number | null {
  try {
    const stats = statfsSync(path)
    return Number(stats.bavail) * Number(stats.bsize)
  } catch {
    return null
  }
}
