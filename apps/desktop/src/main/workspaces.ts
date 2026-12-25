import { BROBOT_FOLDER_SIGNS } from './workspace-signs'
import { writeAtomicallySync } from '@brobot2/runtime/atomic-write'
import { isInside } from '@brobot2/shared/paths'
import { PACKAGED_WORKSPACE_LIST } from './workspace-routing'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { WorkspaceFolderVerdict, WorkspaceRow, WorkspaceState } from '../shared/workspaces'
import {
  DATA_FOLDER,
  DEFAULT_WORKSPACE_NAME,
  WORKSPACE_FILE,
  WORKSPACE_NAME_MAX,
} from './data-folder'
import { insideBySpelling, samePath } from './same-folder'
import { withWorkspaceListWrite } from './workspace-routing-store'

export interface ListedWorkspace {
  readonly path: string
  readonly lastOpenedAt: number
}

/**
 * Packaged and development builds keep separate list files beside the default data folder;
 * a hidden launch keeps its own in its data folder.
 */
export function workspaceListFile(where: {
  readonly appData: string
  readonly userData: string
  readonly hidden: boolean
  readonly packaged?: boolean
}): string {
  return where.hidden
    ? join(where.userData, 'workspaces.json')
    : join(
        where.appData,
        DATA_FOLDER[0],
        where.packaged ? PACKAGED_WORKSPACE_LIST : 'workspaces.json',
      )
}

/** The newest list format this build writes; a newer one is left as it is. */
const LIST_VERSION = 1

/** A list file's rows as they were read — any field this build does not know is kept. */
type ListRow = ListedWorkspace & Record<string, unknown>

function rowsOf(said: unknown): ListRow[] {
  const rows =
    typeof said === 'object' && said !== null ? (said as { workspaces?: unknown }).workspaces : null
  if (!Array.isArray(rows)) return []
  return rows.filter(
    (row: unknown): row is ListRow =>
      typeof row === 'object' &&
      row !== null &&
      typeof (row as { path?: unknown }).path === 'string' &&
      (row as { path: string }).path !== '' &&
      typeof (row as { lastOpenedAt?: unknown }).lastOpenedAt === 'number',
  )
}

/** The workspaces a list's parsed JSON names, for a reader that did its own reading. */
export function workspacesIn(said: unknown): ListedWorkspace[] {
  return rowsOf(said).map(({ path, lastOpenedAt }) => ({ path, lastOpenedAt }))
}

/** The list in `file`, for the chooser: nothing for a file that is not there or not one it can read. */
export function readWorkspaceList(file: string): ListedWorkspace[] {
  try {
    return rowsOf(JSON.parse(readFileSync(file, 'utf8'))).map(({ path, lastOpenedAt }) => ({
      path,
      lastOpenedAt,
    }))
  } catch {
    return []
  }
}

/**
 * The list in `file`, to be written again: a missing file or invalid JSON reads as empty, and
 * rows without a path and an open time are dropped. An unreadable file or a newer format throws,
 * so that list is not overwritten with one row.
 */
function readToRewrite(file: string): ListRow[] {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  let said: unknown
  try {
    said = JSON.parse(text)
  } catch {
    return []
  }
  const version =
    typeof said === 'object' && said !== null ? (said as { version?: unknown }).version : undefined
  if (typeof version === 'number' && version > LIST_VERSION) {
    throw new Error(`the workspace list is a newer one (version ${String(version)})`)
  }
  return rowsOf(said)
}

function writeWhole(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeAtomicallySync(file, content)
}

/** A temporary file a write left (a kill inside it) is taken away after this long. */
const STALE_TEMPORARY_MS = 60_000

function writeWorkspaceList(file: string, workspaces: readonly ListRow[], now: number): void {
  writeAtomicallySync(file, `${JSON.stringify({ version: LIST_VERSION, workspaces }, null, 2)}\n`)
  const name = basename(file)
  try {
    for (const entry of readdirSync(dirname(file))) {
      if (!entry.startsWith(`${name}.`) || !/\.(?:\d+|[0-9a-f]{12})\.tmp$/.test(entry)) continue
      const left = join(dirname(file), entry)
      if (now - statSync(left).mtimeMs > STALE_TEMPORARY_MS) rmSync(left, { force: true })
    }
  } catch {
    // A leftover that cannot be taken away now is taken at the next write.
  }
}

/**
 * `folder` spelled as the started BroBot will see it. On macOS and Linux links are resolved
 * as Chromium resolves `--user-data-dir` (`/tmp/x` becomes `/private/tmp/x`). On Windows it
 * is left as typed: resolving a mapped drive gives a network path, and the gate's pipe is
 * named by the spelling.
 */
export function asStartedOn(folder: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return folder
  try {
    return realpathSync.native(folder)
  } catch {
    return folder
  }
}

/**
 * Puts `path` first, with `now` as its open time. Matches by spelling only ({@link samePath}),
 * so no other listed folder is read and an unreachable one cannot stall it.
 */
export function rememberWorkspace(file: string, path: string, now: number): void {
  withWorkspaceListWrite(file, () => {
    const others = readToRewrite(file).filter((one) => !samePath(one.path, path))
    writeWorkspaceList(file, [{ path, lastOpenedAt: now }, ...others], now)
  })
}

/** Take `path` off the list. Its folder is left as it is. */
export function forgetWorkspace(file: string, path: string, now: number): void {
  withWorkspaceListWrite(file, () => {
    writeWorkspaceList(
      file,
      readToRewrite(file).filter((one) => !samePath(one.path, path)),
      now,
    )
  })
}

/**
 * Must match `NESTED_USERDATA_SIGNS` in `scripts/lib/clean-base.mjs`; a test checks the two
 * lists agree.
 */
export { BROBOT_FOLDER_SIGNS } from './workspace-signs'

export function isBroBotsFolder(folder: string): boolean {
  return BROBOT_FOLDER_SIGNS.some((sign) => existsSync(join(folder, sign)))
}

/**
 * Entries that still count as empty: OS clutter, plus the `workspace.json` and starting theme
 * a new workspace gets before its first start, so a workspace whose first start failed can
 * still be opened.
 */
function isNothingOfAnyones(entry: string): boolean {
  return (
    entry === '.DS_Store' ||
    entry === 'Thumbs.db' ||
    entry === 'desktop.ini' ||
    entry === WORKSPACE_FILE ||
    /^workspace\.json\.(?:\d+|[0-9a-f]{12})\.tmp$/.test(entry) ||
    entry === 'active-theme.json' ||
    /^active-theme\.json\.(?:\d+\.[0-9a-f-]+|[0-9a-f]{12})\.tmp$/.test(entry)
  )
}

/** `path` as the disk has it: its nearest existing folder resolved through every link, and the rest. */
function onTheDisk(path: string): string {
  let existing = path
  const rest: string[] = []
  while (!existsSync(existing) && dirname(existing) !== existing) {
    rest.unshift(basename(existing))
    existing = dirname(existing)
  }
  try {
    return join(realpathSync(existing), ...rest)
  } catch {
    return path
  }
}

/** A folder a cloud service syncs: its database would be copied while BroBot writes it. */
const CLOUD_SYNCED =
  /[\\/]Library[\\/](Mobile Documents|CloudStorage)[\\/]|[\\/](OneDrive|Dropbox|Google Drive|iCloud Drive)( - [^\\/]+| \([^\\/]+\))?([\\/]|$)/i

/**
 * Whether `folder` may be a workspace. It must already be one, or be empty (or absent when
 * `toMake`). Refused inside another workspace (checked on disk, through links) or inside a
 * listed one (by spelling only, so an unreachable share cannot block), and on a Windows UNC
 * path (`\\server\share`), where SQLite cannot keep a database whole. A cloud-synced folder
 * is only warned about.
 */
export function checkWorkspaceFolder(
  folder: string,
  options: {
    readonly toMake: boolean
    readonly listed: readonly string[]
    readonly platform: NodeJS.Platform
  },
): WorkspaceFolderVerdict {
  const path = resolve(folder)
  let exists = false
  let isDirectory = false
  try {
    const seen = statSync(path)
    exists = true
    isDirectory = seen.isDirectory()
  } catch {
    // Not there.
  }
  const isBroBots = isDirectory && isBroBotsFolder(path)
  const real = onTheDisk(path)
  const warning = CLOUD_SYNCED.test(real) ? 'Cloud-synced folder. Choose another folder.' : null
  const verdict = (refusal: string | null): WorkspaceFolderVerdict => ({
    path,
    ok: refusal === null,
    refusal,
    warning: refusal === null ? warning : null,
    exists,
    isBroBots,
  })
  if (options.platform === 'win32' && /^[\\/]{2}/.test(folder)) {
    return verdict('A workspace cannot be on a network share. Choose a folder on this computer.')
  }
  if (exists && !isDirectory) return verdict(`This is a file, not a folder: ${path}`)
  if (!exists && !options.toMake) return verdict(`Not found — ${path}`)
  for (let above = dirname(real); ; above = dirname(above)) {
    if (isBroBotsFolder(above)) return verdict(`This folder is inside the workspace ${above}.`)
    if (dirname(above) === above) break
  }
  const inside = options.listed.find((one) =>
    [path, real].some((spelling) => insideBySpelling(spelling, one, options.platform)),
  )
  if (inside !== undefined) return verdict(`This folder is inside the workspace ${inside}.`)
  if (exists && !isBroBots) {
    let entries: string[]
    try {
      entries = readdirSync(path)
    } catch (error) {
      return verdict(`BroCrew cannot read this folder: ${(error as Error).message}`)
    }
    if (entries.some((entry) => !isNothingOfAnyones(entry))) {
      return verdict('Choose an empty folder or an existing BroCrew workspace.')
    }
  }
  return verdict(null)
}

/** A name as a person typed it, made one that may be shown: `null` when nothing is left. */
export function aWorkspaceName(typed: string): string | null {
  const shown = [...typed.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()]
    .slice(0, WORKSPACE_NAME_MAX)
    .join('')
  return shown === '' ? null : shown
}

/**
 * The names Windows keeps for devices, which no file or folder may have: Windows reads the name
 * before its first dot, so `nul.txt` is `nul`.
 */
const RESERVED_ON_WINDOWS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*(\..*)?$/i

/**
 * A name made a folder's name: no character a file system refuses, no trailing dot or space, none
 * of the names Windows keeps for devices, and short enough for any disk (100 bytes).
 */
function aFolderName(name: string): string {
  let safe = name
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim()
  if (safe === '') return 'Workspace'
  if (RESERVED_ON_WINDOWS.test(safe)) safe = `Workspace ${safe}`
  while (Buffer.byteLength(safe) > 100) safe = [...safe].slice(0, -1).join('')
  return safe.replace(/[. ]+$/, '')
}

/** Where new workspaces go unless the person chooses: `~/BroBot workspaces/`. */
export const NEW_WORKSPACES_FOLDER = 'BroBot workspaces'

/**
 * The folder a new workspace named `name` is offered: `<home>/BroBot workspaces/<name>`, or
 * `<name> 2`, `<name> 3`… when that one is taken (there, and not empty).
 */
export function folderForANewWorkspace(home: string, name: string): string {
  const base = join(home, NEW_WORKSPACES_FOLDER, aFolderName(name))
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? base : `${base} ${String(n)}`
    if (!existsSync(candidate)) return candidate
    try {
      if (readdirSync(candidate).every(isNothingOfAnyones)) return candidate
    } catch {
      // Not a folder: the next name.
    }
  }
}

export async function makeWorkspaceFolder(folder: string, name: string): Promise<void> {
  mkdirSync(folder, { recursive: true })
  nameWorkspace(folder, name)
}

/** Only the explicit create action may give a configured workspace its first database. */
export function createFirstWorkspaceDatabase(folder: string): void {
  writeFileSync(join(folder, 'brobot2.sqlite'), '', { flag: 'wx', mode: 0o600 })
}

export function nameWorkspace(folder: string, name: string): void {
  writeWhole(join(folder, WORKSPACE_FILE), `${JSON.stringify({ name }, null, 2)}\n`)
}

/**
 * Built from scratch so nothing of this launch (such as a debugging port) carries over. A
 * hidden (test) launch opens the new one hidden too, so tests never show a window, and a launch
 * kept from the keychain opens one that is kept from it as well.
 */
export function argumentsToOpen(
  folder: string,
  how: {
    readonly packaged: boolean
    readonly appPath: string
    readonly hidden: boolean
    readonly mockKeychain: boolean
  },
): string[] {
  return [
    ...(how.packaged ? [] : [how.appPath]),
    `--user-data-dir=${folder}`,
    ...(how.hidden ? ['--brobot-hidden'] : []),
    ...(how.mockKeychain ? ['--use-mock-keychain'] : []),
  ]
}

/**
 * On macOS and Linux `/bin/sh` backgrounds it and exits, so the system adopts it: the memory
 * watch walks this app's process tree from `ps` and would count the new workspace as one of its
 * agents. Windows starts it directly; the watch reads no `ps` table there. The executable and
 * arguments go in as shell parameters, never the script, so a folder name is never run.
 */
export function howToStart(
  executable: string,
  args: readonly string[],
  platform: NodeJS.Platform,
): { readonly command: string; readonly args: readonly string[] } {
  if (platform === 'win32') return { command: executable, args }
  return {
    command: '/bin/sh',
    args: ['-c', '"$0" "$@" </dev/null >/dev/null 2>&1 &', executable, ...args],
  }
}

async function ownName(folder: string): Promise<string | null> {
  try {
    return ownNameIn(JSON.parse(await readFile(join(folder, WORKSPACE_FILE), 'utf8')) as unknown)
  } catch {
    return null
  }
}

export function ownNameIn(said: unknown): string | null {
  const name =
    typeof said === 'object' && said !== null ? (said as { name?: unknown }).name : undefined
  return typeof name === 'string' ? aWorkspaceName(name) : null
}

export async function workspaceNameOf(
  folder: string,
  isDefault: boolean,
  there = true,
  own: (folder: string) => Promise<string | null> = ownName,
): Promise<string> {
  const segment = aWorkspaceName(basename(resolve(folder)))
  return (
    (there ? await own(folder) : null) ?? (isDefault ? DEFAULT_WORKSPACE_NAME : (segment ?? folder))
  )
}

async function isThere(folder: string): Promise<boolean> {
  try {
    await stat(folder)
    return true
  } catch {
    return false
  }
}

/**
 * Includes this workspace even when it is not listed (a hidden launch). The file system is
 * queried asynchronously so a disk that does not answer cannot hold up the window.
 */
export async function workspaceRows(options: {
  readonly listed: readonly ListedWorkspace[]
  readonly thisOne: string
  readonly defaultFolder: string
  readonly ask: (folder: string) => Promise<'open' | 'closed' | 'unknown'>
}): Promise<WorkspaceRow[]> {
  const listed = [...options.listed].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
  const rows: { path: string; lastOpenedAt: number | null }[] = listed.some((one) =>
    samePath(one.path, options.thisOne),
  )
    ? listed
    : [{ path: options.thisOne, lastOpenedAt: null }, ...listed]
  return Promise.all(
    rows.map(async (row): Promise<WorkspaceRow> => {
      const isThisOne = samePath(row.path, options.thisOne)
      const isDefault = samePath(row.path, options.defaultFolder)
      const there = isThisOne || (await isThere(row.path))
      const state: WorkspaceState = isThisOne
        ? 'open'
        : !there
          ? 'missing'
          : await options.ask(row.path)
      const name = await workspaceNameOf(row.path, isDefault, there)
      return {
        path: row.path,
        name,
        isDefault,
        isThisOne,
        state,
        lastOpenedAt: row.lastOpenedAt,
      }
    }),
  )
}

/** Whether `path` is `folder` or inside it, on the disk (through links). */
export function isWithin(path: string, folder: string): boolean {
  const inner = onTheDisk(resolve(path))
  const outer = onTheDisk(resolve(folder))
  return isInside(outer, inner)
}
