import { homedir } from 'node:os'
import path from 'node:path'
import {
  MAX_MESSAGE_PATH_LENGTH,
  type MessagePath,
  type OpenMessagePathResult,
  type RevealResult,
} from '../shared/runtime-ipc'
import { afterTheHome } from '../shared/home-spelling'
import { plainPromises } from '@brobot2/runtime/plain-files'

/**
 * Paths written in a message, drawn as links. The renderer sends the text as written; main
 * resolves the path, again on each press, and decides whether a press opens it or only
 * shows it.
 */

export interface MessagePathPlace {
  readonly home: string
  readonly platform: NodeJS.Platform
  readonly fs: {
    lstat(at: string): Promise<{ isFile(): boolean; isDirectory(): boolean; mode: number }>
    realpath(at: string): Promise<string>
  }
}

export const THIS_COMPUTER: MessagePathPlace = {
  home: homedir(),
  platform: process.platform,
  fs: plainPromises,
}

/**
 * The document types a press opens in their default app, by extension. A browser runs the scripts
 * in HTML, SVG and XML, and the older Office formats and RTF can carry macros, so none of them is
 * here, and no program, script, shortcut or bundle is.
 */
export const OPENS_IN_ITS_APP: ReadonlySet<string> = new Set([
  'txt',
  'md',
  'markdown',
  'log',
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'heic',
  'csv',
  'tsv',
  'json',
  'yaml',
  'yml',
  'docx',
  'xlsx',
  'pptx',
  'odt',
  'ods',
  'odp',
  'pages',
  'numbers',
  'key',
])

const WINDOWS_DRIVE_ROOT = /^[A-Za-z]:[\\/]/
const ANY_EXECUTE_BIT = 0o111
/** A name with no folder in it, which stands for a file of the working folder. */
const ON_ITS_OWN = /^(?!~)[^/\\]+$/

/**
 * The path the text names, or null: an absolute path, one written from the home (`~`), or
 * one relative to the working folder. On Windows an absolute path must start at a drive
 * root. Paths starting `\\` or `//` (shares, devices, `\\?\`) are refused so that drawing a
 * message does not open a UNC share or a pipe, and a colon after the drive (a stream) is refused.
 */
export function messagePathOf(
  text: string,
  workingFolder: string | null,
  place: Pick<MessagePathPlace, 'home' | 'platform'>,
): string | null {
  const said = text.trim()
  if (said === '' || said.length > MAX_MESSAGE_PATH_LENGTH || said.includes('\0')) return null
  const windows = place.platform === 'win32'
  const paths = windows ? path.win32 : path.posix
  const fromTheHome = afterTheHome(said, place.platform)
  if (fromTheHome === '') return place.home
  if (fromTheHome !== null) {
    if (windows && fromTheHome.includes(':')) return null
    return paths.join(place.home, fromTheHome)
  }
  if (said.startsWith('~')) return null
  if (windows) {
    const afterTheDrive = WINDOWS_DRIVE_ROOT.test(said) ? said.slice(2) : said
    if (afterTheDrive.includes(':') || said.startsWith('\\') || said.startsWith('//')) return null
    if (WINDOWS_DRIVE_ROOT.test(said)) return paths.normalize(said)
    if (paths.isAbsolute(said)) return null
  } else if (said.startsWith('/')) {
    return paths.normalize(said)
  }
  if (workingFolder === null || workingFolder === '') return null
  return paths.resolve(workingFolder, said)
}

interface WhatIsThere {
  readonly kind: 'file' | 'folder'
  /** The path with every link followed: what a press would open. */
  readonly real: string
  readonly opens: boolean
}

/** What is at the path a text names; a name on its own is nothing where a link leads it outside. */
async function whatIsAt(
  text: string,
  workingFolder: string | null,
  absolute: string,
  place: MessagePathPlace,
): Promise<WhatIsThere | null> {
  const paths = place.platform === 'win32' ? path.win32 : path.posix
  let real: string
  let info: { isFile(): boolean; isDirectory(): boolean; mode: number }
  try {
    real = await place.fs.realpath(absolute)
    info = await place.fs.lstat(real)
    if (workingFolder !== null && ON_ITS_OWN.test(text.trim())) {
      const from = paths.relative(await place.fs.realpath(workingFolder), real)
      if (from.split(paths.sep)[0] === '..' || paths.isAbsolute(from)) return null
    }
  } catch {
    return null
  }
  const kind = info.isDirectory() ? 'folder' : info.isFile() ? 'file' : null
  if (kind === null) return null
  // Judge the link's target, not its name: a link named like a document may point at a
  // program. A folder (an app bundle included) is never opened, and outside Windows neither
  // is a file with any execute bit.
  const type = paths.extname(real).slice(1).toLowerCase()
  const runnable = place.platform !== 'win32' && (info.mode & ANY_EXECUTE_BIT) !== 0
  return { kind, real, opens: kind === 'file' && !runnable && OPENS_IN_ITS_APP.has(type) }
}

export async function resolveMessagePaths(
  texts: readonly string[],
  workingFolder: string | null,
  place: MessagePathPlace,
  { mayOpen }: { mayOpen: boolean },
): Promise<MessagePath[]> {
  return Promise.all(
    texts.map(async (text): Promise<MessagePath> => {
      const absolute = messagePathOf(text, workingFolder, place)
      const there = absolute === null ? null : await whatIsAt(text, workingFolder, absolute, place)
      if (absolute === null || there === null) return { text, found: false }
      const paths = place.platform === 'win32' ? path.win32 : path.posix
      return {
        text,
        found: true,
        absolute,
        name: paths.basename(absolute) || absolute,
        kind: there.kind,
        opens: mayOpen && there.opens,
      }
    }),
  )
}

/** A press resolves and judges the path again now rather than trusting what was drawn. */
export async function openMessagePath(
  text: string,
  workingFolder: string | null,
  place: MessagePathPlace,
  doors: {
    /** Gives a file the id a window's panel reads it by; null where the panel can't show it. */
    panel?(absolute: string, real: string): Promise<string | null>
    open?(real: string): Promise<string>
    reveal?(absolute: string): void
  },
): Promise<OpenMessagePathResult> {
  const absolute = messagePathOf(text, workingFolder, place)
  if (absolute === null) return { ok: false, reason: 'no-path' }
  const there = await whatIsAt(text, workingFolder, absolute, place)
  if (there === null) return { ok: false, reason: 'gone' }
  const resourceId = there.kind === 'file' ? await doors.panel?.(absolute, there.real) : null
  if (resourceId != null) return { ok: true, did: 'panel', resourceId }
  if (there.opens && doors.open !== undefined) {
    // What was judged is what is opened: the path with its links followed.
    const failed = await doors.open(there.real).catch((error: unknown) => String(error))
    return failed === '' ? { ok: true, did: 'opened' } : { ok: false, reason: 'failed' }
  }
  if (doors.reveal === undefined) return { ok: false, reason: 'failed' }
  doors.reveal(absolute)
  return { ok: true, did: 'shown' }
}

/** Shows the resolved path, links unfollowed, in the file manager; never opens it. */
export async function revealMessagePath(
  text: string,
  workingFolder: string | null,
  place: MessagePathPlace,
  reveal: ((absolute: string) => void) | undefined,
): Promise<RevealResult> {
  const absolute = messagePathOf(text, workingFolder, place)
  if (absolute === null) return { ok: false, reason: 'no-path' }
  if ((await whatIsAt(text, workingFolder, absolute, place)) === null)
    return { ok: false, reason: 'gone' }
  reveal?.(absolute)
  return { ok: true, path: absolute }
}
