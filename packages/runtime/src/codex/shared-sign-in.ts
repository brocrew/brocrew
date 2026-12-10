import {
  type FSWatcher,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  watch,
} from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { writeAtomicallySync } from '../atomic-write'
import { withProviderHomeLock } from '../internal/provider-home'
import {
  NoCodexSignInOnThisComputerError,
  codexAccountOf,
  codexRefreshedAt,
  lstatOrNull,
  readOrNull,
  statOrNull,
} from './auth'

/**
 * A Codex home's auth.json is a link to the workspace's one sign-in file. Codex resolves
 * the link when it renews, writes the target by rename and reloads it first, so one home's
 * renewal is used by the others, not spent again (codex-rs login/src/auth, 0.167.1). Where
 * Windows refuses links, homes hold copies, and renewals pass between them and the
 * workspace's file.
 */

const AUTH_FILE = 'auth.json'
const AUTH_FILE_MAX = 1024 * 1024

function theWorkspaceSignIn(managedRoot: string): string {
  return join(managedRoot, 'codex-sign-ins', 'workspace', AUTH_FILE)
}

/** The file the workspace's sign-in is, behind any link; null while there is none. */
function theWorkspaceFile(managedRoot: string): string | null {
  try {
    return realpathSync(theWorkspaceSignIn(managedRoot))
  } catch {
    return null
  }
}

/** The account a sign-in's text names; null for none, or for an API key. */
function accountOfASignIn(text: string): string | null {
  const account = codexAccountOf(text)
  return account === 'api-key' ? null : account
}

function theWorkspaceAccount(managedRoot: string): string | null {
  const file = theWorkspaceFile(managedRoot)
  return file === null ? null : accountOfASignIn(readOrNull(file)?.toString('utf8') ?? '')
}

/** Whether this workspace keeps a Codex sign-in for its agents, by the file's presence alone. */
export function aCodexSignInIsKept(managedRoot: string): boolean {
  return statOrNull(theWorkspaceSignIn(managedRoot))?.isFile() === true
}

/** Whether a home holds the workspace's account as a regular file rather than a link. */
export function codexSignInIsKeptAsAFile(providerHome: string, managedRoot: string): boolean {
  const dest = join(providerHome, AUTH_FILE)
  if (lstatOrNull(dest)?.isFile() !== true) return false
  const account = accountOfASignIn(readOrNull(dest)?.toString('utf8') ?? '')
  return account !== null && account === theWorkspaceAccount(managedRoot)
}

type SharedSignInOutcome = 'joined' | 'unchanged'

/** How a home is put on a sign-in: a link, as `symlinkSync` makes one. Tests stand in for a refusal. */
type LinkMaker = (target: string, path: string) => void

interface ShareOptions {
  readonly managedRoot: string
  readonly ownHome: string
  /** The temporary home where the workspace's browser sign-in succeeded. */
  readonly completedSignInHome?: string
  /** Replace an API-key login in the home instead of leaving it. */
  readonly replacesAKeyLogin?: boolean
  readonly link?: LinkMaker
  readonly platform?: NodeJS.Platform
}

/**
 * Make a link, answering false only where Windows refuses link rights (no Developer Mode, no admin
 * rights): the one case a home keeps a copy instead. Any other failure is thrown as it came.
 */
function linked(link: LinkMaker, platform: NodeJS.Platform, target: string, path: string): boolean {
  try {
    link(target, path)
    return true
  } catch (error) {
    if (platform === 'win32' && (error as { code?: unknown }).code === 'EPERM') return false
    throw error
  }
}

/**
 * Put a Codex home on the workspace's one sign-in, under the home's lock. In BroBot's own
 * home, a sign-in the workspace lacks (none kept, another account, or renewed later) becomes
 * the workspace's. Otherwise the home is made a link to it, or a copy where Windows refuses
 * links. An API-key login stays unless replacesAKeyLogin; otherwise, with no workspace
 * sign-in, throws NoCodexSignInOnThisComputerError.
 */
export async function shareCodexSignIn(
  providerHome: string,
  opts: ShareOptions,
): Promise<SharedSignInOutcome> {
  const given = opts.link ?? symlinkSync
  const platform = opts.platform ?? process.platform
  const link = (target: string, path: string): boolean => linked(given, platform, target, path)
  const own = resolve(opts.ownHome)
  const isOwn = resolve(providerHome) === own
  const place = theWorkspaceSignIn(opts.managedRoot)
  // With no workspace sign-in yet, the one in BroBot's own home becomes the workspace's first.
  if (!isOwn && theWorkspaceFile(opts.managedRoot) === null && statOrNull(own)?.isDirectory()) {
    await withProviderHomeLock(own, () => takeTheSettingsSignIn(own, opts.managedRoot, link))
  }
  return await withProviderHomeLock(providerHome, () => {
    if (isOwn && takeTheSettingsSignIn(own, opts.managedRoot, link, opts.completedSignInHome))
      return 'joined'
    const dest = join(providerHome, AUTH_FILE)
    const was = lstatOrNull(dest)
    const bytes = was?.isFile() === true && was.size <= AUTH_FILE_MAX ? readOrNull(dest) : null
    if (!opts.replacesAKeyLogin && codexAccountOf(bytes?.toString('utf8') ?? '') === 'api-key')
      return 'unchanged'
    // A link that leads nowhere is no sign-in.
    if (lstatOrNull(dest)?.isSymbolicLink() === true && statOrNull(dest) === null) unlinkSync(dest)
    const held = lstatOrNull(dest)
    const target = relative(dirname(dest), place)
    if (theWorkspaceAccount(opts.managedRoot) === null) {
      throw new NoCodexSignInOnThisComputerError('this workspace has no Codex sign-in yet')
    }
    if (held?.isSymbolicLink() === true && readlinkOrNull(dest) === target) return 'unchanged'
    // The link is made beside the home's file first, so a computer that refuses links has lost
    // nothing, and a running Codex never finds the file missing.
    const staged = stagedLink(dest)
    if (link(target, staged)) {
      renameSync(staged, dest)
      return 'joined'
    }
    // Links refused: the home holds a copy. One already kept in step passes on its own renewal
    // before it is overwritten.
    if (keptInStep.has(resolve(providerHome))) passOnARenewal(resolve(providerHome))
    const workspace = theWorkspaceFile(opts.managedRoot)
    const kept = opts.replacesAKeyLogin
      ? readFileSync(place)
      : workspace === null
        ? null
        : readOrNull(workspace)
    if (kept !== null && !(readOrNull(dest)?.equals(kept) ?? false)) {
      writeAtomicallySync(dest, kept, { mode: 0o600 })
    }
    keepInStep(providerHome, opts.managedRoot, isOwn)
    return 'joined'
  })
}

/**
 * Under BroBot's own home's lock: make the sign-in there (or in completedSignInHome) the
 * workspace's.
 */
function takeTheSettingsSignIn(
  own: string,
  managedRoot: string,
  link: (target: string, path: string) => boolean,
  completedSignInHome?: string,
): boolean {
  const dest = join(own, AUTH_FILE)
  const place = theWorkspaceSignIn(managedRoot)
  const source = completedSignInHome === undefined ? dest : join(completedSignInHome, AUTH_FILE)
  const held = lstatOrNull(source)
  const regular = held?.isFile() === true && held.size <= AUTH_FILE_MAX
  if (completedSignInHome !== undefined && !regular)
    throw new Error('Codex did not save the sign-in.')
  if (held === null) return false
  if (held.isSymbolicLink()) {
    if (statOrNull(dest) === null) {
      // A link that leads nowhere is no sign-in.
      unlinkSync(dest)
      return false
    }
    // The home's file is a link: with no workspace sign-in yet, a sign-in behind it becomes the
    // workspace's.
    const behind = realpathOrNull(dest)
    if (theWorkspaceFile(managedRoot) === null && behind !== null) {
      if (accountOfASignIn(readOrNull(behind)?.toString('utf8') ?? '') !== null) {
        mkdirSync(dirname(place), { recursive: true, mode: 0o700 })
        if (lstatOrNull(place) !== null) unlinkSync(place)
        if (!link(relative(dirname(place), behind), place)) {
          // Links refused: the workspace starts as a copy of that file.
          const content = readOrNull(behind)
          if (content !== null) writeAtomicallySync(place, content, { mode: 0o600 })
        }
      }
    }
    return false
  }
  if (!regular) return false
  const bytes = readOrNull(source)
  const text = bytes?.toString('utf8') ?? ''
  if (bytes === null || accountOfASignIn(text) === null) {
    if (completedSignInHome !== undefined) throw new Error('Codex did not save the sign-in.')
    return false
  }
  if (completedSignInHome === undefined && !itBeatsTheWorkspace(text, managedRoot)) return false
  mkdirSync(dirname(place), { recursive: true, mode: 0o700 })
  const into = theWorkspaceFile(managedRoot) ?? place
  const target = relative(dirname(dest), place)
  if (readlinkOrNull(dest) === target) {
    renameSync(source, into)
  } else {
    const staged = stagedLink(dest)
    if (link(target, staged)) {
      renameSync(source, into)
      renameSync(staged, dest)
    } else {
      writeAtomicallySync(into, bytes, { mode: 0o600 })
      if (completedSignInHome !== undefined) writeAtomicallySync(dest, bytes, { mode: 0o600 })
      keepInStep(own, managedRoot, true)
    }
  }
  if (completedSignInHome !== undefined) passOnTheWorkspaceSignIn(own, managedRoot, bytes)
  return true
}

/** A free name beside a home's `auth.json` for a link made before it replaces the file. */
function stagedLink(dest: string): string {
  const staged = `${dest}.link`
  if (lstatOrNull(staged) !== null) unlinkSync(staged)
  return staged
}

/**
 * Whether a sign-in in BroBot's own home should replace the workspace's: the workspace keeps
 * none, keeps another account's, or one renewed earlier.
 */
function itBeatsTheWorkspace(text: string, managedRoot: string): boolean {
  const workspace = theWorkspaceFile(managedRoot)
  const kept = workspace === null ? '' : (readOrNull(workspace)?.toString('utf8') ?? '')
  const keptAccount = accountOfASignIn(kept)
  if (keptAccount === null || keptAccount !== accountOfASignIn(text)) return true
  const at = codexRefreshedAt(text)
  const keptAt = codexRefreshedAt(kept)
  return at !== null && (keptAt === null || at > keptAt)
}

/**
 * Remove a home's link so a Codex login or logout run there touches its own file, not the
 * shared one behind the link. The answer puts the link back if the home still has no
 * auth.json.
 */
export async function makeRoomForACodexSignIn(providerHome: string): Promise<() => Promise<void>> {
  const dest = join(providerHome, AUTH_FILE)
  const removed = await withProviderHomeLock(providerHome, () => {
    if (lstatOrNull(dest)?.isSymbolicLink() !== true) return null
    const target = readlinkSync(dest)
    unlinkSync(dest)
    return target
  })
  return async () => {
    if (removed === null) return
    await withProviderHomeLock(providerHome, () => {
      if (lstatOrNull(dest) === null) symlinkSync(removed, dest)
    })
  }
}

/** Homes that hold the workspace's sign-in as a copy, by home, each with the watch on it. */
const keptInStep = new Map<
  string,
  { readonly managedRoot: string; readonly isOwn: boolean; readonly watcher: FSWatcher }
>()

/** One watch per workspace on the folder its sign-in's file is in, which a linked Codex renews. */
const workspacesWatched = new Map<string, FSWatcher>()

/**
 * Watch a home that holds a copy, so a renewal written there reaches the workspace and the
 * other copies, and watch the workspace's file so its changes reach the copies. `isOwn`
 * lets a sign-in of another account there replace the workspace's.
 */
function keepInStep(providerHome: string, managedRoot: string, isOwn: boolean): void {
  watchTheWorkspace(managedRoot)
  const home = resolve(providerHome)
  if (keptInStep.has(home)) return
  let timer: NodeJS.Timeout | undefined
  const watcher = watch(home, (_event, name) => {
    if (name !== null && name !== AUTH_FILE) return
    // Codex writes by rename: one look once the burst of events has passed.
    clearTimeout(timer)
    timer = setTimeout(() => passOnARenewal(home), 25)
    timer.unref()
  })
  // A watch that fails is closed, and the home stays kept in step: the check before each turn.
  watcher.on('error', () => watcher.close())
  watcher.unref()
  keptInStep.set(home, { managedRoot, isOwn, watcher })
}

function watchTheWorkspace(managedRoot: string): void {
  if (workspacesWatched.has(managedRoot)) return
  const file = theWorkspaceFile(managedRoot)
  if (file === null) return
  let timer: NodeJS.Timeout | undefined
  let watcher: FSWatcher
  try {
    watcher = watch(dirname(file), (_event, name) => {
      if (name !== null && name !== basename(file)) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        for (const [home, entry] of keptInStep) {
          if (entry.managedRoot === managedRoot) passOnARenewal(home)
        }
      }, 25)
      timer.unref()
    })
  } catch {
    // Without this watch, the check before each turn still brings a home up to date.
    return
  }
  watcher.on('error', () => watcher.close())
  watcher.unref()
  workspacesWatched.set(managedRoot, watcher)
}

/** Stop every watch, between tests. The watches never hold the app open on their own. */
export function stopKeepingCodexSignInsInStep(): void {
  for (const { watcher } of keptInStep.values()) watcher.close()
  keptInStep.clear()
  for (const watcher of workspacesWatched.values()) watcher.close()
  workspacesWatched.clear()
}

/**
 * Run before a turn in case a watch missed a renewal. Does nothing for a home not kept as
 * a copy.
 */
export function catchUpCodexSignIn(providerHome: string): void {
  const home = resolve(providerHome)
  const entry = keptInStep.get(home)
  if (entry === undefined) return
  for (const [other, { managedRoot }] of keptInStep) {
    if (managedRoot === entry.managedRoot) passOnARenewal(other)
  }
}

/**
 * A copy on the workspace's account renewed later, or another account signed in in BroBot's
 * own home, becomes the workspace's and goes to the other copies. Any other differing copy
 * except an API-key login takes the workspace's, so an agent's own account never wins.
 */
function passOnARenewal(home: string): void {
  const entry = keptInStep.get(home)
  if (entry === undefined) return
  const dest = join(home, AUTH_FILE)
  if (lstatOrNull(dest)?.isFile() !== true) return
  const workspace = theWorkspaceFile(entry.managedRoot)
  const kept = workspace === null ? null : readOrNull(workspace)
  const keptText = kept?.toString('utf8') ?? ''
  const keptAccount = accountOfASignIn(keptText)
  if (workspace === null || kept === null || keptAccount === null) return
  const bytes = readOrNull(dest)
  const text = bytes?.toString('utf8') ?? ''
  const account = codexAccountOf(text)
  // An API key saved for this agent is its own login, and stays.
  if (bytes === null || account === 'api-key' || bytes.equals(kept)) return
  const at = codexRefreshedAt(text)
  const keptAt = codexRefreshedAt(keptText)
  const renewedLater = account === keptAccount && at !== null && (keptAt === null || at > keptAt)
  const signedInHere = entry.isOwn && account !== null && account !== keptAccount
  try {
    if (!renewedLater && !signedInHere) {
      writeAtomicallySync(dest, kept, { mode: 0o600 })
      return
    }
    writeAtomicallySync(workspace, bytes, { mode: 0o600 })
  } catch (error) {
    console.warn(
      `could not save a Codex renewal: ${error instanceof Error ? error.message : String(error)}`,
    )
    return
  }
  passOnTheWorkspaceSignIn(home, entry.managedRoot, bytes)
}

function passOnTheWorkspaceSignIn(source: string, workspace: string, bytes: Buffer): void {
  for (const [other, { managedRoot }] of keptInStep) {
    if (other === source || managedRoot !== workspace) continue
    try {
      const theirs = join(other, AUTH_FILE)
      if (lstatOrNull(theirs)?.isFile() !== true) continue
      const held = readOrNull(theirs)
      if (held === null || codexAccountOf(held.toString('utf8')) === 'api-key') continue
      if (!held.equals(bytes)) writeAtomicallySync(theirs, bytes, { mode: 0o600 })
    } catch (error) {
      console.warn(
        `could not update a Codex home's sign-in: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

function readlinkOrNull(path: string): string | null {
  try {
    return readlinkSync(path)
  } catch {
    return null
  }
}
