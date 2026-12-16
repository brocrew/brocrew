import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import { realOrNull } from './path-anchors.mjs'

export {
  forbiddenRoots,
  identityOf,
  isAncestor,
  trustedAnchor,
  whereItStands,
} from './path-anchors.mjs'

/**
 * Validate each path component from a real anchor before removal: `lstat`, refuse symlinks
 * and non-directories, pin dev+ino and recheck beside the operation. Validate children during
 * recursive traversal too; a prefix allowed for ordinary path resolution is not deletion
 * authority across an alias into another tree.
 *
 * Provider-home ancestry helpers are not a substitute: they can create paths while checking,
 * skip leaf-kind validation and do not cover descendants. Their releasable descriptor handle
 * also has a different contract from a deletion verdict.
 *
 * Node lacks descriptor-relative `openat`/`unlinkat` tree operations. Fresh anchor pins and
 * per-entry checks narrow the check-to-syscall race but cannot eliminate it.
 */

/**
 * What a target is allowed to be:
 *
 *  - `file` — a regular file, and nothing else passes;
 *  - `dir` — a real directory; a symlink to one is refused;
 *  - `unlink` — remove the NAME, whatever is behind it, as long as it is not a directory.
 *
 * `unlink` is why there is no `any`. Unlinking a name never touches what it points at, so it is the
 * only honest verb for the things in a `userData` directory whose kind is not ours to predict: the
 * gate's unix socket, the three `Singleton*` symlinks Chromium leaves while live, and a lock
 * remnant that a `rename` may have left as either. A symlink is removable only where the manifest
 * expects an unlink-only leaf, and the target is never followed.
 */
const KINDS = Object.freeze(['file', 'dir', 'unlink'])

/**
 * Walk from a trusted anchor to a leaf, `lstat`-ing every component on the way.
 *
 * No component may be a symlink and none may be a non-directory, which is why the return carries a
 * real `parent` the caller may then trust.
 *
 * @returns {{ kind: 'ok', parent: string, path: string } | { kind: 'absent', path: string }
 *   | { kind: 'refused', why: string }}
 */
export function descend(anchor, relative) {
  const parts = String(relative)
    .split('/')
    .filter((part) => part !== '')
  if (parts.length === 0) return { kind: 'refused', why: 'an empty relative path' }
  if (parts.some((part) => part === '.' || part === '..')) {
    return { kind: 'refused', why: `a relative path with a traversal segment: ${relative}` }
  }
  let dir = anchor
  for (const part of parts.slice(0, -1)) {
    const next = join(dir, part)
    let stat
    try {
      stat = lstatSync(next)
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
        return { kind: 'absent', path: join(anchor, ...parts) }
      }
      return { kind: 'refused', why: `${next} could not be stat'd: ${error?.code ?? 'unknown'}` }
    }
    if (stat.isSymbolicLink()) {
      return { kind: 'refused', why: `${next} is a symlink, and this walk never follows one` }
    }
    if (!stat.isDirectory()) return { kind: 'refused', why: `${next} is not a directory` }
    dir = next
  }
  return { kind: 'ok', parent: dir, path: join(dir, parts[parts.length - 1]) }
}

/**
 * The predicate: may this exact path be removed?
 *
 * @returns {{ kind: 'ok', path: string, parent: string, stat: import('node:fs').Stats }
 *   | { kind: 'absent', path: string } | { kind: 'refused', why: string }}
 */
export function mayRemove(
  anchor,
  relative,
  { expect = null, uid = typeof process.getuid === 'function' ? process.getuid() : null } = {},
) {
  // No default kind: a caller that forgot the option should get a refusal, not a guess. There is no
  // safe default, and the call site that forgot to think is the one that would get it.
  if (!KINDS.includes(expect)) {
    return {
      kind: 'refused',
      why: `${relative}: every removal must name what it expects to find (${KINDS.join(', ')}), and this one said ${JSON.stringify(expect)}`,
    }
  }
  // The anchor pin, re-read: the one directory every path below is proved against has to still be
  // that directory.
  const anchorNow = anchorIdentity(anchor.real)
  if (anchorNow === null || anchorNow.dev !== anchor.dev || anchorNow.ino !== anchor.ino) {
    return {
      kind: 'refused',
      why: `${anchor.real} is no longer the directory that was checked — it was replaced under the walk`,
    }
  }
  const walked = descend(anchor.real, relative)
  if (walked.kind !== 'ok') return walked

  let stat
  try {
    stat = lstatSync(walked.path)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return { kind: 'absent', path: walked.path }
    }
    return {
      kind: 'refused',
      why: `${walked.path} could not be stat'd: ${error?.code ?? 'unknown'}`,
    }
  }
  const actual = stat.isSymbolicLink()
    ? 'symlink'
    : stat.isDirectory()
      ? 'dir'
      : stat.isFile()
        ? 'file'
        : stat.isSocket()
          ? 'socket'
          : 'something else'
  const allowed = expect === 'unlink' ? actual !== 'dir' : actual === expect
  if (!allowed) {
    return {
      kind: 'refused',
      why: `${walked.path} is a ${actual} where the manifest expects ${expect}`,
    }
  }
  if (uid !== null && stat.uid !== uid) {
    return {
      kind: 'refused',
      why: `${walked.path} is owned by uid ${String(stat.uid)}, not by uid ${String(uid)}`,
    }
  }
  // The parent is walked, so it is already real by construction; this asks the filesystem to agree,
  // which catches a component swapped inside the walk.
  const parentReal = realOrNull(walked.parent)
  if (parentReal !== walked.parent) {
    return {
      kind: 'refused',
      why: `${walked.parent} resolves to ${String(parentReal)} — it changed under the walk`,
    }
  }
  return { kind: 'ok', path: walked.path, parent: walked.parent, stat }
}

/** The anchor's own identity, or `null` if it cannot be read at all. */
function anchorIdentity(path) {
  try {
    const stat = lstatSync(path)
    return stat.isDirectory() ? { dev: stat.dev, ino: stat.ino } : null
  } catch {
    // Gone, or unreadable: either way it is not the directory that was checked.
    return null
  }
}

/** Has the thing we checked stayed the thing we checked? Taken beside the syscall, never before it. */
function stillTheSame(path, pinned) {
  let now
  try {
    now = lstatSync(path)
  } catch (error) {
    // `ENOENT` is the only failure that means it went away. A bare catch would let `EACCES`, `ELOOP`
    // and `EIO` read as "gone", which the caller would report as a clean removal of something still on
    // disk.
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return 'gone'
    return 'unreadable'
  }
  return now.dev === pinned.dev && now.ino === pinned.ino ? 'same' : 'replaced'
}

/**
 * Remove one checked path, recursing with `lstat` per entry and never through a symlink.
 *
 * `rmSync({ recursive: true })` would traverse correctly, but it will not count, keep, or recheck:
 * this reset has to report what it removed, keep an exact `auth.json` inside a tree it is otherwise
 * emptying, and refuse a directory that turned into something else mid-walk.
 *
 * `apply: false` is the dry run and it is the SAME walk: every `lstat`, every `keep`, every entry
 * the real run would reach, except no `unlink` or `rmdir`. A dry run that cannot READ a directory
 * reports that.
 *
 * The counts a dry run prints equal a real run's only when every removal succeeds: the call that
 * would throw `EACCES` is never made, so that entry and every ancestor directory count as removed.
 * There is no honest way to close that (`access(W_OK)` would be a second predicate that can be
 * wrong the other way); the real run reports what happened under `left in place` and in its exit
 * code.
 *
 * @param {string} path a path {@link mayRemove} has already returned `ok` for
 * @param {import('node:fs').Stats} pinned that call's `stat`
 * @param {{ keep?: (relative: string) => boolean, removeRoot?: boolean, apply?: boolean }} [options]
 * @returns {{ files: number, directories: number, links: number, bytes: number, kept: string[], failed: {path:string,why:string}[], rootRemoved: boolean }}
 */
export function removeChecked(path, pinned, options = {}) {
  const keep = options.keep ?? (() => false)
  const removeRoot = options.removeRoot ?? true
  const apply = options.apply ?? true
  const out = {
    files: 0,
    directories: 0,
    links: 0,
    bytes: 0,
    kept: [],
    failed: [],
    rootRemoved: false,
  }
  const same = stillTheSame(path, pinned)
  if (same === 'gone') return out
  if (same !== 'same') {
    out.failed.push({
      path,
      why:
        same === 'replaced'
          ? 'it was replaced between the check and the removal'
          : 'it could not be read between the check and the removal',
    })
    return out
  }

  const unlink = (target, counter) => {
    try {
      if (apply) unlinkSync(target)
      out[counter] += 1
      return true
    } catch (error) {
      if (error?.code === 'ENOENT') return true
      out.failed.push({ path: target, why: `unlink failed: ${error?.code ?? 'unknown'}` })
      return false
    }
  }

  /** @returns {boolean} whether the directory ended up empty enough to remove */
  const walk = (dir, relative) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch (error) {
      out.failed.push({ path: dir, why: `could not be listed: ${error?.code ?? 'unknown'}` })
      return false
    }
    let emptied = true
    for (const entry of entries) {
      const child = join(dir, entry.name)
      const childRelative = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (keep(childRelative)) {
        out.kept.push(childRelative)
        emptied = false
        continue
      }
      let stat
      try {
        stat = lstatSync(child)
      } catch (error) {
        if (error?.code === 'ENOENT') continue
        out.failed.push({ path: child, why: `could not be stat'd: ${error?.code ?? 'unknown'}` })
        emptied = false
        continue
      }
      // A symlink is UNLINKED, never descended into: this keeps a link planted inside the tree from
      // turning a bounded removal into an unbounded one.
      if (stat.isSymbolicLink()) {
        if (unlink(child, 'links')) continue
        emptied = false
        continue
      }
      if (stat.isDirectory()) {
        const childEmptied = walk(child, childRelative)
        if (!childEmptied) {
          emptied = false
          continue
        }
        try {
          if (apply) rmdirSync(child)
          out.directories += 1
        } catch (error) {
          out.failed.push({ path: child, why: `rmdir failed: ${error?.code ?? 'unknown'}` })
          emptied = false
        }
        continue
      }
      // Counted only on success, so a file listed under "left in place" is not also inside the
      // "removed · N MB" total.
      if (unlink(child, 'files')) {
        if (stat.isFile()) out.bytes += stat.size
      } else {
        emptied = false
      }
    }
    return emptied
  }

  if (pinned.isDirectory()) {
    const emptied = walk(path, '')
    if (emptied && removeRoot && stillTheSame(path, pinned) === 'same') {
      try {
        if (apply) rmdirSync(path)
        out.directories += 1
        out.rootRemoved = true
      } catch (error) {
        out.failed.push({ path, why: `rmdir failed: ${error?.code ?? 'unknown'}` })
      }
    }
    return out
  }
  if (unlink(path, pinned.isSymbolicLink() ? 'links' : 'files')) {
    out.rootRemoved = true
    if (pinned.isFile()) out.bytes += pinned.size
  }
  return out
}
