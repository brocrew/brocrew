import type { HandedPath } from '../../shared/attachment-contracts'
import { plainPromises } from '@brobot2/runtime/plain-files'
import { isTheSameFile, type FileIdentity } from '@brobot2/runtime'
import { expandHome } from '../expand-home'
import { isAbsolute, relative, sep, win32 } from 'node:path'
import { quotedLiteral, type DroppedPathVerdict } from '../../shared/runtime-ipc'
import { MAX_HANDED_PATHS, MAX_PATH_CHARS } from '../../shared/text-budgets'

const { lstat, realpath, stat } = plainPromises

/**
 * `gone` is true when the name is missing or is a dangling link.
 * recheckHandedPaths uses it to choose between "moved or deleted" and "something else is there".
 */
type PathVerdictRefusal = { refusal: string; gone: boolean }

/** realpath follows a link; when it fails, lstat tells a dangling link from a missing path. */
async function describeKind(
  path: string,
): Promise<{ kind: 'file' | 'directory'; real: string } | PathVerdictRefusal> {
  let real: string
  try {
    real = await realpath(path)
  } catch {
    try {
      if ((await lstat(path)).isSymbolicLink()) {
        return {
          refusal: `that is a shortcut pointing at something that is not there: ${path}`,
          gone: true,
        }
      }
    } catch {
      /* falls through to the plain "not there" sentence */
    }
    return { refusal: `there is nothing at ${path}`, gone: true }
  }
  let stats
  try {
    stats = await stat(real)
  } catch {
    return { refusal: `there is nothing at ${path}`, gone: true }
  }
  if (stats.isDirectory()) return { kind: 'directory', real }
  // Sockets, fifos and devices are refused: an agent cannot read them.
  if (!stats.isFile()) {
    // `gone: false`: something is at the name, so the send-time refusal must not say it was moved.
    return {
      refusal: `that is not a file or a folder — BroCrew can only hand over something readable: ${path}`,
      gone: false,
    }
  }
  return { kind: 'file', real }
}

/**
 * A label, not a permission. `target` must already be resolved, so the label describes the
 * path the model is sent. An empty or unresolvable cwd counts as outside. `..` is matched as
 * a whole segment because `..prefix` is a legal folder name.
 */
export async function outsideWorkingDirectory(target: string, cwd: string): Promise<boolean> {
  if (cwd.trim() === '') return true
  // The launcher passes its folder field as typed, so `~` is expanded before realpath.
  const home = expandHome(cwd.trim())
  let here: string
  try {
    here = await realpath(home)
  } catch {
    return true
  }
  const step = relative(here, target)
  if (step === '') return false
  // Different roots — a UNC share, another drive — and there is no step from one to the other.
  if (isAbsolute(step)) return true
  return step === '..' || step.startsWith(`..${sep}`)
}

/** A bad path comes back as a refusal sentence for the surface that asked, not as an error. */
export async function classifyHandedPath(
  chosen: string,
  cwd: string,
): Promise<{ handed: HandedPath } | PathVerdictRefusal> {
  // A relative path is refused: resolving it would use the main process's cwd, not the
  // conversation's, and name a file nobody chose.
  if (!isAbsolute(chosen)) {
    return {
      refusal: `that is not a full path, so there is no saying what it points at: ${chosen}`,
      gone: false,
    }
  }
  const path = chosen
  const kind = await describeKind(path)
  if ('refusal' in kind) return kind
  // Hand over the resolved path, so one file reached by two spellings (/tmp, /private/tmp)
  // dedupes in the composer; outsideCwd comes from the same resolution.
  return {
    handed: {
      path: kind.real,
      kind: kind.kind,
      outsideCwd: await outsideWorkingDirectory(kind.real, cwd),
    },
  }
}

/**
 * Refreshes only the outside-cwd label of staged paths, because the launcher's folder can
 * change after a file is attached. The bound sits here so a test can reach it.
 */
export async function captionHandedPaths(
  handed: readonly HandedPath[],
  cwd: string,
): Promise<HandedPath[]> {
  const kept: HandedPath[] = []
  for (const each of handed.slice(0, MAX_HANDED_PATHS)) {
    if (typeof each?.path !== 'string' || each.path === '') continue
    if (each.path.length > MAX_PATH_CHARS) continue
    const verdict = await classifyHandedPath(each.path, cwd)
    // An entry that cannot be classified, or no longer names what was attached, keeps its old
    // record for recheckHandedPaths to judge at send. Only outsideCwd is refreshed.
    const fresh = 'handed' in verdict ? verdict.handed : null
    kept.push(
      fresh !== null && (await consentChanged(each, fresh)) === null
        ? { ...each, outsideCwd: fresh.outsideCwd }
        : { ...each },
    )
  }
  return kept
}

/** "Not looked at" rather than "not added": nothing past the ceiling was checked. */
export function tooManyDropped(overflow: number): string {
  return (
    `BroCrew looks at ${MAX_HANDED_PATHS} at a time — ${overflow} more ` +
    `${overflow === 1 ? 'was' : 'were'} not looked at`
  )
}

/**
 * Uses classifyHandedPath, the picker's rule. A folder is one path; its contents are not
 * listed. Non-strings, empty strings and paths over MAX_PATH_CHARS are skipped silently;
 * paths past MAX_HANDED_PATHS are not checked but share one trailing refusal.
 */
export async function classifyDroppedPaths(
  paths: readonly unknown[],
  cwd: string,
): Promise<DroppedPathVerdict[]> {
  const verdicts: DroppedPathVerdict[] = []
  for (const each of paths.slice(0, MAX_HANDED_PATHS)) {
    if (typeof each !== 'string' || each === '') continue
    if (each.length > MAX_PATH_CHARS) continue
    const verdict = await classifyHandedPath(each, cwd)
    // `gone` is stripped: DroppedPathVerdict has no such field.
    verdicts.push('handed' in verdict ? verdict : { refusal: verdict.refusal })
  }
  // The overflow sentence goes last, so a refusal naming a real path is the one shown.
  const overflow = paths.length - MAX_HANDED_PATHS
  if (overflow > 0) verdicts.push({ refusal: tooManyDropped(overflow) })
  return verdicts
}

/**
 * Consent covers the resolved path and the kind. outsideCwd is not compared: the launcher's
 * folder may change after attaching. No inode is kept from attach time: the agent reads by
 * name later, and a save by rename changes the inode. The values sent are freshly derived.
 */
/**
 * Whether the path a person attached still names what it resolves to now, with nothing put in
 * between. On macOS and Linux a resolved path spelled differently went through a link, so only the
 * same spelling is the same thing. On Windows one file has several spellings — its short name
 * (`RUNNER~1`) and any letter case — so another spelling is the same thing only when, folder by
 * folder from the drive down, each part of the attached path is the very object the resolved path
 * names at that depth (the same volume and file number, compared exactly) and none of them is a link
 * or a junction. A spelling that names a stream (`notes.txt:hidden`) or a device or extended path
 * (`\\?\`, `\\.\`) is never another spelling.
 */
export async function namesTheSameThing(
  attached: string,
  resolved: string,
  platform: NodeJS.Platform = process.platform,
  lstatOf: (path: string) => Promise<FileIdentity & { isSymbolicLink(): boolean }> = (path) =>
    lstat(path, { bigint: true }),
): Promise<boolean> {
  if (attached === resolved) return true
  if (platform !== 'win32') return false
  const theirs = partsOf(attached)
  const ours = partsOf(resolved)
  if (theirs === null || ours === null || theirs.names.length !== ours.names.length) return false
  let one = theirs.root
  let other = ours.root
  for (let at = 0; ; at += 1) {
    try {
      const [mine, real] = await Promise.all([lstatOf(one), lstatOf(other)])
      if (mine.isSymbolicLink() || real.isSymbolicLink()) return false
      // A number of 0 is a disk that keeps none: nothing can be told by it.
      if (mine.ino === 0n || !isTheSameFile(mine, real)) return false
    } catch {
      return false
    }
    if (at === theirs.names.length) return true
    one = win32.join(one, theirs.names[at]!)
    other = win32.join(other, ours.names[at]!)
  }
}

/**
 * A Windows path's root (a drive or a share) and the names under it; `null` for a device or
 * extended path, or one that names a stream.
 */
function partsOf(path: string): { root: string; names: string[] } | null {
  if (/^[\\/]{2}[?.][\\/]/.test(path)) return null
  const normal = win32.normalize(path)
  const root = win32.parse(normal).root
  if (root === '') return null
  const names = normal
    .slice(root.length)
    .split('\\')
    .filter((name) => name !== '')
  return names.some((name) => name.includes(':')) ? null : { root, names }
}

async function consentChanged(was: HandedPath, now: HandedPath): Promise<string | null> {
  if (!(await namesTheSameThing(was.path, now.path))) {
    return (
      `that is not what you attached any more: ${was.path} now leads to ${now.path} — nothing was ` +
      'sent, attach it again if that is what you meant'
    )
  }
  if (was.kind !== now.kind) {
    const before = was.kind === 'directory' ? 'folder' : 'file'
    const after = now.kind === 'directory' ? 'folder' : 'file'
    return `what you attached as a ${before} is a ${after} now: ${was.path} — nothing was sent`
  }
  return null
}

/**
 * Re-classifies at send: a path whose resolved target or kind changed, or that no longer
 * classifies, is refused rather than sent as attached by the user.
 */
export async function recheckHandedPaths(
  handed: readonly HandedPath[],
  cwd: string,
): Promise<{ paths: HandedPath[] } | { refusal: string }> {
  const paths: HandedPath[] = []
  for (const each of handed) {
    const now = await classifyHandedPath(each.path, cwd)
    if ('refusal' in now) {
      return {
        refusal: now.gone
          ? `${now.refusal} — it was there when you attached it, so it has been moved or deleted since`
          : `${now.refusal} — it was a ${each.kind === 'directory' ? 'folder' : 'file'} when you attached it, so what is at that name now is something else`,
      }
    }
    const changed = await consentChanged(each, now.handed)
    if (changed !== null) return { refusal: changed }
    // Dedupes on the resolved path: the wire can carry one path twice even though the composer
    // dedupes.
    if (paths.some((kept) => kept.path === now.handed.path)) continue
    paths.push(now.handed)
  }
  return { paths }
}

/** Add each canonical attachment as a losslessly quoted path, separate from the person's words. */
export function messageWithHandedPaths(text: string, handed: readonly HandedPath[]): string {
  if (handed.length === 0) return text
  const lines = handed.map((each) => {
    const what = each.kind === 'directory' ? 'folder' : 'file'
    const where = each.outsideCwd ? ' (outside this conversation’s working directory)' : ''
    return `- ${what}: ${quotedLiteral(each.path)}${where}`
  })
  const block = ['Attached by the user, for you to read with your own tools:', ...lines].join('\n')
  return text.trim() === '' ? block : `${text}\n\n${block}`
}
