import { lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { retrying } from './recovery/files'
import type { ProviderSessionOf } from './db/conversation-tree'

export interface ProviderFile {
  readonly path: string
  readonly kind: 'file' | 'folder'
  readonly bytes: number
}

export interface MemoryNote {
  readonly path: string
  /** Its `name` front-matter, else the file name without `.md`. */
  readonly name: string
  readonly description: string | null
  readonly bytes: number
}

export function frontMatterOf(text: string): {
  readonly name: string | null
  readonly description: string | null
  readonly originSessionId: string | null
} {
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1] ?? ''
  const field = (key: string, indented: boolean): string | null => {
    const at = new RegExp(`^${indented ? '[ \\t]+' : ''}${key}:[ \\t]*(.+?)[ \\t]*$`, 'm').exec(
      block,
    )?.[1]
    if (at === undefined) return null
    const unquoted = /^(["'])(.*)\1$/.exec(at)?.[2] ?? at
    return unquoted === '' ? null : unquoted
  }
  return {
    name: field('name', false),
    description: field('description', false),
    originSessionId: field('originSessionId', true),
  }
}

/** A file or folder a removal left, with why, in words a person reads. */
export interface FileLeft {
  readonly path: string
  readonly why: string
}

/**
 * Removes `paths` from `home`, each checked again first to be in it and not a link, and retried
 * while another program briefly holds it; answers what it left. One already gone is not left.
 *
 * With `stillToGo`, each attempt first asks it again, in the same synchronous step as the removal,
 * and a path it no longer answers for stays where it is: what names it may change between attempts.
 */
export async function removeFromHome(
  home: string,
  paths: readonly string[],
  stillToGo?: (path: string) => boolean,
): Promise<FileLeft[]> {
  const left: FileLeft[] = []
  for (const path of paths) {
    if (entryAt(home, path) === null) {
      if (isThere(path)) {
        left.push({ path, why: 'it changed since the list was read, so BroCrew left it' })
      }
      continue
    }
    try {
      await retrying(
        stillToGo === undefined
          ? () => rm(path, { recursive: true, force: true })
          : async () => {
              if (stillToGo(path)) rmSync(path, { recursive: true, force: true })
            },
      )
    } catch (error) {
      left.push({ path, why: whyNotRemoved(error) })
    }
  }
  return left
}

function isThere(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function whyNotRemoved(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
    return 'another program has it open, or this user may not remove it'
  }
  return `it could not be removed (${code ?? 'an error'})`
}

/**
 * What is at `path`, when it is inside `home` (by its spelling and where it really is) and is a
 * file or a folder rather than a link; null otherwise, or when nothing is there.
 */
export function entryAt(home: string, path: string): ProviderFile | null {
  const lexicalHome = resolve(home)
  const lexical = resolve(path)
  if (!lexical.startsWith(lexicalHome + sep)) return null
  let stats
  try {
    stats = lstatSync(lexical)
  } catch {
    return null
  }
  if (stats.isSymbolicLink() || !(stats.isFile() || stats.isDirectory())) return null
  try {
    if (!realpathSync.native(lexical).startsWith(realpathSync.native(lexicalHome) + sep)) {
      return null
    }
  } catch {
    return null
  }
  return stats.isFile()
    ? { path: lexical, kind: 'file', bytes: stats.size }
    : { path: lexical, kind: 'folder', bytes: bytesIn(lexical) }
}

/**
 * What `pathsOf` names for each of `sessions` that is a real file or folder inside `home`
 * ({@link entryAt}), in the order named, each path once. A session whose id is not one path
 * segment is skipped: its id would name something outside its own files. Each provider says where
 * its files are; this says which of them are there to be shown and removed.
 */
export function providerFilesOf(
  home: string,
  sessions: readonly ProviderSessionOf[],
  pathsOf: (session: ProviderSessionOf) => Iterable<string>,
): ProviderFile[] {
  const files = new Map<string, ProviderFile>()
  for (const session of sessions) {
    if (!isOneSegment(session.sessionId)) continue
    for (const path of pathsOf(session)) {
      if (files.has(path)) continue
      const found = entryAt(home, path)
      if (found !== null) files.set(path, found)
    }
  }
  return [...files.values()]
}

/** Links are not followed. */
function bytesIn(folder: string): number {
  let total = 0
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return 0
  }
  for (const name of names) {
    const path = join(folder, name)
    try {
      const stats = lstatSync(path)
      if (stats.isFile()) total += stats.size
      else if (stats.isDirectory()) total += bytesIn(path)
    } catch {
      // Skip an entry that cannot be stat'ed, such as one removed since the listing.
    }
  }
  return total
}

export function isOneSegment(value: string): boolean {
  return value !== '' && value !== '.' && value !== '..' && !/[\\/\0]/.test(value)
}
