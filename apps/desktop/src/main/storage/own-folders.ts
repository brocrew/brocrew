import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { FolderStayed, KeptWhy } from '../../shared/storage'
import { HOME_FOLDER, SAVED_METHODS_FOLDER } from '../profiles'
import {
  isAProvidersHome,
  keepsAProvidersHome,
  mayHoldAProfilesWork,
} from '../providers/worker-safe'
import { folded } from '../same-folder'
import { changedAt, lookThrough } from '../temp-files/look-through'
import { isOpenOnWindows, openIn, openPaths } from '../temp-files/open-files'
import { unsavedWorkInAny, type GitFolder } from '../temp-files/unsaved-work'

/** A conversation, and a folder it works in: its own, or one it was given with a task. */
export interface ConversationFolder {
  readonly id: string
  readonly profile: string | null
  readonly cwd: string
  /** Its provider's program runs now, or is being started. */
  readonly running: boolean
}

/** One of agents' own folders, as the worker found it. */
export interface OwnFolderSeen {
  /** What goes with it: a file that has other names counts here with its share. */
  readonly bytes: number
  readonly changedAt: number
  readonly path: string
  /** The agent it belongs to; null for a folder of an earlier version that no conversation names. */
  readonly profile: string | null
  /** The conversations that worked in it, the newest first. */
  readonly conversations: readonly string[]
  readonly repositories: readonly GitFolder[]
  /** Not all of it could be read, so its figures are lower bounds. */
  readonly partial: boolean
}

const isAFolder = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * On Windows, whether the system's own calls would take this name for another one here: they drop a
 * dot or a space at its end, and don't tell upper from lower case.
 */
export function namesAnother(
  name: string,
  names: readonly string[],
  platform: NodeJS.Platform = process.platform,
): boolean {
  const key = (one: string): string => one.replace(/[. ]+$/, '').toLowerCase()
  return (
    platform === 'win32' &&
    (/[. ]$/.test(name) || names.some((one) => one !== name && key(one) === key(name)))
  )
}

/** The folders directly in one that is a folder itself, links left out. */
function foldersIn(path: string): string[] {
  if (!isAFolder(path)) return []
  const names = readdirSync(path)
  return names
    .filter((name) => !name.startsWith('.') && !namesAnother(name, names))
    .map((name) => join(path, name))
    .filter(isAFolder)
}

const real = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** The conversations that work in a folder or below it, by the folder. */
function whoWorksIn(
  conversations: readonly ConversationFolder[],
): (folder: string) => readonly ConversationFolder[] {
  const below = new Map<string, Set<ConversationFolder>>()
  for (const one of conversations)
    for (const cwd of new Set([folded(one.cwd), folded(real(one.cwd))]))
      for (let at = cwd; ; at = dirname(at)) {
        const there = below.get(at)
        if (there) there.add(one)
        else below.set(at, new Set([one]))
        if (dirname(at) === at) break
      }
  return (folder) => [
    ...new Set([folder, real(folder)].flatMap((path) => [...(below.get(folded(path)) ?? [])])),
  ]
}

/** Whether a conversation that runs now works in a folder, or was granted something in it. */
export const isWorkedIn = (folder: string, conversations: readonly ConversationFolder[]): boolean =>
  whoWorksIn(conversations.filter((one) => one.running))(folder).length > 0

/** Where agents' own folders lie, each with the agent it belongs to. */
export interface OwnFolderRoots {
  readonly providers: string
  readonly output: string
}
function* candidates({ providers, output }: OwnFolderRoots): Generator<[string, string | null]> {
  for (const home of isAFolder(providers) ? foldersIn(join(providers, HOME_FOLDER)) : []) {
    const profile = basename(home)
    for (const path of foldersIn(home)) {
      // Most disks of a Mac and of Windows don't tell upper from lower case.
      const name = basename(path).toLowerCase()
      if (name === SAVED_METHODS_FOLDER) continue
      if (!mayHoldAProfilesWork([HOME_FOLDER, profile, name])) continue
      yield [path, profile]
    }
  }
  for (const path of foldersIn(output)) yield [path, null]
}

/** Of the folder it is in, so that a disk mounted at `path` is another one. */
const diskOf = (path: string): number => lstatSync(dirname(path)).dev

/** Files that Finder and Explorer leave where somebody only looked, as the page asks a person to. */
const LEFT_BY_LOOKING = new Set(['.DS_Store', 'Thumbs.db'])
/** Names Windows' own calls can't move: they stand for a device, or lose their end. */
const NOT_FOR_WINDOWS = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|[. ]$/i

/** Looks through a folder; null for one that keeps a provider's home, under whatever name. */
function holds(path: string, progressed: () => void, platform = process.platform) {
  let bytes = 0
  let inTheBin = 0
  let changed = 0
  let movable = platform !== 'win32' || !NOT_FOR_WINDOWS.test(basename(path))
  let aHome = keepsAProvidersHome(readdirSync(path))
  const inside = lookThrough(
    path,
    diskOf(path),
    (one, at) => {
      progressed()
      if (one.isDirectory()) return true
      bytes += one.size / Math.max(1, one.nlink)
      inTheBin += one.size
      if (LEFT_BY_LOOKING.has(basename(at))) return true
      changed = Math.max(changed, changedAt(one))
      return true
    },
    (names) => {
      aHome ||= isAProvidersHome(names)
      if (platform === 'win32') movable &&= !names.some((name) => NOT_FOR_WINDOWS.test(name))
    },
  )
  if (aHome) return null
  const found = typeof inside === 'string' ? null : inside
  return {
    whole: found !== null,
    movable,
    repositories: found?.repositories ?? [],
    programs: found?.programs ?? [],
    bytes: Math.round(bytes),
    inTheBin,
    changedAt: changed || lstatSync(path).mtimeMs,
  }
}

/**
 * Agents' own folders, the largest first. Left out: links, disks, folders a running conversation works in,
 * and what BroCrew and the providers keep there, copies of a provider's home included.
 */
export function ownFolders(
  roots: OwnFolderRoots,
  conversations: readonly ConversationFolder[],
  progressed: () => void = () => {},
): OwnFolderSeen[] {
  // Electron shows a file named `.asar` as a folder.
  process.noAsar = true
  const workIn = whoWorksIn(conversations)
  const seen: OwnFolderSeen[] = []
  for (const [path, profile] of candidates(roots)) {
    const here = workIn(path)
    if (here.some((one) => one.running)) continue
    try {
      if (lstatSync(path).dev !== diskOf(path)) continue
      const found = holds(path, progressed)
      if (found === null) continue
      const { repositories, whole, bytes, changedAt } = found
      seen.push({
        path,
        profile: profile ?? here[0]?.profile ?? null,
        conversations: here.map((one) => one.id),
        bytes,
        changedAt,
        repositories,
        partial: !whole,
      })
    } catch {
      // It went away while it was looked at.
    }
  }
  return seen.sort((a, b) => b.bytes - a.bytes)
}

/** Whether a folder holds work saved nowhere else, as far as Git can say; `unsure` when it can't. */
export const unsavedIn = (folder: OwnFolderSeen): KeptWhy | null =>
  folder.partial ? 'unsure' : unsavedWorkInAny(folder.repositories, folder.path)

const isWorse = (now: KeptWhy | null, told: KeptWhy | null): boolean =>
  now !== told && (now === 'unsaved' || told === null)

/**
 * Why a folder must stay, or how much room its current contents need in the Recycle Bin.
 * `unsaved` is what the person was told of its work: a second working copy's record lies in its main
 * copy, so that can change while no file here does.
 */
export function checkOwnFolderForTrash(
  folder: OwnFolderSeen,
  unsaved: KeptWhy | null,
  conversations: readonly ConversationFolder[],
  open: () => readonly string[] | null = openPaths,
  platform: NodeJS.Platform = process.platform,
): FolderStayed | { readonly inTheBin: number } {
  process.noAsar = true
  const { path } = folder
  if (!isAFolder(path)) return 'changed'
  if (namesAnother(basename(path), readdirSync(dirname(path)), platform)) return 'refused'
  if (isWorkedIn(path, conversations)) return 'in-use'
  const beforeGit = holds(path, () => {}, platform)
  if (beforeGit === null) return 'changed'
  // Not all of it can be read, as with another disk inside: nobody can say what would go.
  if (!beforeGit.whole || !beforeGit.movable) return 'refused'
  if (isWorse(unsavedWorkInAny(beforeGit.repositories, path), unsaved)) return 'changed'
  // Git can take time. Read current bytes and open-file candidates after it.
  const now = beforeGit.repositories.length === 0 ? beforeGit : holds(path, () => {}, platform)
  if (now === null) return 'changed'
  if (!now.whole || !now.movable) return 'refused'
  if (now !== beforeGit) {
    const checked = new Map(beforeGit.repositories.map(({ path, bare }) => [path, bare]))
    if (now.repositories.some(({ path, bare }) => checked.get(path) !== bare)) return 'changed'
  }
  if (platform === 'win32') {
    if (isOpenOnWindows(path, now.programs)) return 'in-use'
  } else {
    // After the walk, so that a program that started during it is seen as well.
    const paths = open()
    if (paths === null || openIn(paths, real(dirname(path)), basename(path))) return 'in-use'
  }
  return { inTheBin: now.inTheBin }
}
