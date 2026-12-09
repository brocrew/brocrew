import { readTextFile, realPathOf, type ReadRefusal, type TextFile } from './read-text-file'

/** How much of a child's file is read. Beyond this the reader is told, and told the real size. */
export const MAX_CHILD_WORK_BYTES = 1024 * 1024

/**
 * `journal` and `script` belong to a workflow run: the run is found from the folder
 * holding the agent's transcript, so a plain Task child (no run folder) has neither.
 */
export type ChildWorkPart = 'transcript' | 'journal' | 'script'

/** A file that was read, and the RESOLVED path it was read from — a symlink's landing, not its name. */
export interface ReadFile extends TextFile {
  path: string
}

/**
 * Resolve the path first, so the returned path (and the name shown) is the target's.
 * The target may be outside the folder the child was found in.
 */
export function readChildFile(path: string, max: number): ReadFile | ReadRefusal {
  const resolved = realPathOf(path)
  if (!resolved.ok) return resolved.reason
  const read = readTextFile(resolved.path, max)
  return typeof read === 'string' ? read : { path: resolved.path, ...read }
}
