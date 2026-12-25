import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import type { Stats } from 'node:fs'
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

/** What a folder held when it was looked through. */
interface Holds {
  /** What goes with it: a file that has other names counts here with its share. */
  readonly bytes: number
  /** Every name with its file's whole size, as the Recycle Bin counts. */
  readonly inTheBin: number
  readonly files: number
  readonly changedAt: number
  /** Another number as soon as one file is another, was written or is gone. */
  readonly mark: number
}

/** One of agents' own folders, as the worker found it. */
export interface OwnFolderSeen extends Holds {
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

/** One number of a file's path, size and time, for a sum that no order changes. */
function markOf(path: string, one: Stats): number {
  let mark = Math.trunc((changedAt(one) * 1000) % 2 ** 32) ^ one.size
  for (let at = 0; at < path.length; at++) mark = Math.imul(mark ^ path.charCodeAt(at), 16777619)
  return mark
}

/** Looks through a folder; null for one that keeps a provider's home, under whatever name. */
function holds(path: string, progressed: () => void, platform = process.platform) {
  let bytes = 0
  let inTheBin = 0
  let files = 0
  let changed = 0
  let mark = 0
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
      files++
      changed = Math.max(changed, changedAt(one))
      mark = (mark + markOf(at, one)) | 0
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
    files,
    mark,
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
      const { repositories, whole, bytes, inTheBin, files, mark, changedAt } = found
      seen.push({
        path,
        profile: profile ?? here[0]?.profile ?? null,
        conversations: here.map((one) => one.id),
        bytes,
        inTheBin,
        files,
        mark,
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
 * Why a folder must stay now, asked just before it goes; null when it is as the person saw it.
 * `unsaved` is what the person was told of its work: a second working copy's record lies in its main
 * copy, so that can change while no file here does.
 */
export function whyItStays(
  folder: OwnFolderSeen,
  unsaved: KeptWhy | null,
  conversations: readonly ConversationFolder[],
  open: () => readonly string[] | null = openPaths,
  platform: NodeJS.Platform = process.platform,
): FolderStayed | null {
  process.noAsar = true
  const { path } = folder
  if (!isAFolder(path)) return 'changed'
  if (namesAnother(basename(path), readdirSync(dirname(path)), platform)) return 'refused'
  if (isWorkedIn(path, conversations)) return 'in-use'
  if (isWorse(unsavedWorkInAny(folder.repositories, path), unsaved)) return 'changed'
  // After Git, which can take long, so that it also sees what was written meanwhile.
  const now = holds(path, () => {}, platform)
  if (now === null) return 'changed'
  // Not all of it can be read, as with another disk inside: nobody can say what would go.
  if (!now.whole || !now.movable) return 'refused'
  if (now.files !== folder.files || now.mark !== folder.mark) return 'changed'
  if (platform === 'win32') return isOpenOnWindows(path, now.programs) ? 'in-use' : null
  // After the walk, so that a program that started during it is seen as well.
  const paths = open()
  return paths === null || openIn(paths, real(dirname(path)), basename(path)) ? 'in-use' : null
}
