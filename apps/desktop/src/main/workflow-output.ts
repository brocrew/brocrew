import { basename } from 'node:path'
import { readTextFile, realPathOf } from './read-text-file'

/**
 * The caller resolves the path from the conversation's ledger (the renderer gives only a
 * session and task). The path's name and location are not checked.
 */

/** How much of an output file is read. Beyond this the reader is told, and told the real size. */
export const MAX_OUTPUT_BYTES = 1024 * 1024

export interface WorkflowOutput {
  /** Shown in the viewer's header and used to choose how the text is shown. */
  name: string
  text: string
  /** True when the file was longer than {@link MAX_OUTPUT_BYTES} and `text` is the head of it. */
  truncated: boolean
  /** The file's real size in bytes, so a truncation can say what it left out. */
  bytes: number
}

/**
 * 'no-output' comes from the caller when the ledger gives no path; a temporary output can
 * disappear between visits ('gone').
 */
export type WorkflowOutputRefusal = 'no-output' | 'gone' | 'not-readable' | 'unreadable'

export function readWorkflowOutput(path: string): WorkflowOutput | WorkflowOutputRefusal {
  // Resolve links, so the read and the name shown are the target's.
  const resolved = realPathOf(path)
  if (!resolved.ok) return resolved.reason
  const real = resolved.path

  const read = readTextFile(real, MAX_OUTPUT_BYTES)
  if (typeof read === 'string') return read
  return { name: basename(real), ...read }
}
