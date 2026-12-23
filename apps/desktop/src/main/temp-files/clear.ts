import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { join, sep } from 'node:path'
import type { KeptWhy } from '../../shared/storage'
import { tempFolder } from './folder'
import { forgetWorktree, unsavedWorkIn, type GitFolder, type Worktree } from './unsaved-work'
import { openPaths } from './open-files'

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

/** A new link to a file elsewhere changes its ctime, so a linked file goes by its other times. */
const changedAt = (one: Stats): number =>
  Math.max(one.mtimeMs, one.birthtimeMs, one.isFile() && one.nlink > 1 ? 0 : one.ctimeMs)

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code

/**
 * What is in an item: `recent` as soon as one thing in it is, else the git folders found. A link is
 * looked at and never followed, and another disk mounted inside is not entered: that is `unsure`.
 */
function lookThrough(item: string, disk: number, since: number): 'recent' | 'unsure' | GitFolder[] {
  const found: GitFolder[] = []
  const left = [item]
  try {
    while (left.length > 0) {
      const path = left.pop()!
      const one = lstatSync(path)
      if (changedAt(one) > since) return 'recent'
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
  return found
}

const isOpen = (paths: readonly string[], item: string): boolean => {
  const at = item.normalize()
  return paths.some((path) => path === at || path.startsWith(at + sep))
}

/** Deletes a folder or a link itself; on a failure what is left is tried again next time. */
function remove(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    // Kept under its clearing name.
  }
}

/**
 * Deletes each item directly in the workspace's temp folder in which nothing changed for seven days.
 * What cannot be judged is kept.
 */
export function clearTempFiles(data: string, seams: Seams = SEAMS): TempFilesCleared {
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
    const worktrees: Worktree[] = []
    const why = inside
      .map((repo) => unsavedWorkIn(repo, item, worktrees))
      .reduce<KeptWhy | null>((worst, one) => (worst === 'unsaved' ? worst : (one ?? worst)), null)
    if (why !== null) {
      kept.push({ name, why })
      continue
    }
    // Windows itself refuses to rename what is open.
    if (seams.platform !== 'win32') {
      open ??= seams.open()
      if (open === null || isOpen(open, realpathSync(folder) + sep + name)) {
        held.push(name)
        continue
      }
    }
    // Judging took a moment; look once more just before it goes.
    if (inside.length > 0 && !Array.isArray(lookThrough(item, disk, since))) continue
    const going = join(folder, GOING + randomUUID())
    try {
      renameSync(item, going)
    } catch {
      held.push(name)
      continue
    }
    remove(going)
    cleared.push(name)
    if (!existsSync(going)) worktrees.forEach(forgetWorktree)
  }
  return result
}
