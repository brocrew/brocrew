import type { TranscriptEvent } from '../../shared/conversation-events'
import { createHash } from 'node:crypto'
import { mkdirSync, statSync } from 'node:fs'
import { writeAtomically } from '@brobot2/runtime/atomic-write'
import { dirname } from 'node:path'
import type { SessionRef } from '@brobot2/runtime'
import { type Provider, type SessionStatus } from '@brobot2/shared'

import { readLines } from './native-io'
import { providerDefinitions } from '../providers/index'

/**
 * Put a session back out: as the provider's own file, or as one self-contained document (089).
 *
 * This is a copy, not a reconstruction: the provider's file is read line by line and written back
 * — which is why the round trip is byte for byte and not merely equivalent. Nothing here parses a
 * frame or re-serializes one.
 */

/** Everything an export needs to know about a session, read off its row. */
export interface ExportableSession {
  sessionId: string
  sourceSessionIds?: readonly string[]
  provider: Provider
  ref: SessionRef
  cwd: string
  profileId: string | null
  status: SessionStatus
  adoptedAt: number | null
  createdAt: number
  updatedAt: number
}

/**
 * A session as one document: what it is, the provider's own lines, and our normalized ledger.
 *
 * The point of carrying all three is that each answers a different question — the frames are what
 * the provider wrote, the ledger is what we showed, and `meta` says which session they belong to.
 * A bundle depends on no provider home and no database, which is what makes it the thing you can
 * actually send someone.
 */
/**
 * Bundle shapes, oldest first.
 *
 *  - **1** — 089's: ledger entries were `{ ordinal, event }`, with no time.
 *  - **2** — each entry also carries `at` (Slice 2 · 001).
 *
 * A version-1 bundle is still readable: its entries simply do not say when they happened, and the
 * importer fills that in rather than refusing a file it can perfectly well understand.
 */
type BundleVersion = 1 | 2

export interface SessionBundle {
  bundleVersion: BundleVersion
  meta: ExportableSession
  raw: { format: string; frames: string[] }
  /** `at` travels with each entry so a transferred conversation keeps its timeline (v2+). */
  ledger: { ordinal: number; at?: number; event: TranscriptEvent }[]
}

export const BUNDLE_VERSION = 2

/**
 * # Exports are written in windows, not assembled in memory (053)
 *
 * A whole session as one array, and then as ONE STRING — `frames.join('\n')` for a native file,
 * `JSON.stringify(bundle, null, 2)` for a bundle — does not export slowly past ~512 MB, it
 * **throws**: a JavaScript string cannot be longer. Provider files reach 1.5 GB. The writers below
 * pull {@link EXPORT_FRAME_BATCH} rows at a time and append each one, so the resident cost is a
 * batch instead of a session, and no string is ever larger than one row.
 *
 * **The output is byte-identical to what the in-memory version produced**, and that is not asserted
 * here: the export tests keep the in-memory forms and compare against them. An export that changed
 * shape while becoming cheaper would break the round trip 088/089 built, which is the one property
 * this feature has.
 */

/**
 * Rows pulled per window while an export is written. At a typical line size it puts a window at low
 * single-digit megabytes.
 */
export const EXPORT_FRAME_BATCH = 1_000
const EXPORT_LEDGER_BATCH = 1_000

/** One window of rows, keyed by ordinal — the shape both {@link SessionStore} windows already have. */
export type RowWindow<T> = (fromOrdinal: number, limit: number) => T[]

/**
 * A window over something that can be rewritten while it is walked: `stillHeld` says whether what
 * the walk read is still there, as it was read.
 */
export type ExportRows = RowWindow<{ ordinal: number; frame: string }> & {
  stillHeld?(betweenBatches: BetweenBatches): Promise<boolean>
}

/**
 * A provider's file as rows numbered from 0, for a writer that walks it in order. The position in
 * the file is carried between pulls, so each pull reads only its own window; a walk that starts
 * again from 0 starts the file again. `wholeRecordsOnly` leaves out a last line with no newline
 * after it, which may be a record still being written, as a derive leaves it unread.
 *
 * The walk ends at the first pull that reaches the end of the file: what a writer adds after that,
 * the rest of a half-written record included, is not part of it. A file that only grew still holds
 * what was read. One rewritten or replaced between two pulls does not.
 */
export function linesAsRows(path: string, wholeRecordsOnly = false): ExportRows {
  let next = 0
  let offset = 0
  let ended = false
  let versionAtStart = ''
  let read = createHash('sha256')
  let wholeLinesRead = 0
  let halfLineRead: string | undefined
  const rows: ExportRows = (from, limit) => {
    if (from === 0) {
      next = 0
      offset = 0
      ended = false
      versionAtStart = fileVersion(path)
      read = createHash('sha256')
      wholeLinesRead = 0
      halfLineRead = undefined
    } else if (from !== next) {
      throw new Error(`a provider file is read in order: asked for line ${from}, next is ${next}`)
    }
    if (ended) return []
    const chunk = readLines(path, offset, limit)
    const lines = wholeRecordsOnly && chunk.partial ? chunk.lines.slice(0, -1) : chunk.lines
    const whole = chunk.partial ? chunk.lines.slice(0, -1) : chunk.lines
    for (const line of whole) read.update(`${line}\n`)
    wholeLinesRead += whole.length
    if (lines.length > whole.length) halfLineRead = lines.at(-1)
    const taken = lines.map((frame, index) => ({ ordinal: next + index, frame }))
    next += taken.length
    offset = chunk.offset
    ended = chunk.done
    return taken
  }
  rows.stillHeld = async (betweenBatches) => {
    // An untouched file is not read twice.
    if (fileVersion(path) === versionAtStart) return true
    const now = createHash('sha256')
    let at = 0
    for (let left = wholeLinesRead; left > 0;) {
      const chunk = readLines(path, at, Math.min(left, EXPORT_FRAME_BATCH))
      const whole = chunk.partial ? chunk.lines.slice(0, -1) : chunk.lines
      for (const line of whole) now.update(`${line}\n`)
      left -= whole.length
      at = chunk.offset
      if (left > 0) {
        if (chunk.done) return false
        await betweenBatches()
      }
    }
    if (now.digest('hex') !== read.copy().digest('hex')) return false
    // A half line that was exported may since have been finished.
    return halfLineRead === undefined || !!readLines(path, at, 1).lines[0]?.startsWith(halfLineRead)
  }
  return rows
}

function fileVersion(path: string): string {
  const stat = statSync(path)
  return `${stat.ino}:${stat.size}:${stat.mtimeMs}`
}

/**
 * Called between window pulls. The default hands the event loop back, which is what stops a
 * gigabyte-scale export from freezing the window that asked for it.
 *
 * The export needed it the moment 053 made a gigabyte export POSSIBLE: the old whole-string version
 * could not block the window for a minute, because on a session that size it threw before it got
 * started.
 */
export type BetweenBatches = () => Promise<void>

const yieldToLoop: BetweenBatches = () => new Promise((resolve) => setImmediate(resolve))

async function writeStreamed(
  path: string,
  write: (append: (text: string) => Promise<void>) => Promise<void>,
): Promise<string> {
  mkdirSync(dirname(path), { recursive: true })
  await writeAtomically(path, write)
  return path
}

/** The rows an export walked were rewritten before it finished. */
class SourceRewritten extends Error {}

/**
 * Writes an export of one version of its source. One rewritten while it was walked is written again
 * from the start, and nothing of the abandoned attempt is kept.
 */
async function writeOneVersion(
  path: string,
  write: (append: (text: string) => Promise<void>) => Promise<void>,
): Promise<void> {
  for (;;) {
    try {
      await writeStreamed(path, write)
      return
    } catch (error) {
      if (!(error instanceof SourceRewritten)) throw error
    }
  }
}

async function theSourceStillHolds(rows: ExportRows, betweenBatches: BetweenBatches) {
  if ((await rows.stillHeld?.(betweenBatches)) === false) throw new SourceRewritten()
}

export class EmptyNativeTranscript extends Error {
  constructor() {
    super('The source transcript is empty.')
  }
}

/**
 * The provider's own file, reassembled a window at a time.
 *
 * Each frame followed by a newline, which is `frames.join('\n') + '\n'`. A source with no lines is
 * refused before promotion. Returns how many frames went out, so the caller reports what it wrote
 * rather than what it expected to.
 */
export async function writeNativeExport(
  path: string,
  frames: ExportRows,
  batch: number = EXPORT_FRAME_BATCH,
  betweenBatches: BetweenBatches = yieldToLoop,
): Promise<{ path: string; frames: number }> {
  let count = 0
  await writeOneVersion(path, async (append) => {
    count = 0
    for await (const row of eachRow(frames, batch, betweenBatches)) {
      await append(`${row.frame}\n`)
      count += 1
    }
    await theSourceStillHolds(frames, betweenBatches)
    if (count === 0) throw new EmptyNativeTranscript()
  })
  return { path, frames: count }
}

/**
 * A bundle, streamed — and byte-identical to `JSON.stringify(bundle, null, 2) + '\n'`.
 *
 * The indentation is reproduced rather than re-derived: every value that is small (the meta block,
 * one frame, one ledger entry) is handed to `JSON.stringify` itself and then shifted to the depth it
 * sits at, so the escaping and the key order are the platform's and only the layout is ours. What is
 * NOT handed to `JSON.stringify` is the whole document, which is the entire point.
 */
export async function writeBundleExport(
  path: string,
  source: {
    meta: ExportableSession
    format: string
    frames: ExportRows
    ledger: RowWindow<{ ordinal: number; at: number; event: TranscriptEvent }>
    /** The ledger generation its rows are read from, where the store can say. */
    generation?: () => number | undefined
  },
  batches: { frames?: number; ledger?: number; betweenBatches?: BetweenBatches } = {},
): Promise<{ path: string; frames: number; ledgerEntries: number }> {
  // ⚑ 779 · one bundle reads one generation: a rebuild promoted between two pages writes it again.
  for (;;) {
    try {
      return await writeBundleOnce(path, source, batches)
    } catch (error) {
      if (error !== THE_LEDGER_MOVED) throw error
    }
  }
}

const THE_LEDGER_MOVED = new Error('the ledger moved to another generation while it was read')

async function writeBundleOnce(
  path: string,
  source: Parameters<typeof writeBundleExport>[1],
  batches: Parameters<typeof writeBundleExport>[2] = {},
): Promise<{ path: string; frames: number; ledgerEntries: number }> {
  let frames = 0
  let ledgerEntries = 0
  const between = batches.betweenBatches ?? yieldToLoop
  const generation = source.generation?.()
  const ledger: typeof source.ledger = (from, limit) => {
    const rows = source.ledger(from, limit)
    if (source.generation?.() !== generation) throw THE_LEDGER_MOVED
    return rows
  }

  await writeOneVersion(path, async (append) => {
    frames = 0
    ledgerEntries = 0
    await append('{\n')
    await append(`  "bundleVersion": ${JSON.stringify(BUNDLE_VERSION)},\n`)
    await append(`  "meta": ${atDepth(source.meta, 2)},\n`)
    await append('  "raw": {\n')
    await append(`    "format": ${JSON.stringify(source.format)},\n`)
    await append('    "frames": [')
    for await (const row of eachRow(source.frames, batches.frames ?? EXPORT_FRAME_BATCH, between)) {
      await append(`${frames === 0 ? '' : ','}\n      ${JSON.stringify(row.frame)}`)
      frames += 1
    }
    await theSourceStillHolds(source.frames, between)
    await append(frames === 0 ? ']\n' : '\n    ]\n')
    await append('  },\n')
    await append('  "ledger": [')
    for await (const row of eachRow(ledger, batches.ledger ?? EXPORT_LEDGER_BATCH, between)) {
      await append(`${ledgerEntries === 0 ? '' : ','}\n    ${atDepth(row, 4)}`)
      ledgerEntries += 1
    }
    await append(ledgerEntries === 0 ? ']\n' : '\n  ]\n')
    await append('}\n')
  })

  return { path, frames, ledgerEntries }
}

/** `JSON.stringify(value, null, 2)`, shifted so its continuation lines sit at `spaces`. */
function atDepth(value: unknown, spaces: number): string {
  return JSON.stringify(value, null, 2)
    .split('\n')
    .join(`\n${' '.repeat(spaces)}`)
}

/**
 * Every row a window can produce, pulled a batch at a time.
 *
 * ⚠️ **Only an EMPTY pull ends it — a short one does not.** Ordinals are not assumed contiguous, and
 * a window is allowed to hand back fewer rows than it was asked for while more remain: the ledger
 * window drops a row whose payload will not decode, exactly as `events()` always has. Treating
 * "short" as "finished" is how a streaming reader turns one corrupt row into a truncated export
 * that opens cleanly and is missing its second half. The cursor therefore advances to one past the
 * last ordinal SEEN, and the loop stops only when there is nothing left at all — one extra query
 * per export, which is the price of not guessing.
 */
async function* eachRow<T extends { ordinal: number }>(
  window: RowWindow<T>,
  batch: number,
  betweenBatches: BetweenBatches,
): AsyncGenerator<T> {
  if (batch <= 0) throw new Error(`an export window needs a positive batch size, got ${batch}`)
  for (let from = 0; ;) {
    const rows = window(from, batch)
    const last = rows[rows.length - 1]
    if (last === undefined) return
    // ⚠️ Checked BEFORE the rows are handed out, not after. A window that ignores its cursor would
    // otherwise get a whole batch appended to the open file before the generator resumed and threw
    // — wreckage the caller then has to clean up, for a fault it could have refused to act on.
    // `readTranscript` carries the same kind of check for the same reason: the loop verifies that
    // it MOVED rather than trusting a contract it cannot enforce. Found by pointing this generator
    // at a deliberately broken window while proving the bound, which is what those proofs are for.
    if (last.ordinal < from) {
      throw new Error(
        `an export window ignored its cursor: asked from ordinal ${from}, came back ending at ${last.ordinal}`,
      )
    }
    for (const row of rows) yield row
    from = last.ordinal + 1
    // Once per window, so a multi-gigabyte export does not hold the thread that paints the window.
    await betweenBatches()
  }
}

export function nativeExportPath(
  provider: Provider,
  targetHome: string,
  ref: SessionRef,
  startedAt: number,
  recordedAt: string,
): string {
  return providerDefinitions[provider].transcripts.exportPath(
    targetHome,
    ref,
    startedAt,
    recordedAt,
  )
}
export function nativeExportSupport(provider: Provider): {
  format: string
  resumable: boolean
  note: string
} {
  return providerDefinitions[provider].transcripts.exportSupport()
}
