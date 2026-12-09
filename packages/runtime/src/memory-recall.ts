import { clip } from './wire-values'

/**
 * Codex's memoryCitation: the model's own claim about what it read, not a tool call.
 * Claude sends none, so a missing row does not mean no memory was consulted.
 */

/**
 * Range and note are optional although the provider's MemoryCitationEntry requires them:
 * an unusable range is dropped and the path kept.
 */
export interface MemoryRecallEntry {
  /** As the model wrote it, relative to the memory base path; show it, never open it. */
  readonly path: string
  readonly lineStart?: number
  readonly lineEnd?: number
  readonly note?: string
}

export interface MemoryRecall {
  readonly entries: MemoryRecallEntry[]
  readonly dropped: number
  /** Earlier Codex session ids the model copied from memory files, so an id may be mistyped. */
  readonly threadIds: string[]
  /**
   * Counts too-long ids and ids past the cap, because MemoryEntry adds this to
   * threadIds.length. Empty ids are not counted.
   */
  readonly threadsDropped: number
}

export const MAX_RECALL_ENTRIES = 20

/** Matches the 4096 path limit on file_change. */
export const MAX_RECALL_PATH = 4096

/** In characters, including the ellipsis clip adds. */
export const MAX_RECALL_NOTE = 500

/** Bounded although no surface shows the ids: the event is still stored. */
export const MAX_RECALL_THREADS = 20

export const MAX_THREAD_ID = 200

/**
 * Shared by the Codex reader and the stored-event codec so both apply the caps
 * memoryRecallSchema checks. A too-long path drops its entry (a shortened path would be
 * wrong); a note is clipped; a range is kept only as a pair, and this checks presence,
 * not validity. `dropped` counts against what was sent. Duplicate thread ids are removed.
 */
export function boundRecall(
  sentEntries: readonly MemoryRecallEntry[],
  sentThreadIds: readonly string[],
): MemoryRecall {
  const entries = sentEntries
    .filter((row) => row.path.trim() !== '' && row.path.length <= MAX_RECALL_PATH)
    .slice(0, MAX_RECALL_ENTRIES)
    .map((row) => ({
      path: row.path,
      // Both line numbers or neither.
      ...(row.lineStart !== undefined && row.lineEnd !== undefined
        ? { lineStart: row.lineStart, lineEnd: row.lineEnd }
        : {}),
      ...(row.note && row.note.trim() !== '' ? { note: clip(row.note, MAX_RECALL_NOTE) } : {}),
    }))
  const unique: string[] = []
  let unusable = 0
  for (const id of sentThreadIds) {
    // Not an id, so not counted as dropped.
    if (id.trim() === '') continue
    if (id.length > MAX_THREAD_ID) {
      unusable += 1
      continue
    }
    if (!unique.includes(id)) unique.push(id)
  }
  return {
    entries,
    dropped: sentEntries.length - entries.length,
    threadIds: unique.slice(0, MAX_RECALL_THREADS),
    threadsDropped: unusable + Math.max(0, unique.length - MAX_RECALL_THREADS),
  }
}
