import { basename } from 'node:path'
import { readTextFile, realPathOf } from './read-text-file'

/** Larger files are cut; `bytes` keeps the file's real size. */
const MAX_INSTRUCTION_BYTES = 512 * 1024

/** What one instruction file reads as, or why it did not. */
export type InstructionSourceResult =
  | { ok: true; path: string; name: string; text: string; truncated: boolean; bytes: number }
  | { ok: false; reason: 'no-source' | 'gone' | 'not-readable' | 'unreadable' }

/**
 * The provider reports paths, not contents, so this reads from disk now.
 */
export function readInstructionSource(
  /** Paths reported by this conversation's provider, in display order. */
  reported: readonly string[],
  index: number,
): InstructionSourceResult {
  const path = reported[index]
  if (typeof path !== 'string' || path === '') return { ok: false, reason: 'no-source' }

  // Reads the symlink's target; realPathOf refuses relative paths and paths with NUL.
  const resolved = realPathOf(path)
  if (!resolved.ok) return { ok: false, reason: resolved.reason }
  const read = readTextFile(resolved.path, MAX_INSTRUCTION_BYTES)
  if (typeof read === 'string') return { ok: false, reason: read }
  // Keep the provider's spelling so the viewer's path matches the selected row, including symlinks.
  return { ok: true, path, name: basename(path), ...read }
}
