/**
 * Codex reports a turn's file changes as one git-format unified diff (`turn/diff/updated`);
 * this splits it into per-file records. A rename can arrive as a header with two paths
 * and no `rename from` line.
 */

export interface FileChange {
  readonly path: string
  /** `touched`: the file is named, but not how it changes. */
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed' | 'touched'
  /** Where a renamed file came from. Present only for `renamed`. */
  readonly oldPath?: string
  /** Absent when no hunk was counted, which is not zero. */
  readonly added?: number
  readonly removed?: number
  /** The per-file unified diff, when the provider gave one and it fit. See {@link MAX_FILE_DIFF_BYTES}. */
  readonly diff?: string
  /** This file's diff exceeded MAX_FILE_DIFF_BYTES. */
  readonly oversize?: boolean
  /** The diff fit per file, but the event's remaining budget did not; not the same as oversize. */
  readonly crowdedOut?: boolean
}

/** Larger bodies are dropped and `oversize` set; line counts are kept. */
export const MAX_FILE_DIFF_BYTES = 32 * 1024

/** Files past this are counted in `dropped`. */
export const MAX_CHANGED_FILES = 500

/**
 * Shared by all bodies in one event, in diff order; a body that no longer fits sets `crowdedOut`.
 */
const MAX_EVENT_DIFF_BYTES = 256 * 1024

export interface ParsedDiff {
  readonly changes: FileChange[]
  /** Files past {@link MAX_CHANGED_FILES}. */
  readonly dropped: number
}

/** Git's quoted-path header, used for paths with special or non-ASCII characters. */
const QUOTED_HEADER = /^diff --git "a\/(.+?)" "b\/(.+)"$/

const PREFIX = 'diff --git a/'

/**
 * A path containing ` b/` makes a header with differing paths ambiguous, so the caller
 * prefers the `--- a/` and `+++ b/` lines when present.
 */
function headerPaths(line: string): { old: string; now: string } | null {
  const quoted = QUOTED_HEADER.exec(line)
  if (quoted) return { old: quoted[1]!, now: quoted[2]! }
  if (!line.startsWith(PREFIX)) return null
  const rest = line.slice(PREFIX.length)
  // The same-path split: `a/X b/X` means `rest` is `X b/X`, so the midpoint is fully determined.
  if (rest.length % 2 === 1) {
    const half = (rest.length - 3) / 2
    const old = rest.slice(0, half)
    if (rest === `${old} b/${old}` && old) return { old, now: old }
  }
  // Otherwise split at the last ` b/`; the --- / +++ lines override it.
  const cut = rest.lastIndexOf(' b/')
  if (cut <= 0) return null
  return { old: rest.slice(0, cut), now: rest.slice(cut + 3) }
}

/** No `diff --git` header yields no changes; the Codex caller reports that as unrecognized. */
export function parseUnifiedDiff(diff: string): ParsedDiff {
  const lines = diff.split('\n')
  const changes: FileChange[] = []
  let dropped = 0
  let budget = MAX_EVENT_DIFF_BYTES

  let paths: { old: string; now: string } | null = null
  let body: string[] = []
  let added = 0
  let removed = 0
  let isNew = false
  let isGone = false
  let renamedFrom: string | null = null
  let sawHunk = false
  let statedOld: string | null = null
  let statedNow: string | null = null

  const flush = (): void => {
    if (!paths) return
    // `--- a/` and `+++ b/` override the header's split; `rename from` overrides the old path.
    const now = statedNow ?? paths.now
    const was = statedOld ?? paths.old
    const from = renamedFrom ?? was
    const status: FileChange['status'] = isNew
      ? 'added'
      : isGone
        ? 'deleted'
        : from !== now
          ? 'renamed'
          : 'modified'
    // A delete's `+++ /dev/null` is never read as a path, so `now` stays the header's.
    const path = now
    if (changes.length >= MAX_CHANGED_FILES) {
      dropped += 1
    } else {
      // Pop the empty strings split leaves at the end, so the body gains no trailing newline.
      while (body.length && body[body.length - 1] === '') body.pop()
      const text = body.join('\n')
      const bytes = Buffer.byteLength(text, 'utf8')
      const tooBig = bytes > MAX_FILE_DIFF_BYTES
      const noRoom = bytes > budget
      const carry = sawHunk && !tooBig && !noRoom
      if (carry) budget -= bytes
      changes.push({
        path,
        status,
        ...(status === 'renamed' ? { oldPath: from } : {}),
        ...(sawHunk ? { added, removed } : {}),
        ...(carry ? { diff: text } : {}),
        ...(sawHunk && tooBig ? { oversize: true } : {}),
        ...(sawHunk && !tooBig && noRoom ? { crowdedOut: true } : {}),
      })
    }
    paths = null
    body = []
    added = 0
    removed = 0
    isNew = false
    isGone = false
    renamedFrom = null
    sawHunk = false
    statedOld = null
    statedNow = null
  }

  for (const line of lines) {
    const next = headerPaths(line)
    if (next) {
      flush()
      paths = next
      continue
    }
    if (!paths) continue // preamble before the first section — not ours to interpret
    if (line.startsWith('new file mode ')) {
      isNew = true
      continue
    }
    if (line.startsWith('deleted file mode ')) {
      isGone = true
      continue
    }
    // A deletion may be marked only by `+++ /dev/null`, without `deleted file mode`.
    if (!sawHunk && line === '+++ /dev/null') {
      isGone = true
      continue
    }
    // Only before the first hunk; inside one these are edited lines.
    if (!sawHunk && line.startsWith('--- a/')) {
      statedOld = line.slice('--- a/'.length)
      continue
    }
    if (!sawHunk && line.startsWith('+++ b/')) {
      statedNow = line.slice('+++ b/'.length)
      continue
    }
    if (line.startsWith('rename from ')) {
      renamedFrom = line.slice('rename from '.length)
      continue
    }
    if (line.startsWith('@@')) {
      sawHunk = true
      body.push(line)
      continue
    }
    if (!sawHunk) continue // `index`, `similarity index`, `Binary files … differ`, mode changes
    if (line.startsWith('+')) added += 1
    else if (line.startsWith('-')) removed += 1
    body.push(line)
  }
  flush()
  return { changes, dropped }
}
