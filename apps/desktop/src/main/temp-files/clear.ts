import { randomUUID } from 'node:crypto'
import { lstatSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { KeptWhy } from '../../shared/storage'
import { tempFolder } from './folder'
import { unsavedWorkIn, type GitFolder } from './unsaved-work'
import { isOpenOnWindows, openIn, openPaths } from './open-files'

export const UNUSED_FOR_MS = 7 * 24 * 60 * 60 * 1000
/** An item is renamed to this before it is deleted; one left by a stopped run is deleted next time. */
const GOING = '.brocrew-clearing-'

export interface TempFilesCleared {
  readonly cleared: readonly string[]
  /** Unused, and kept: it holds work saved nowhere else, or nothing could say that it does not. */
  readonly kept: readonly { readonly name: string; readonly why: KeptWhy }[]
  /** Unused, but a program has something in it open. */
  readonly held: readonly string[]
}

interface Seams {
  readonly now: () => number
  /** Every path a program has open; null when that could not be read. Unused on Windows. */
  readonly open: () => readonly string[] | null
  readonly platform: NodeJS.Platform
}
const SEAMS: Seams = { now: Date.now, open: openPaths, platform: process.platform }

/** A new link to a file elsewhere changes its ctime, so a linked file goes by what was last written. */
const changedAt = (one: Stats): number =>
  Math.max(one.mtimeMs, one.isFile() && one.nlink > 1 ? 0 : one.ctimeMs)

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code

interface Inside {
  readonly repositories: GitFolder[]
  /** Files Windows runs as they are, without keeping the folder they are in. */
  readonly programs: string[]
}
const PROGRAM = /\.(exe|com|scr|dll|ocx|node|pyd|so)$/i

/**
 * What is in an item: `recent` as soon as one thing in it is, else what has to be asked about. A link is
 * looked at and never followed, and another disk mounted inside is not entered: that is `unsure`.
 */
function lookThrough(item: string, disk: number, since: number): 'recent' | 'unsure' | Inside {
  const found: GitFolder[] = []
  const programs: string[] = []
  const left = [item]
  try {
    while (left.length > 0) {
      const path = left.pop()!
      const one = lstatSync(path)
      if (changedAt(one) > since) return 'recent'
      if (one.isFile() && PROGRAM.test(path)) programs.push(path)
      if (!one.isDirectory()) continue
      if (one.dev !== disk) return 'unsure'
      const names = readdirSync(path)
      if (names.includes('.git')) found.push({ path, bare: false })
      // A repository without files of its own, a submodule's inside `.git` included.
      else if (['HEAD', 'objects', 'refs'].every((name) => names.includes(name)))
        if (!found.some((repo) => join(repo.path, '.git') === path))
          found.push({ path, bare: true })
      for (const name of names) left.push(join(path, name))
    }
  } catch (error) {
    // Something went away while it was read: a program is at work there.
    return codeOf(error) === 'ENOENT' ? 'recent' : 'unsure'
  }
  return { repositories: found, programs }
}

/**
 * Deletes a folder, or a link itself; what fails is tried again next time. One by one, as Electron's
 * `rmSync` stops at a read-only file on Windows, and Git's own files are read-only.
 */
function remove(path: string): void {
  try {
    if (!lstatSync(path).isDirectory()) return unlinkSync(path)
    for (const name of readdirSync(path)) remove(join(path, name))
    rmdirSync(path)
  } catch {
    // Kept under its clearing name.
  }
}

/** Removes the main copy's record of a deleted worktree, which frees its branch. Nothing else goes. */
function forgetWorktree(record: string): void {
  if (basename(dirname(record)) === 'worktrees') remove(record)
}

/**
 * Deletes each item directly in the workspace's temp folder in which nothing changed for seven days.
 * What cannot be judged is kept.
 */
export function clearTempFiles(data: string, seams: Seams = SEAMS): TempFilesCleared {
  // Electron shows a file named `.asar` as a folder, which it can't delete.
  process.noAsar = true
  const cleared: string[] = []
  const kept: { name: string; why: KeptWhy }[] = []
  const held: string[] = []
  const result = { cleared, kept, held }
  const folder = tempFolder(data)
  let disk: number
  let names: string[]
  try {
    const one = lstatSync(folder)
    // A link here would point the clearing at somebody's own folder.
    if (!one.isDirectory()) return result
    disk = one.dev
    names = readdirSync(folder).sort()
  } catch {
    return result
  }
  let open: readonly string[] | null | undefined
  for (const name of names) {
    const item = join(folder, name)
    if (name.startsWith(GOING)) {
      remove(item)
      continue
    }
    const since = seams.now() - UNUSED_FOR_MS
    const inside = lookThrough(item, disk, since)
    if (inside === 'recent') continue
    if (inside === 'unsure') {
      kept.push({ name, why: 'unsure' })
      continue
    }
    const records: string[] = []
    const why = inside.repositories
      .map((repo) => unsavedWorkIn(repo, item, records))
      .reduce<KeptWhy | null>((worst, one) => (worst === 'unsaved' ? worst : (one ?? worst)), null)
    if (why !== null) {
      kept.push({ name, why })
      continue
    }
    if (seams.platform === 'win32') {
      // Windows refuses to rename a folder with something open in it, but not always an open file.
      if (isOpenOnWindows(item, inside.programs)) {
        held.push(name)
        continue
      }
    } else {
      open ??= seams.open()
      if (open === null || openIn(open, realpathSync.native(folder), name)) {
        held.push(name)
        continue
      }
    }
    // Judging took a moment; look once more just before it goes.
    if (typeof lookThrough(item, disk, since) === 'string') continue
    const going = join(folder, GOING + randomUUID())
    try {
      renameSync(item, going)
    } catch {
      held.push(name)
      continue
    }
    // First, or a quit in the middle of the deleting leaves the worktree's branch in use for good.
    records.forEach(forgetWorktree)
    remove(going)
    cleared.push(name)
  }
  return result
}
