import { basename } from 'node:path'
import type { ConfigFileResult, ProviderConfigFile } from '../shared/runtime-ipc'
import { readTextFile, realPathOf } from './read-text-file'

/**
 * A megabyte, because Claude's `.claude.json` can grow large. A longer file is cut, and the
 * result says so along with the file's real size.
 */
const MAX_CONFIG_BYTES = 1024 * 1024

/** Read the file named `name` from `files`, or say why not. */
export function readConfigFile(
  /** Only a file on this list can be read: the renderer sends a name, never a path. */
  files: readonly ProviderConfigFile[],
  name: string,
): ConfigFileResult {
  const path = files.find((file) => file.name === name)?.path
  if (path === undefined || path === '') return { ok: false, reason: 'no-path' }
  // Read at the REAL path: a link is followed, and it is where it lands that is read.
  const resolved = realPathOf(path)
  if (!resolved.ok) return { ok: false, reason: resolved.reason }
  const read = readTextFile(resolved.path, MAX_CONFIG_BYTES)
  if (typeof read === 'string') return { ok: false, reason: read }
  // Report the listed path, not the resolved one, so it matches the row the person pressed.
  return { ok: true, path, name: basename(path), ...read }
}
