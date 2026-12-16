import { lstatSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path'

/**
 * Where a path stands against the folders around it, by what each folder IS rather than how it is
 * spelled, and the anchors a removal may start from. Shared by the app's workspace deletion and the
 * reset script; nothing here removes anything.
 */

/** Is `parent` a strict ancestor of `child`? Separator-appended, so `/a/b` is not under `/a/bc`. */
export function isAncestor(parent, child) {
  return child.startsWith(parent.endsWith(sep) ? parent : parent + sep)
}

/**
 * The directories a reset must never be pointed at, whatever the caller typed: `$HOME` and every
 * ancestor of it (so `--dir ~` and `--dir /Users` are refused), the conventional and redirected
 * provider homes BroBot reads for adoption, and the repository itself. Compared by what each
 * folder IS, never by how it is spelled ({@link whereItStands}).
 */
export function forbiddenRoots({ home = homedir(), env = process.env, repoRoot = null } = {}) {
  const roots = [
    // `inside: false` is the load-bearing exception. The userData this reset exists to empty is
    // `~/Library/Application Support/@brobot2/desktop`, INSIDE `$HOME` by construction, so refusing
    // everything under `$HOME` would refuse every ordinary run.
    { path: home, why: 'your home directory', inside: false },
    { path: join(home, '.codex'), why: "the machine's conventional Codex home", inside: true },
    { path: join(home, '.claude'), why: "the machine's conventional Claude home", inside: true },
  ]
  if (typeof env.CODEX_HOME === 'string' && env.CODEX_HOME.trim() !== '') {
    roots.push({
      path: env.CODEX_HOME,
      why: 'the CODEX_HOME this shell redirects to',
      inside: true,
    })
  }
  if (typeof env.CLAUDE_CONFIG_DIR === 'string' && env.CLAUDE_CONFIG_DIR.trim() !== '') {
    roots.push({
      path: env.CLAUDE_CONFIG_DIR,
      why: 'the CLAUDE_CONFIG_DIR this shell redirects to',
      inside: true,
    })
  }
  if (typeof repoRoot === 'string' && repoRoot !== '') {
    roots.push({
      path: repoRoot,
      why: 'the BroBot2 checkout this script is running from',
      inside: true,
    })
  }
  return roots
}

/**
 * `realpathSync.native`, because plain `realpathSync` resolves symlinks but does NOT canonicalise
 * CASE. macOS's default APFS volume is case-insensitive, so two spellings name one directory and
 * the JS version hands back whichever it was given. Measured (home folder shown as `alex`):
 *
 * ```
 *   realpathSync('/users/alex')         → '/users/alex'
 *   realpathSync.native('/users/alex')  → '/Users/alex'
 *   lstat(both).ino                     → equal
 * ```
 *
 * The `.native` binding asks the kernel and returns the spelling on disk. The forbidden-root checks
 * compare what the folders ARE ({@link whereItStands}), since even the on-disk spelling is not
 * unique: a firmlink's comes back as given. The spelling still matters where a spelling is all
 * there is to compare: a running BroBot is looked for by the target's spellings in its command line
 * (`brobot-liveness.mjs`), and every refusal names the folder by it.
 *
 * Three answers: `null` is "not there", `undefined` is "could not ask", and a string is an answer.
 * A caller that collapses the last two drops a guard on its own bad day.
 */
export function realOrNull(path) {
  try {
    return realpathSync.native(path)
  } catch (error) {
    return error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? null : undefined
  }
}

/**
 * What is at a path, by what it IS: its device and inode, the same whichever spelling, link or
 * firmlink reaches it. `bigint`, because a Windows file id is 64 bits and a Number would round two
 * folders into one. Three answers as in {@link realOrNull}: `null` is "nothing is there",
 * `undefined` is "could not ask".
 */
export function identityOf(path) {
  try {
    const stat = statSync(path, { bigint: true })
    return `${String(stat.dev)}:${String(stat.ino)}`
  } catch (error) {
    return error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? null : undefined
  }
}

/**
 * macOS's second spelling of a folder. The Data volume, which holds every folder a person owns, is
 * mounted at `/System/Volumes/Data`, and firmlinks show its folders at `/` as well: `/Users/alex`
 * IS `/System/Volumes/Data/Users/alex`, and `realpath(3)` returns either spelling as given.
 *
 * Their parents are not all one folder: walking up from `/Users/alex` never meets
 * `/System/Volumes/Data` (`/Users/..` is `/`, which is not it). So a folder's parents are read in
 * both spellings.
 */
const DATA_VOLUME = '/System/Volumes/Data'

/**
 * Every spelling of one real path that names the same thing — itself, and macOS's other one when
 * that is the same thing too — or `undefined` when the other could not be asked about on a machine
 * that has one. Checked, never assumed: elsewhere there is no other spelling.
 */
function spellingsOf(real) {
  const here = identityOf(real)
  if (here === null || here === undefined) return [real]
  const other = isAncestor(DATA_VOLUME, real)
    ? real.slice(DATA_VOLUME.length)
    : join(DATA_VOLUME, real)
  const there = identityOf(other)
  if (there === here) return [real, other]
  return there === undefined && identityOf(DATA_VOLUME) !== null ? undefined : [real]
}

/**
 * The identities of every folder above a path, in each of its spellings — or `undefined` when one
 * of them could not be read, so nothing above it is known.
 */
function foldersAbove(path) {
  const spellings = spellingsOf(path)
  if (spellings === undefined) return undefined
  const above = new Set()
  for (const spelling of spellings) {
    for (let at = dirname(spelling); ; at = dirname(at)) {
      const folder = identityOf(at)
      if (folder === undefined) return undefined
      if (folder !== null) above.add(folder)
      if (dirname(at) === at) break
    }
  }
  return above
}

/**
 * Where one path stands against a folder, asked of what they ARE: `'is'` that folder, `'inside'`
 * it, `'holds'` it, `null` for none of those, or `undefined` when a folder it needed could not be
 * read.
 *
 * Never by spelling: a link, a case, or the firmlink spelling `/System/Volumes/Data/...` names the
 * same folder, and a string comparison passed each as some other folder (`trustedAnchor` trusted
 * the Data-volume spelling of `~`, `~/.claude` and `~/.codex`, and folders inside, holding, or
 * linked to them).
 *
 * Both paths are real ({@link realOrNull}). `path` need not exist yet, since a folder above it can
 * still be `folder` (`'inside'`), and `folder` need not be a folder: whatever holds it, holds it.
 */
export function whereItStands(path, folder) {
  const it = identityOf(path)
  const that = identityOf(folder)
  if (it === undefined || that === undefined) return undefined
  if (that === null) return null
  if (it === that) return 'is'
  // 'holds' before 'inside': where folders loop (a folder mounted again inside itself) one path can
  // be both, and holding is the one that takes the folder with it.
  if (it !== null) {
    const aboveThat = foldersAbove(folder)
    if (aboveThat === undefined) return undefined
    if (aboveThat.has(it)) return 'holds'
  }
  const aboveIt = foldersAbove(path)
  if (aboveIt === undefined) return undefined
  return aboveIt.has(that) ? 'inside' : null
}

/**
 * Establish the one directory everything else is proved against.
 *
 * @returns {{ kind: 'trusted', lexical: string, real: string, dev: number, ino: number }
 *   | { kind: 'absent', lexical: string } | { kind: 'refused', why: string }}
 */
export function trustedAnchor(target, options = {}) {
  const {
    home = homedir(),
    cwd = process.cwd(),
    env = process.env,
    repoRoot = null,
    // A seam, so the ownership rule is a rule and not a comment: `process.getuid()` is the only value
    // in this module a test cannot vary. It defaults to the real one on every call the script makes.
    uid = typeof process.getuid === 'function' ? process.getuid() : null,
  } = options
  if (typeof target !== 'string' || target.trim() === '') {
    return { kind: 'refused', why: 'the target is empty' }
  }
  if (!isAbsolute(target)) {
    return { kind: 'refused', why: `the target is not absolute: ${target}` }
  }
  const lexical = normalize(resolve(target))
  const real = realOrNull(lexical)
  if (real === null) return { kind: 'absent', lexical }
  if (real === undefined) {
    return { kind: 'refused', why: `the target could not be resolved: ${lexical}` }
  }
  if (real === sep) return { kind: 'refused', why: 'the target resolves to the filesystem root' }

  for (const forbidden of forbiddenRoots({ home, env, repoRoot })) {
    const forbiddenReal = realOrNull(forbidden.path)
    // `undefined` is a root we could not resolve, and dropping it drops the guard. `null` is the
    // ordinary case: a machine with no `~/.codex` has nothing there to protect.
    if (forbiddenReal === undefined) {
      return { kind: 'refused', why: `${forbidden.why} (${forbidden.path}) could not be resolved` }
    }
    if (forbiddenReal === null) continue
    // Asked of the folders, never of their spellings ({@link whereItStands}): `realpath(3)` returns
    // the firmlink spelling as given, so `/System/Volumes/Data/Users/alex/.claude` would not equal
    // `~/.claude` as a string and a reset anchored on it would be trusted.
    const where = whereItStands(real, forbiddenReal)
    // Could not compare: the guard is not dropped, per the rule above.
    if (where === undefined) {
      return {
        kind: 'refused',
        why: `${real} could not be compared with ${forbidden.why} (${forbiddenReal})`,
      }
    }
    if (where === 'is') {
      return { kind: 'refused', why: `${real} is ${forbidden.why}` }
    }
    // The second direction: a target that CONTAINS a never-touch root would take it with the tree.
    // `~/Library` is not `$HOME`, and removing it removes the conventional homes underneath.
    if (where === 'holds') {
      return { kind: 'refused', why: `${real} contains ${forbidden.why} (${forbiddenReal})` }
    }
    // And the third: `--dir ~/.claude/projects` is not `~/.claude` and does not contain it, it is
    // INSIDE it, which is what a person reaching for a subdirectory types. Per-root:
    // {@link forbiddenRoots} says why being inside `$HOME` is the ordinary case, not a refusal.
    if (forbidden.inside && where === 'inside') {
      return { kind: 'refused', why: `${real} is inside ${forbidden.why} (${forbiddenReal})` }
    }
  }
  const cwdReal = realOrNull(cwd)
  if (cwdReal === undefined) {
    return { kind: 'refused', why: `the working directory (${cwd}) could not be resolved` }
  }
  // The working directory too, by what it is: typed one way and run from the other.
  const fromHere = cwdReal === null ? null : whereItStands(real, cwdReal)
  if (fromHere === undefined) {
    return {
      kind: 'refused',
      why: `${real} could not be compared with the directory this was run from (${cwdReal})`,
    }
  }
  if (fromHere === 'is' || fromHere === 'holds') {
    return { kind: 'refused', why: `${real} is, or contains, the directory this was run from` }
  }

  let pin
  try {
    pin = lstatSync(real)
  } catch (error) {
    return { kind: 'refused', why: `the target could not be stat'd: ${error?.code ?? 'unknown'}` }
  }
  if (!pin.isDirectory()) return { kind: 'refused', why: `${real} is not a directory` }
  if (uid !== null && pin.uid !== uid) {
    return {
      kind: 'refused',
      why: `${real} is owned by uid ${String(pin.uid)}, not by uid ${String(uid)}`,
    }
  }
  return { kind: 'trusted', lexical, real, dev: pin.dev, ino: pin.ino }
}
