import { readlinkSync, realpathSync } from 'node:fs'
import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { WorkspaceDeleted, WorkspaceDeleteVerdict } from '../shared/workspaces'
import { EXPORTS_DIRNAME } from '../../../../scripts/lib/data-folder.mjs'
import { isAncestor, trustedAnchor, whereItStands } from '../../../../scripts/lib/path-anchors.mjs'
import { isPastedImageName } from '../shared/pasted-images'
import { PASTED_PART, isSentFileFolderName, pastedImagesRoot } from './runtime/pasted-image'
import { WORKSPACE_DIRNAME } from './runtime/workspace'
import { isAProfilesWork, providerDefinitions, workspaceInstructionNames } from './providers/index'
import { PROVIDER_HOMES_DIRNAME } from './profiles'
import { insideBySpelling, sameFolder, samePath } from './same-folder'
import { asStartedOn, BROBOT_FOLDER_SIGNS, forgetWorkspace, isBroBotsFolder } from './workspaces'

/**
 * Deletes a workspace by moving its folder, and its <folder>-pasted-images sibling when that
 * holds only pasted pictures, to the system Trash; nothing here removes a file. `check` holds
 * the refusal rules.
 */

/** The instructions BroBot writes into a workspace's working folder: not the person's. */
const INSTRUCTIONS = new Set(workspaceInstructionNames)

/** What a system leaves in a folder nobody put there — and macOS's `._` twins on a disk of another kind. */
const THE_SYSTEMS = new Set([
  '.DS_Store',
  '.localized',
  '.apdisk',
  'Icon\r',
  'Thumbs.db',
  'desktop.ini',
])
const isTheSystems = (name: string): boolean => THE_SYSTEMS.has(name) || name.startsWith('._')

/** What the delete is checked against: the app's facts, handed in so a test can give its own. */
export interface DeleteContext {
  readonly listed: readonly string[]
  readonly thisOne: string
  readonly defaultFolder: string
  /** trustedAnchor reads the home and provider folders a delete may never touch from these. */
  readonly home: string
  readonly env: NodeJS.ProcessEnv
  /** The directory this app runs from: never taken with a folder. */
  readonly cwd: string
  readonly platform: NodeJS.Platform
  /** Whether a BroBot runs on a folder now: its gate, asked. */
  readonly ask: (folder: string) => Promise<'open' | 'closed' | 'unknown'>
  /** A refusal for a folder this launch may not touch (a hidden launch's), or `null`. */
  readonly outOfReach: (folder: string) => string | null
}

/** A verdict, with what the delete itself needs: the list's spelling and its rows. */
type Checked =
  | (Extract<WorkspaceDeleteVerdict, { ok: true }> & {
      readonly listedAs: string
      /** Every row of the list that is this folder: its own, and any other spelling of it. */
      readonly rows: readonly string[]
    })
  | Extract<WorkspaceDeleteVerdict, { ok: false }>

const refused = (refusal: string): Extract<WorkspaceDeleteVerdict, { ok: false }> => ({
  ok: false,
  refusal,
})

/** How long a folder is waited on to say what it is: a share that is gone never answers. */
const IDENTITY_WAIT_MS = 3_000

/**
 * A lookup that times out keeps running and, on a dead share, holds one of Node's few file
 * threads, so asks of the same key share one lookup and do not start another.
 */
const stillAsking = new Map<string, Promise<unknown>>()

/** `ask()`, shared with any ask of the same `key` still running, and waited on for a while at most. */
async function askedOnce<T>(key: string, ask: () => Promise<T>, late: T): Promise<T> {
  let asking = stillAsking.get(key) as Promise<T> | undefined
  if (asking === undefined) {
    const started = ask()
    asking = started
    stillAsking.set(key, started)
    void started.then(() => stillAsking.delete(key))
  }
  let timer: NodeJS.Timeout | undefined
  const waited = new Promise<T>((settle) => {
    timer = setTimeout(() => settle(late), IDENTITY_WAIT_MS)
  })
  try {
    return await Promise.race([asking, waited])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * What `path` is — device and 64-bit file id — asked without blocking, and waited on for a few
 * seconds at most; `null` when it cannot say (not there, no answer, or a disk with no file ids).
 */
async function identityOf(path: string): Promise<string | null> {
  return askedOnce(
    `stat:${path}`,
    () =>
      stat(path, { bigint: true }).then(
        (seen) => (seen.ino === 0n ? null : `${String(seen.dev)}:${String(seen.ino)}`),
        () => null,
      ),
    null,
  )
}

/**
 * Real path with every link followed; null when it is not there, undefined when it does not
 * answer within the wait.
 */
async function whereItIs(folder: string): Promise<string | null | undefined> {
  return askedOnce<string | null | undefined>(
    `realpath:${folder}`,
    () =>
      realpath(folder).then(
        (real) => real,
        (error: NodeJS.ErrnoException) => {
          // ⚑ A path that leads to no folder — gone, through a file, a loop, or too long to be one.
          if (['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG'].includes(error.code ?? '')) return null
          // ⚑ Windows' `realpath` refuses some drives that are there (a RAM disk, a cloud drive's):
          // the folder is, and its identity says which, under the spelling it has.
          if (error.code === 'EISDIR') return resolve(folder)
          return undefined
        },
      ),
    undefined,
  )
}

/**
 * The list's row for `asked`: exact or as-started spelling first, then a case-folded spelling
 * confirmed by identity, then identity alone.
 */
async function listedSpelling(asked: string, listed: readonly string[]): Promise<string | null> {
  const started = asStartedOn(asked)
  const exactly = listed.find((one) => one === asked || one === started)
  if (exactly !== undefined) return exactly
  const folded = listed.find((one) => samePath(one, asked) || samePath(one, started))
  if (folded !== undefined) return sameFolder(folded, asked) ? folded : null
  const it = await identityOf(asked)
  if (it === null) return null
  for (const one of listed) if ((await identityOf(one)) === it) return one
  return null
}

/**
 * Whether a browser holds `folder` now, by Chromium's own lock (`SingletonLock`, a link to
 * `<host>-<pid>`), which every running BroBot takes before anything else. ⚑ On macOS and Linux;
 * Windows keeps no such link.
 */
function aBrowserHolds(folder: string): 'open' | 'closed' | null {
  let said: string
  try {
    said = readlinkSync(join(folder, 'SingletonLock'))
  } catch (error) {
    // No lock: nothing runs on it. One that cannot be read says nothing, and the gate decides.
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'closed' : null
  }
  const named = /-(\d+)$/.exec(said)
  const pid = Number(named?.[1])
  if (named === null || !Number.isSafeInteger(pid) || pid <= 0) return null
  // ⚑ Its process, whatever host it names: this Mac renamed since the lock was taken, or a copy
  // from another computer, is open only while that process runs here (card 1647).
  try {
    process.kill(pid, 0)
    return 'open'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH' ? 'closed' : 'open'
  }
}

/**
 * The gate can fail open (a BroBot runs without its socket), so off Windows Chromium's lock is
 * also read when the gate does not say open; a lock naming a live process refuses.
 */
async function runsOn(folder: string, context: DeleteContext): Promise<string | null> {
  const gate = await context.ask(folder)
  const lock = gate !== 'open' && context.platform !== 'win32' ? aBrowserHolds(folder) : null
  if (gate === 'open' || lock === 'open') {
    return 'This workspace is open. Quit it first, then delete it.'
  }
  if (gate === 'unknown' && lock === null) {
    return 'BroCrew cannot tell whether this workspace is open. Quit it if it is, then try again.'
  }
  return null
}

/** The anchor's names for the folders it guards, in a person's words. */
const PLAIN_WORDS: readonly (readonly [string | RegExp, string])[] = [
  ['your home directory', 'your home folder'],
  ...Object.values(providerDefinitions).flatMap((definition) => definition.deletionWords),
  ['the directory this was run from', 'the folder BroCrew runs from'],
  ['is, or contains,', 'is, or holds,'],
  [' contains ', ' holds '],
  [/is owned by uid \d+, not by uid \d+/g, 'belongs to another account'],
  ['resolves to the filesystem root', 'is the top of the disk'],
  ['could not be resolved', 'could not be read'],
]

/**
 * Why the anchor refused `folder`, as a sentence for a person: `This folder …`. ⚑ The anchor names
 * the folder as the disk spells it, so that spelling is the one replaced.
 */
function inPlainWords(why: string, folder: string): string {
  let real = folder
  try {
    real = realpathSync.native(folder)
  } catch {
    // The anchor could not read it either, and says so.
  }
  let said = why.startsWith(`${real} `) ? `This folder ${why.slice(real.length + 1)}` : why
  // ⚑ The words, never the folder a sentence names: its path, in brackets at the end, stays as it is.
  const named = /\s\((\/|[A-Za-z]:\\).*\)$/.exec(said)
  const path = named === null ? '' : said.slice(named.index)
  said = named === null ? said : said.slice(0, named.index)
  for (const [from, to] of PLAIN_WORDS) said = said.replaceAll(from, to)
  return `${said.replace(/^the target /, 'This folder ')}${path}.`
}

/** Where `real` stands against a workspace that is never deleted: a refusal, or `null`. */
function againstAWorkspace(real: string, folder: string, what: string): string | null {
  const where = whereItStands(real, folder)
  if (where === 'is') return `This folder is ${what}.`
  if (where === 'holds') return `This folder holds ${what}: ${folder}`
  if (where === 'inside') return `This folder is inside ${what}: ${folder}`
  return null
}

/** Gone, or not this account's to read: the only failures a walk may pass over. */
const mayNotRead = (error: unknown): boolean =>
  ['ENOENT', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')

/**
 * What the folder holds, read without following a link and without blocking: its size, or a
 * refusal — a folder below it with a sign of a workspace, or another disk mounted inside it.
 */
async function whatItHolds(
  root: string,
  device: bigint,
): Promise<
  { bytes: number; files: number; workingFiles: number; exports: number } | { refusal: string }
> {
  let bytes = 0
  let files = 0
  let workingFiles = 0
  let exports = 0
  const working = join(root, WORKSPACE_DIRNAME)
  const homes = join(root, PROVIDER_HOMES_DIRNAME)
  const exported = join(root, EXPORTS_DIRNAME)
  const folders = [root]
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    let names: string[]
    try {
      names = await readdir(folder)
    } catch (error) {
      // A part this account may not read holds no workspace its BroCrew runs: it goes with the rest.
      // Any other failure could hide one, so it refuses.
      if (mayNotRead(error)) continue
      return { refusal: `BroCrew cannot read part of this folder: ${folder}` }
    }
    if (folder !== root && names.some((name) => BROBOT_FOLDER_SIGNS.includes(name))) {
      return { refusal: `This folder holds another workspace: ${folder}` }
    }
    for (const name of names) {
      const path = join(folder, name)
      let seen
      try {
        seen = await lstat(path, { bigint: true })
      } catch (error) {
        // ⚑ Gone since it was listed (a browser's temporary file), or not ours to read: not counted.
        if (mayNotRead(error)) continue
        return { refusal: `BroCrew cannot read part of this folder: ${path}` }
      }
      if (seen.isDirectory()) {
        // ⛔ The Trash would take the other disk along, and emptying it would erase that disk's files.
        if (seen.dev !== device) {
          return { refusal: `Another disk is mounted inside this folder: ${path}` }
        }
        folders.push(path)
      } else {
        files += 1
        bytes += Number(seen.size)
        // The person's work: files in the working folder other than BroBot's instructions, plus a
        // profile's own files in its home, outside its provider folders.
        const its = folder === working && INSTRUCTIONS.has(name)
        const inAHome = isAncestor(homes, path) && isAProfilesWork(relative(homes, path).split(sep))
        if ((isAncestor(working, path) && !its) || inAHome) workingFiles += 1
        if (isAncestor(exported, path)) exports += 1
      }
    }
  }
  return { bytes, files, workingFiles, exports }
}

/**
 * Its pasted pictures' folder, when it goes with it: there, a real folder, and
 * holding nothing but BroBot's pasted pictures. Else `null`, and a warning when one is there but
 * holds something else.
 */
async function itsPastedImages(
  real: string,
): Promise<{ folder: string | null; bytes: number; files: number; warning: string | null }> {
  const folder = pastedImagesRoot(real)
  let seen
  try {
    seen = await lstat(folder)
  } catch {
    return { folder: null, bytes: 0, files: 0, warning: null }
  }
  const stays = {
    folder: null,
    bytes: 0,
    files: 0,
    warning: `Its pasted pictures’ folder holds something else, so it stays: ${folder}`,
  }
  if (!seen.isDirectory()) return stays
  try {
    let bytes = 0
    let files = 0
    for (const name of await readdir(folder)) {
      // A sent file's folder holds that file, and nothing but files.
      const sent = isSentFileFolderName(name)
      if (!sent && !isPastedImageName(name) && !PASTED_PART.test(name) && !isTheSystems(name)) {
        return stays
      }
      const one = await lstat(join(folder, name))
      if (sent && one.isDirectory()) {
        for (const inside of await readdir(join(folder, name))) {
          const file = await lstat(join(folder, name, inside))
          if (!file.isFile()) return stays
          bytes += file.size
          files += 1
        }
        continue
      }
      if (!one.isFile()) return stays
      bytes += one.size
      files += 1
    }
    return { folder, bytes, files, warning: null }
  } catch {
    return stays
  }
}

/** Whether `asked` may be deleted: a refusal in words, or its size and pasted pictures' folder. */
async function check(asked: string, context: DeleteContext): Promise<Checked> {
  // This window's own workspace is refused first, listed or not (a hidden launch lists none).
  if (sameFolder(asked, context.thisOne)) {
    return refused('This is the workspace this window runs on.')
  }
  const listedAs = await listedSpelling(asked, context.listed)
  if (listedAs === null) return refused(`This folder is not in the list of workspaces: ${asked}`)
  if (sameFolder(listedAs, context.thisOne)) {
    return refused('This is the workspace this window runs on.')
  }
  const outside = context.outOfReach(listedAs)
  if (outside !== null) return refused(outside)

  // ⛔ The reset's own anchor: not a home, not a provider's folder, nothing that holds one.
  const anchor = trustedAnchor(listedAs, {
    home: context.home,
    env: context.env,
    cwd: context.cwd,
    repoRoot: null,
  }) as { kind: 'trusted'; real: string } | { kind: 'absent' } | { kind: 'refused'; why: string }
  if (anchor.kind === 'absent') {
    return refused(`Not found — ${listedAs}. Remove it from the list instead.`)
  }
  if (anchor.kind === 'refused') return refused(inPlainWords(anchor.why, listedAs))
  const { real } = anchor

  // ⛔ Never with the workspace this window runs on, nor one that holds or sits inside the Default
  // workspace — by what the folders are. The Default workspace itself may go, like any other.
  for (const [folder, what, ownIsFine] of [
    [context.defaultFolder, 'the Default workspace', true],
    [context.thisOne, 'the workspace this window runs on', false],
  ] as const) {
    // ⚑ One that does not answer is skipped: what it holds or sits in, the walks below still catch.
    const theirs = await whereItIs(folder)
    if (theirs == null) continue
    if (ownIsFine && whereItStands(real, theirs) === 'is') continue
    const refusal = againstAWorkspace(real, theirs, what)
    if (refusal !== null) return refused(refusal)
  }
  // A listed link's spelling says nothing about where it leads, so each row is followed to its
  // real path and compared by identity; rows that are this same folder are collected, so each is
  // checked for open and taken off the list.
  const rows = [listedAs]
  for (const other of context.listed) {
    // ⛔ Its own row by its exact spelling only: a row spelled like it, case or `..` aside, may lead
    // somewhere else, and is followed like any other.
    if (other === listedAs) continue
    if ([listedAs, real].some((spelling) => insideBySpelling(other, spelling, context.platform))) {
      return refused(`This folder holds the workspace ${other}.`)
    }
    if ([listedAs, real].some((spelling) => insideBySpelling(spelling, other, context.platform))) {
      return refused(`This folder is inside the workspace ${other}.`)
    }
    // ⚑ Not there, or not answering: skipped. A workspace inside this folder, or one this folder
    // sits in, is still found by the walks below.
    const otherReal = await whereItIs(other)
    if (otherReal == null) continue
    const where = whereItStands(real, otherReal)
    // ⚑ On a disk without file ids every folder reads as the same one: a row counts as this folder
    // only when the folders agree too.
    if (where === 'is' && sameFolder(real, otherReal)) rows.push(other)
    if (where === 'holds') return refused(`This folder holds the workspace ${other}.`)
    if (where === 'inside') return refused(`This folder is inside the workspace ${other}.`)
  }
  // Nor inside any workspace, listed or not: the same upward walk `checkWorkspaceFolder` does on
  // open.
  for (let above = dirname(real); ; above = dirname(above)) {
    if (isBroBotsFolder(above)) return refused(`This folder is inside the workspace ${above}.`)
    if (dirname(above) === above) break
  }

  // ⛔ Not while it runs — asked before what it holds, so an open one is told so: by every row it
  // has, since Windows' gate is named by the spelling it was opened by.
  for (const row of rows) {
    const running = await runsOn(row, context)
    if (running !== null) return refused(running)
  }

  // ⛔ BroBot's: a sign of a workspace at its top.
  let names: string[]
  try {
    names = await readdir(real)
  } catch (error) {
    return refused(`BroCrew cannot read this folder: ${(error as Error).message}`)
  }
  if (!names.some((name) => BROBOT_FOLDER_SIGNS.includes(name) || name === 'workspace.json')) {
    return refused('This folder holds nothing of BroCrew’s. Remove it from the list instead.')
  }

  let device: bigint
  try {
    device = (await lstat(real, { bigint: true })).dev
  } catch {
    return refused(`Not found — ${listedAs}. Remove it from the list instead.`)
  }
  const held = await whatItHolds(real, device)
  if ('refusal' in held) return refused(held.refusal)
  const pasted = await itsPastedImages(real)
  return {
    ok: true,
    path: real,
    bytes: held.bytes + pasted.bytes,
    files: held.files + pasted.files,
    workingFiles: held.workingFiles,
    exports: held.exports,
    pastedImages: pasted.folder,
    warning: pasted.warning,
    listedAs,
    rows,
  }
}

export function whereDeletedFoldersGo(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'the Recycle Bin' : 'the Trash'
}

/** The verdict for the confirmation, without the internal fields. */
export async function deleteVerdict(
  asked: string,
  context: DeleteContext,
): Promise<WorkspaceDeleteVerdict> {
  const checked = await check(asked, context)
  if (!checked.ok) return checked
  const { path, bytes, files, workingFiles, exports, pastedImages, warning } = checked
  return { ok: true, path, bytes, files, workingFiles, exports, pastedImages, warning }
}

/**
 * Runs every check and the open gate again, then moves the folder and its pasted pictures' folder
 * to the Trash and removes its rows; a folder the Trash refuses stays. A BroBot started between
 * the last check and the move keeps running from the Trash.
 */
export async function deleteWorkspace(
  asked: string,
  context: DeleteContext & {
    /** Move a folder to the system's Trash (`shell.trashItem`). */
    readonly trash: (folder: string) => Promise<void>
    readonly listFile: string
    readonly now: number
  },
): Promise<WorkspaceDeleted> {
  const checked = await check(asked, context)
  if (!checked.ok) return { deleted: false, refusal: checked.refusal }
  for (const row of checked.rows) {
    const running = await runsOn(row, context)
    if (running !== null) return { deleted: false, refusal: running }
  }
  try {
    await context.trash(checked.path)
  } catch (error) {
    return {
      deleted: false,
      refusal: `BroCrew could not move this folder to ${whereDeletedFoldersGo(context.platform)}, so nothing was deleted: ${(error as Error).message}`,
    }
  }
  const trashed = [checked.path]
  const warnings = checked.warning === null ? [] : [checked.warning]
  // ⚑ Asked again just before it goes, as the folder was.
  const pasted = checked.pastedImages === null ? null : (await itsPastedImages(checked.path)).folder
  if (checked.pastedImages !== null && pasted === null) {
    warnings.push(`Its pasted pictures’ folder changed, so it stays: ${checked.pastedImages}`)
  }
  if (pasted !== null) {
    try {
      await context.trash(pasted)
      trashed.push(pasted)
    } catch (error) {
      warnings.push(
        `Its pasted pictures’ folder stays: ${checked.pastedImages} (${(error as Error).message})`,
      )
    }
  }
  try {
    // ⚑ Every spelling it was asked and listed by: none would be anything but a missing row.
    for (const spelling of new Set([...checked.rows, asked, checked.path])) {
      forgetWorkspace(context.listFile, spelling, context.now)
    }
  } catch (error) {
    warnings.push(
      `It is in ${whereDeletedFoldersGo(context.platform)}, but BroCrew could not take it off its list: ${(error as Error).message}`,
    )
  }
  return { deleted: true, trashed, warning: warnings.length > 0 ? warnings.join(' ') : null }
}
