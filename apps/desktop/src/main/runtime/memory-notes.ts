import type { MemoryNoteEvent, MemoryNoteSeen } from '../../shared/conversation-events'
import { lstatSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Provider } from '@brobot2/shared'
import { MEMORY_NOTES_PER_EVENT, MEMORY_NOTE_TEXT_CAP } from '../../shared/runtime-ipc'
import { newestMemoryNotes as adHocNotes, readInstructionFile } from '../providers/instruction-io'
import { providerKnowledge } from '../providers/provider-table'

/**
 * Codex publishes no event when its agent writes a memory, so names that appear in its notes
 * folder during a turn are reported as seen in this profile's store, not as a tool call.
 * Claude has no notes folder here: its memory writes already show as tool calls.
 * No fs.watch, which can fail silently.
 */

/**
 * Null when the provider has no notes folder. Read once per session; its provider home is fixed.
 */
export function memoryNoteDir(provider: Provider, providerHome: string): string | null {
  return providerKnowledge[provider].memory.noteDirectory(providerHome)
}

/**
 * Null when the folder could not be listed. That is not an empty store: the caller keeps its old
 * snapshot instead of later reporting the whole store as new. A missing folder lists as empty.
 */
export function noteNamesIn(dir: string | null): ReadonlySet<string> | null {
  if (dir === null) return new Set()
  const listed = adHocNotes(dir)
  if (listed.refused !== null) return null
  return new Set(listed.names)
}

/**
 * Gives an event for every non-null dir. A listing replaces the snapshot whole, so deleted
 * notes leave it. `check` is unfinished when `before` was not listed at turn open or now.
 */
export function notesThatAppeared(
  dir: string | null,
  before: ReadonlySet<string>,
  openedFresh: boolean,
): { event: MemoryNoteEvent | null; names: ReadonlySet<string> } {
  if (dir === null) return { event: null, names: new Set() }
  const read = adHocNotes(dir)
  // A refused listing keeps the old snapshot and marks the check unfinished.
  if (read.refused !== null) {
    return { event: { type: 'memory_note', check: 'unfinished', notes: [] }, names: before }
  }
  const listed = read.names
  const names = new Set(listed)
  // Keeps adHocNotes' reverse-name order, so the cap keeps the last-sorting names.
  const fresh = listed.filter((name) => !before.has(name))
  const shown = fresh.slice(0, MEMORY_NOTES_PER_EVENT)
  const dropped = fresh.length - shown.length
  const notes = shown.map((name) => readNote(join(dir, name)))
  return {
    event: {
      type: 'memory_note',
      check: openedFresh ? 'finished' : 'unfinished',
      notes,
      ...(dropped > 0 ? { dropped } : {}),
    },
    names,
  }
}

/**
 * Reads through links. A note that cannot be read still gets a row with its path and the reason.
 */
function readNote(path: string): MemoryNoteSeen {
  const read = readInstructionFile(path, MEMORY_NOTE_TEXT_CAP)
  // The reader's own reason, except a link whose target is gone: stat gives ENOENT (`absent`),
  // reported as `dangling-link`.
  if (!read.ok) {
    const unread = read.reason === 'absent' && isALink(path) ? 'dangling-link' : read.reason
    return { path, ...size(path), unread }
  }
  // Size comes from stat, not the read, which the cap may cut.
  return {
    path,
    ...size(path),
    text: read.text,
    ...(read.truncated ? { truncated: true } : {}),
  }
}

/** Is the entry itself a link — asked of the entry, never of where it leads. */
function isALink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * stat follows a link, matching the text read; a non-regular target or a failed stat gives no size.
 */
function size(path: string): { bytes?: number } {
  try {
    const seen = statSync(path)
    return seen.isFile() ? { bytes: seen.size } : {}
  } catch {
    return {}
  }
}
