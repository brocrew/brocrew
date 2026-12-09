import { isInside as isWithin } from '@brobot2/shared/paths'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { realResolve } from './real-path'

/**
 * Path predicates memory-store.ts uses to tell which memory file a tool call names.
 * Despite the module name, nothing here restricts a path.
 */

export interface SessionConfinement {
  readonly cwd: string
  /** The CLI's config directory (CLAUDE_CONFIG_DIR for the child). */
  readonly providerHome: string
}

/** PATH_MAX is 1024 on macOS and 4096 on Linux; a longer string is not a nameable path. */
const LONGEST_PLAUSIBLE_PATH = 4096

/**
 * Input keys whose value is a file tool's target. A tool with any other path field
 * goes unlabelled rather than mislabelled.
 */
const PATH_FIELDS = new Set(['file_path', 'notebook_path'])

/** A newline is a legal filename, so it is not excluded. */
function canNameAFile(value: string): boolean {
  return value.length > 0 && value.length <= LONGEST_PLAUSIBLE_PATH && !value.includes('\0')
}

/**
 * True when the value under `key` is the call's target file: nameable, absolute, and under
 * a PATH_FIELDS key. An absolute string in `content` is not a target.
 */
export function namesATarget(value: string, key: string | null): boolean {
  return canNameAFile(value) && isAbsolute(value) && key !== null && PATH_FIELDS.has(key)
}

/**
 * Returns `derived` resolved when its real path equals its real parent plus its own name,
 * so a root that is itself a symlink gives null.
 */
export function attestedRoot(derived: string): string | null {
  const absolute = resolve(derived)
  const parent = realResolve(dirname(absolute))
  const real = realResolve(absolute)
  if (parent === null || real === null) return null
  return real === join(parent, basename(absolute)) ? absolute : null
}

export { isWithin }
