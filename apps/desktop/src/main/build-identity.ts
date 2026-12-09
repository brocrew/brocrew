/**
 * Reads the build facts that electron.vite.config.ts defines at build time, with no I/O. It
 * must not throw: its result goes into AppInfo, so a failure would lose that whole answer.
 * Under vitest nothing replaces these names, so they are read with `typeof`, which does not
 * throw for an undeclared global the way a bare reference does.
 */
import { BUILD_IS_UNRECORDED } from '@brobot2/shared'
import type { BuildBranch, BuildStamp } from './build-stamp'

declare const __BUILD_ID__: string | undefined
declare const __BUILD_COMMIT__: string | undefined
declare const __BUILD_DIRTY__: boolean | undefined

/**
 * Shown when no build id was stamped: 'unknown', rather than an empty chip or a made-up
 * version.
 */
const NO_STAMP = BUILD_IS_UNRECORDED

export function buildIdentity(): BuildStamp {
  const id = typeof __BUILD_ID__ === 'string' && __BUILD_ID__.length > 0 ? __BUILD_ID__ : NO_STAMP
  return {
    id,
    // Empty unless an id was stamped, so the chip (id) and its tooltip (commit) in AppTitleBar
    // describe the same build.
    commit: id === NO_STAMP || typeof __BUILD_COMMIT__ !== 'string' ? '' : __BUILD_COMMIT__,
    dirty: typeof __BUILD_DIRTY__ === 'boolean' ? __BUILD_DIRTY__ : false,
  }
}

/**
 * A packaged app shows its app version. An unpackaged build shows 'dev' plus its stamped
 * short commit id ('-dirty' added for a dirty tree), or just 'dev' when no commit was stamped.
 */
export function shownVersion(
  appVersion: string,
  packaged: boolean,
  build: BuildStamp = buildIdentity(),
): string {
  if (packaged) return appVersion
  if (build.commit === '') return 'dev'
  return `dev ${build.id}${build.dirty ? '-dirty' : ''}`
}

declare const __BUILD_BRANCHES__: unknown

/** One branch as the stamp wrote it — checked here, so a malformed stamp reads as *"not known"*. */
function isBuildBranch(value: unknown): value is BuildBranch {
  if (typeof value !== 'object' || value === null) return false
  const one = value as Record<string, unknown>
  if (typeof one.name !== 'string' || typeof one.tip !== 'string') return false
  if (one.held === true) return true
  if (one.held === 'older') {
    return typeof one.holdsUpTo === 'string' && typeof one.behind === 'number'
  }
  if (one.held !== false) return false
  const names = one.conflictsWith
  const conflictsWith =
    names === null || (Array.isArray(names) && names.every((name) => typeof name === 'string'))
  return (
    conflictsWith &&
    (one.conflictsWithBuild === null || typeof one.conflictsWithBuild === 'boolean')
  )
}

/**
 * The branches a combined build holds and leaves out, as stamped at build time, or null when
 * none were stamped or the stamp is malformed.
 */
export function buildBranches(): readonly BuildBranch[] | null {
  const said = typeof __BUILD_BRANCHES__ === 'undefined' ? null : __BUILD_BRANCHES__
  return Array.isArray(said) && said.every(isBuildBranch) ? said : null
}
