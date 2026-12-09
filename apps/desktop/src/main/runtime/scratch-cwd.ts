import { accessSync, constants, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterTheHome } from '../../shared/home-spelling'
import type { CwdVerdict } from '../../shared/runtime-ipc'
import { profileHome } from '../profiles'
import { realPathOrResolved } from '../real-path'

/** Exported so callers that compare a hand-typed folder expand `~` as the cwd rule does. */
export function expandHome(path: string): string {
  const rest = afterTheHome(path, process.platform)
  if (rest === null) return path
  return rest === '' ? homedir() : join(homedir(), rest)
}

/**
 * A requested path is checked, never created; an omitted or blank one falls back to the
 * profile home, created if missing.
 */
export function resolveSessionCwd(userData: string, profileId: string, requested?: string): string {
  if (requested === undefined || requested.trim() === '') {
    const home = profileHome(userData, profileId)
    mkdirSync(home, { recursive: true, mode: 0o700 })
    return home
  }
  const verdict = checkSessionCwd(requested)
  if (!verdict.ok) throw new Error(verdict.reason)
  return verdict.path
}

/**
 * The folder picker and launches share this check, so they cannot disagree. `reason` is
 * shown as written. The path returned is the stored spelling: resolved, not realpath'd.
 */
export type { CwdVerdict }

export function checkSessionCwd(requested: string): CwdVerdict {
  const trimmed = requested.trim()
  if (trimmed === '') return { ok: false, reason: 'choose a folder' }
  const cwd = cwdSpelling(trimmed)
  let isDirectory: boolean
  try {
    isDirectory = statSync(cwd).isDirectory()
  } catch {
    return { ok: false, reason: `cwd does not exist: ${cwd}` }
  }
  if (!isDirectory) return { ok: false, reason: `cwd is not a directory: ${cwd}` }
  // statSync succeeds on a directory this process cannot enter. X_OK, not R_OK: chdir needs search
  // permission, so a --x folder works and an r-- folder fails at spawn.
  try {
    accessSync(cwd, constants.X_OK)
  } catch {
    return {
      ok: false,
      reason: `cwd cannot be opened: ${cwd} — it exists, but BroCrew is not allowed into it, so nothing could run there`,
    }
  }
  return { ok: true, path: cwd }
}

/**
 * Asked after a reopen's spawn fails with ENOENT, because Node's error names the program,
 * not the folder. Only ENOENT counts as gone.
 */
export function folderIsGone(cwd: string): boolean {
  try {
    statSync(cwd)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
  }
}

/**
 * Trim before resolve, or padded input would resolve under process.cwd(). resolve, not
 * realpath: links in the stored path stay as the person typed them.
 */
function cwdSpelling(requested: string): string {
  return resolve(expandHome(requested.trim()))
}

/** Named apart from read-text-file.ts's realPathOf, which answers a different question. */
export function filesystemSpelling(path: string): string {
  return realPathOrResolved(path)
}
