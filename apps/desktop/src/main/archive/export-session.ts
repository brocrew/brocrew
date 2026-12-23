import type { TranscriptEvent } from '../../shared/conversation-events'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { writeAtomically } from '@brobot2/runtime/atomic-write'
import { dirname } from 'node:path'
import type { SessionRef } from '@brobot2/runtime'
import { type Provider, type SessionStatus } from '@brobot2/shared'

import { readLines } from './native-io'
import { providerDefinitions } from '../providers/index'

/**
 * Exports copy the provider's file line by line without parsing frames, so a native export repeats
 * each complete record as text; bytes that are not valid UTF-8 come out as replacement characters.
 */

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
 * Version 1 ledger entries have no `at`; the importer still accepts them and fills the time in
 * (session-bundles.ts).
 */
type BundleVersion = 1 | 2

/**
 * A session as one document: the provider's frames, our ledger and the session meta, so a bundle
 * depends on no provider home or database.
 */
export interface SessionBundle {
  bundleVersion: BundleVersion
  meta: ExportableSession
  raw: { format: string; frames: string[] }
  ledger: { ordinal: number; at?: number; event: TranscriptEvent }[]
}

export const BUNDLE_VERSION = 2

/**
 * Exports stream in batches because a whole session as one string can exceed JavaScript's maximum
 * string length. Output must stay byte-identical to the join/stringify forms.
 */

export const EXPORT_FRAME_BATCH = 1_000
const EXPORT_LEDGER_BATCH = 1_000

export type RowWindow<T> = (fromOrdinal: number, limit: number) => T[]

/**
 * A window over something that can be rewritten while it is walked: `stillHeld` says whether what
 * the walk read is still there, as it was read.
 */
export type ExportRows = RowWindow<{ ordinal: number; frame: string }> & {
  stillHeld?(betweenBatches: BetweenBatches): Promise<boolean>
}

/**
 * Reads the file in order with a carried offset (asking from 0 restarts). wholeRecordsOnly drops
 * an unterminated last line that may still be written. stillHeld holds if the file only grew, not
 * if it was rewritten.
 */
export function linesAsRows(path: string, wholeRecordsOnly = false): ExportRows {
  let next = 0
  let offset = 0
  let ended = false
  let read = createHash('sha256')
  let wholeLinesRead = 0
  let halfLineRead: string | undefined
  const rows: ExportRows = (from, limit) => {
    if (from === 0) {
      next = 0
      offset = 0
      ended = false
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
    // Only the content can say: a rewrite can keep the file's size and, within one step of the
    // file system's clock, its time.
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

/**
 * Called between window pulls; the default yields to the event loop so a large export does not
 * freeze the app.
 */
export type BetweenBatches = () => Promise<void>

export const yieldToLoop: BetweenBatches = () => new Promise((resolve) => setImmediate(resolve))

async function writeStreamed(
  path: string,
  write: (append: (text: string) => Promise<void>) => Promise<void>,
): Promise<string> {
  mkdirSync(dirname(path), { recursive: true })
  await writeAtomically(path, write)
  return path
}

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
 * An empty source throws EmptyNativeTranscript before the file is promoted. Returns the count
 * actually written.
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
 * Byte-identical to JSON.stringify(bundle, null, 2) + newline: each small value is stringified by
 * the platform and re-indented with atDepth, so the whole document is never one string.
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
  // If a ledger rebuild changes the active generation mid-export, the bundle is written again so it
  // reads one generation.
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
 * Only an empty pull ends the walk: a window may return fewer rows than asked while more remain
 * (skipped rows, ordinal gaps), so the cursor moves past the last ordinal seen.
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
    // Checked before yielding so a window that ignores its cursor fails before a batch is appended
    // to the file.
    if (last.ordinal < from) {
      throw new Error(
        `an export window ignored its cursor: asked from ordinal ${from}, came back ending at ${last.ordinal}`,
      )
    }
    for (const row of rows) yield row
    from = last.ordinal + 1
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
export function noOwnRecord(provider: Provider): string | undefined {
  return providerDefinitions[provider].transcripts.noOwnRecord
}
export function nativeExportSupport(provider: Provider): {
  format: string
  resumable: boolean
  note: string
} {
  return providerDefinitions[provider].transcripts.exportSupport()
}
