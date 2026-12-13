import { writeAtomicallySync } from '@brobot2/runtime/atomic-write'
import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  rmdirSync,
} from 'node:fs'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import type { RailPermanence, RefusalRemedy } from '../../shared/refusals'
import {
  CONTENT_OF_FORM,
  formOfName,
  textTypeOf,
  type DocumentContent,
  type DocumentForm,
  type DrawnAs,
} from '../../shared/documents'
import { prepareResourceClone } from './resource-clone'

/** Input and result files are atomically kept at `resources/<sha256>/<name>`. */

/** The directory under Electron's `userData` that holds every resource. */
const RESOURCES_DIRNAME = 'resources'

/**
 * ⚑ **The resources tree, inside `userData`** — the one place this app writes a resource, and the
 * one place it reads one back from. ⛔ Not a piece owner's working folder: a resource is the trail
 * of a piece, and a trail must not change or vanish with somebody's folder.
 */
export function resourcesRoot(userData: string): string {
  return join(userData, RESOURCES_DIRNAME)
}

/**
 * ⛔ **Every way keeping or reading a resource can be refused** — a vocabulary of its own, in the
 * payload every rail vocabulary shares (`341`), so a model meets one grammar everywhere.
 */
export const RESOURCE_RAILS = [
  /** Nothing is there, it will not resolve, or it is not a regular file. */
  'resource-unreadable',
  /** Legacy refusal vocabulary; file extensions now select a view. */
  'resource-not-a-form-this-app-keeps',
  /**
   * 🔴 **The bytes could not be put where this app keeps them** — a full disk, a permission, or
   * something already standing at that name that is not these bytes. A person's to clear.
   */
  'resource-could-not-be-kept',
  /**
   * ⛔ **No resource has that id** — and nothing else: every agent may read every resource, so there
   * is no *not yours* for this word to fold (HO-057's ruling, carried from the documents it replaced).
   * An id from before D-016 (`doc:…`) names none.
   */
  'no-such-resource',
  /** Its row is here and nothing is where this app keeps its file. */
  'resource-bytes-missing',
  /**
   * ⚑ **Its row is here and what stands where its file is kept could not be read** — a directory, a
   * FIFO, a permission, or a place outside the tree a hand-edited row named. ⛔ Its own
   * word beside {@link 'resource-bytes-missing'}, for `517`'s reason: *the file is gone* about a file
   * that is sitting there sends its reader looking for something that is not lost.
   */
  'resource-bytes-unreadable',
  /**
   * ⛔ **This app has nowhere to keep resources** — a host wired without a resources tree. It
   * refuses rather than picking a directory.
   */
  'resource-store-unavailable',
] as const

export type ResourceRail = (typeof RESOURCE_RAILS)[number]

/**
 * ⚑ **`permanent` means *the same arguments will fail forever*** — `341`'s reading. A path's
 * extension is a property of the argument, so that one is permanent; a file that is missing can be
 * written, so that one is not. ⚠️ The ones about what this app holds are
 * facts about its own disk: a person's to repair where a person can, permanent where no call can.
 */
const RESOURCE_PERMANENCE: Readonly<Record<ResourceRail, RailPermanence>> = {
  'resource-unreadable': 'while-this-holds',
  'resource-not-a-form-this-app-keeps': 'permanent',
  'resource-could-not-be-kept': 'until-a-person-changes-it',
  'no-such-resource': 'permanent',
  'resource-bytes-missing': 'permanent',
  'resource-bytes-unreadable': 'until-a-person-changes-it',
  'resource-store-unavailable': 'until-a-person-changes-it',
}

/**
 * ⚑ **425 · the act a caller may take.** A rail carries one if and only if this app can retry it
 * (`shared/refusals.ts`), so it follows from {@link RESOURCE_PERMANENCE}: the rail about a file the
 * caller offered, whose own sentence says what is wrong with it.
 */
export function resourceRemedyOf(rail: ResourceRail): RefusalRemedy | null {
  return RESOURCE_PERMANENCE[rail] === 'while-this-holds'
    ? 'offer-a-workspace-markdown-file-that-reads'
    : null
}

/**
 * ⚑ **The act for a file that was refused for what it IS** — another file that satisfies every
 * listed requirement, never the same path again. ⛔ It names an artifact and not a verb (`422` §3).
 */
const OFFER_ANOTHER_FILE = ' Write a file and offer that path instead.'

/**
 * 🔴 **The act for a file this app will never keep**, in the PO's words (`HO-097` §1.4): the content
 * is the deliverable and nothing is wrong with it, so keep it and name its path. ⛔ The second
 * sentence is the core's folder clause (`factory-text.ts`, `CORE_TEXT`) said on its own, and
 * `the-last-folder-words.test.ts` holds the two equal.
 */
const KEEP_IT_AND_NAME_ITS_PATH =
  ' Keep it where it is and name its full path in what you write. Use the assigned folder.'

/**
 * The sentence for each rail. ⛔ The five about a file an agent offered, and the one about keeping
 * it, are said only by the three doors that keep a file — a reply, a give's inputs and
 * `update_work`'s files — each of which records nothing when one is refused, so each says nothing
 * was recorded; the rest are said by `read_document` too, so they say only what was returned.
 */
const RESOURCE_SENTENCES: Readonly<Record<ResourceRail, string>> = {
  'resource-unreadable':
    'no readable file is there, so nothing was kept and nothing was recorded.' + OFFER_ANOTHER_FILE,
  'resource-not-a-form-this-app-keeps':
    'this app does not keep files of that type, so nothing was kept and nothing was recorded.' +
    KEEP_IT_AND_NAME_ITS_PATH,
  'resource-could-not-be-kept':
    'this app could not store that file, so nothing was kept and nothing was recorded. Trying again will not help until a person sorts out what stopped it.',
  'no-such-resource':
    'check the id in the reply or piece record. There is no resource by the id you gave, so nothing was returned and retrying that id cannot work.',
  'resource-bytes-missing':
    'ask a person to restore the file. That resource is recorded, but its file is missing, so nothing was returned and retrying this id alone cannot recover it.',
  'resource-bytes-unreadable':
    'that resource could not be read, so nothing was returned. Asking again will not help until a person has looked at what stands where this app keeps it.',
  'resource-store-unavailable':
    'this app has nowhere to keep resources, so nothing was kept or read. Trying again will not help until a person sets it up.',
}

/** A refusal in `341`'s shape, from this module's vocabulary. */
export interface ResourceRefusal {
  readonly outcome: 'refused'
  readonly rail: ResourceRail
  readonly permanence: RailPermanence
  readonly retryable: boolean
  readonly reason: string
  /** ⛔ **425 · the act left, as a word** — see {@link resourceRemedyOf}. */
  readonly remedy: RefusalRemedy | null
  readonly detail: Readonly<Record<string, unknown>>
}

/** ⛔ `retryable` is DERIVED from `permanence` through one table, so the two cannot disagree. */
export function refuseResource(
  rail: ResourceRail,
  detail: Readonly<Record<string, unknown>> = {},
): ResourceRefusal {
  const permanence = RESOURCE_PERMANENCE[rail]
  return {
    outcome: 'refused',
    rail,
    permanence,
    retryable: permanence === 'while-this-holds',
    reason: RESOURCE_SENTENCES[rail],
    remedy: resourceRemedyOf(rail),
    detail,
  }
}

/**
 * 🔴 **How big a text resource may be inline — 1 MiB** (380 §4): about three hundred pages of prose,
 * and the bound on a string that crosses an IPC wire. It bounds the inline preview, not what is
 * kept. ⚠️ Tests write the literal, because a test that spells this constant plus one moves with
 * it and pins nothing.
 */
const MAX_TEXT_RESOURCE_BYTES = 1_048_576

/** SHA-256, lowercase hex — what `work_resource_sha256_ck` is written to admit. */
export function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * 🔴 **The file an agent offered, resolved** (380 §2.2; `726` · R92) — absolute as given, relative
 * against the offering conversation's own folder, which is a resolution base and never a bound.
 * ⛔ `realpathSync.native`, so the name kept is the filesystem's own spelling (372).
 */
export function resolveResource(
  base: string,
  spelled: string,
):
  | { readonly ok: true; readonly realPath: string }
  | { readonly ok: false; readonly refusal: ResourceRefusal } {
  const lexicalPath = isAbsolute(spelled) ? resolve(spelled) : resolve(base, spelled)
  try {
    return { ok: true, realPath: realpathSync.native(lexicalPath) }
  } catch {
    return { ok: false, refusal: refuseResource('resource-unreadable', { path: spelled }) }
  }
}

export type OfferedResource =
  | {
      readonly ok: true
      /** The file's own name — `basename` of its real path, never a path. */
      readonly name: string
      readonly form: DocumentForm
      readonly bytes: Buffer
      readonly sha256: string
      readonly sourcePath: string
    }
  | { readonly ok: false; readonly refusal: ResourceRefusal }

export type OfferedFile = Extract<OfferedResource, { readonly ok: true }>

export function readOfferedResource(realPath: string): OfferedResource {
  const file = readOfferedFile(realPath)
  return file.ok ? { ...file, sha256: sha256Hex(file.bytes) } : file
}

export type OfferedFileBytes = Omit<OfferedFile, 'sha256'>

/** Read a regular file without blocking, retaining its exact bytes. */
export function readOfferedFile(
  realPath: string,
): OfferedFileBytes | Extract<OfferedResource, { readonly ok: false }> {
  const name = basename(realPath)
  const form = formOfName(name)
  let fd: number
  try {
    fd = openSync(realPath, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch {
    return { ok: false, refusal: refuseResource('resource-unreadable', { path: realPath }) }
  }
  let bytes: Buffer
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) {
      return { ok: false, refusal: refuseResource('resource-unreadable', { path: realPath }) }
    }
    bytes = readBounded(fd, stat.size)
  } catch {
    return { ok: false, refusal: refuseResource('resource-unreadable', { path: realPath }) }
  } finally {
    closeQuietly(fd)
  }
  return { ok: true, name, form, bytes, sourcePath: realPath }
}

/** Read at most the descriptor size measured by the caller, even if the file grows. */
function readBounded(fd: number, size: number): Buffer {
  const bytes = Buffer.alloc(size)
  let filled = 0
  while (filled < bytes.length) {
    const got = readSync(fd, bytes, filled, bytes.length - filled, filled)
    if (got === 0) break
    filled += got
  }
  return bytes.subarray(0, filled)
}

function closeQuietly(fd: number): void {
  try {
    closeSync(fd)
  } catch {
    // the bytes are already in hand; a failed close is not a failed read
  }
}

/** What was at a path this app itself wrote. */
type OwnFileRead = { readonly ok: true; readonly bytes: Buffer } | { readonly ok: false }

/**
 * Opens the app's own regular file without blocking, measures it, and reads it only when
 * `wanted(size)` says so, so a caller that needs the size alone never allocates the file. `bytes`
 * is `null` when it was not wanted. Fails for what is not a plain file, or is over `maxBytes`.
 */
function statOwnFile(
  path: string,
  maxBytes: number,
  wanted: (size: number) => boolean,
):
  | { readonly ok: true; readonly size: number; readonly bytes: Buffer | null }
  | { readonly ok: false } {
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch {
    return { ok: false }
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > maxBytes) return { ok: false }
    return {
      ok: true,
      size: stat.size,
      bytes: wanted(stat.size) ? readBounded(fd, stat.size) : null,
    }
  } catch {
    return { ok: false }
  } finally {
    closeQuietly(fd)
  }
}

/** Read the app's own regular file, up to `maxBytes` when the caller names one. */
function readOwnFile(path: string, maxBytes = Infinity): OwnFileRead {
  const read = statOwnFile(path, maxBytes, () => true)
  return read.ok && read.bytes !== null ? { ok: true, bytes: read.bytes } : { ok: false }
}

/** ⛔ *Is something standing at this name* — asked with `lstat`, which is not a read (521). */
function somethingStandsAt(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** Keep basenames only, including when reading a hand-edited row. */
function isOneSegment(name: string): boolean {
  return (
    name.length > 0 &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes(sep) &&
    !name.includes('\0')
  )
}

/** ⛔ The spelling `work_resource_sha256_ck` admits, asked again before it becomes a directory. */
const SHA256_HEX = /^[0-9a-f]{64}$/

/** Why the bytes could not be kept — the caller's word, carried in its refusal's detail. */
export type KeepProblem = 'write-failed' | 'something-else-is-at-that-name'

export function keepResource(
  root: string,
  offered: {
    readonly bytes: Buffer
    readonly sha256: string
    readonly name: string
    readonly sourcePath?: string
  },
  subdir?: 'sent',
):
  | { readonly ok: true; readonly created: boolean }
  | { readonly ok: false; readonly problem: KeepProblem; readonly cause?: string } {
  if (!SHA256_HEX.test(offered.sha256) || !isOneSegment(offered.name)) {
    return { ok: false, problem: 'write-failed' }
  }
  const folder = join(root, subdir ?? '', offered.sha256)
  const kept = join(folder, offered.name)
  let madeFolder = false
  let writing = false
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    for (const directory of subdir === undefined ? [folder] : [join(root, subdir), folder]) {
      try {
        mkdirSync(directory, { mode: 0o700 })
        madeFolder = directory === folder
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      if (!lstatSync(directory).isDirectory()) {
        return { ok: false, problem: 'something-else-is-at-that-name' }
      }
    }
    const { sourcePath, bytes } = offered
    // ⚑ A link at the kept name is not a kept copy, even when what it leads to matches: adopting it
    // would leave the attachment wherever the link points (threat 2).
    const matches = (path: string): boolean => {
      const read = readOwnFile(path, bytes.length)
      return read.ok && read.bytes.equals(bytes) && !lstatSync(path).isSymbolicLink()
    }
    if (matches(kept)) return { ok: true, created: false }
    if (somethingStandsAt(kept)) return { ok: false, problem: 'something-else-is-at-that-name' }
    const prepare = sourcePath
      ? (temporary: string) => prepareResourceClone(sourcePath, temporary, bytes.length, matches)
      : undefined
    writing = true
    writeAtomicallySync(kept, bytes, { prepare })
    return { ok: true, created: true }
  } catch (error) {
    // Nothing stood at the name before the write, so whatever stands there now is this call's,
    // published by a write whose last step then failed; it goes, and a folder made for it with it.
    if (writing) removeIfPresent(kept)
    if (madeFolder) removeEmptyFolder(folder)
    if (subdir === undefined) return { ok: false, problem: 'write-failed' }
    const cause = error instanceof Error ? error.message : String(error)
    return { ok: false, problem: 'write-failed', cause }
  }
}

function removeEmptyFolder(folder: string): void {
  try {
    rmdirSync(folder)
  } catch {
    // not empty, or already gone: nothing of this call's is left to remove
  }
}

/** Takes back a file this call wrote; a failure to is not the failure being reported. */
function removeIfPresent(file: string): void {
  try {
    rmSync(file, { force: true })
  } catch {
    // the keep's own refusal is the one the caller needs
  }
}

/**
 * Takes back files {@link keepResource} wrote for a call that then failed, so a refused keep leaves
 * no bytes nobody names. Only files this call created are passed; a file that was already kept is
 * another keep's and stays.
 */
export function unkeepResources(
  root: string,
  made: readonly { readonly sha256: string; readonly name: string; readonly subdir?: 'sent' }[],
): void {
  for (const { sha256, name, subdir } of [...made].reverse()) {
    const folder = join(root, subdir ?? '', sha256)
    removeIfPresent(join(folder, name))
    removeEmptyFolder(folder)
  }
}

/** What a kept resource's row names — {@link resourceBytes}' argument, as the row carries it. */
export interface KeptResource {
  readonly resource: string
  readonly name: string
  readonly sha256: string
}

/** What a read of a kept resource produces: what the bytes ARE, the bytes, and what a model gets. */
export type ResourceBytesResult =
  | {
      readonly ok: true
      readonly form: DocumentForm
      readonly bytes: Buffer
      readonly content: DocumentContent
    }
  | { readonly ok: false; readonly refusal: ResourceRefusal }

/**
 * Reads current local bytes for both an agent and a person's window.
 * The row's hash directory and filename place the file in the resources tree. Missing files and
 * unreadable files keep their own refusals, carrying only the resource id.
 */
export function resourceBytes(
  root: string,
  row: KeptResource,
  maxBytes?: number,
): ResourceBytesResult {
  const refused = (rail: ResourceRail): ResourceBytesResult => ({
    ok: false,
    refusal: refuseResource(rail, { resource: row.resource }),
  })
  const place = placeOfKept(root, row)
  if (place === null) return refused('resource-bytes-missing')
  const read = readOwnFile(place.lexicalPath, maxBytes)
  if (!read.ok) return refused('resource-bytes-unreadable')
  const form = formOfName(row.name)
  return { ok: true, form, bytes: read.bytes, content: contentOf(form, read.bytes, place.realPath) }
}

/**
 * What a person's window needs of a kept file: its form, its size, and its text when it has one
 * the window shows inline. A file over the inline bound, a picture and a PDF have no text, so
 * their bytes are not read to say so; they are opened and measured, and their path is the way in.
 */
export function keptTextForAPerson(
  root: string,
  row: KeptResource,
):
  | {
      readonly ok: true
      readonly form: DocumentForm
      readonly text: string | null
      readonly bytes: number
    }
  | { readonly ok: false } {
  const place = placeOfKept(root, row)
  if (place === null) return { ok: false }
  const form = formOfName(row.name)
  const hasText = form === 'markdown' || form === 'page' || form === 'file'
  const read = statOwnFile(
    place.lexicalPath,
    Infinity,
    (size) => hasText && size <= MAX_TEXT_RESOURCE_BYTES,
  )
  if (!read.ok) return { ok: false }
  return {
    ok: true,
    form,
    text: read.bytes === null ? null : previewOf(read.bytes),
    // The bytes read when it was read, as before; the measured size when it was only measured.
    bytes: read.bytes === null ? read.size : read.bytes.length,
  }
}

/**
 * Where a kept row's file stands: its path in the resources tree and the real path behind it, or
 * `null` when nothing is there. The row is the app's own: its hash and name are taken as written.
 */
function placeOfKept(
  root: string,
  row: KeptResource,
): { readonly lexicalPath: string; readonly realPath: string } | null {
  const lexicalPath = join(resolve(root), row.sha256, row.name)
  try {
    return { lexicalPath, realPath: realpathSync.native(lexicalPath) }
  } catch {
    return null
  }
}

/**
 * 🔴 **D-032 · the most bytes a window is handed to draw one kept picture or PDF**: 16 MiB, clear of a retina screenshot or a report with figures. It bounds what a window draws,
 * not what is kept: a row that names more is answered `too-large` with its size and this bound
 * before a byte is read, and the window offers to show it in Finder instead.
 */
export const MOST_BYTES_A_WINDOW_DRAWS = 16_777_216

/**
 * 🔴 **D-032 · the most pixels a window is handed to draw in one picture** — as many as an
 * 8192 × 8192 one, 64 megapixels: an 8K screen is 33.
 *
 * ⚠️ **Measured on this app's Electron (43.2.0)**: a PNG is decoded whole, however small its file,
 * so a 48 KB PNG that says it is 20000 × 20000 took the window's renderer to 2.0 GB drawn fitted, and
 * to 3.1 GB with 3.0 GB more on the GPU at its natural size. ⛔ So a PNG, JPEG, GIF or WebP past this
 * is answered `too-many-pixels` with its size, and the window offers Finder instead. ⚑ An SVG is
 * drawn at the size it is shown: one that says it is 100000 × 100000 left the renderer at 88 MB.
 */
export const MOST_PIXELS_A_WINDOW_DRAWS = 8192 * 8192

/**
 * ⚑ **D-032 · the width and height a PNG, JPEG, GIF or WebP says it is**, read off its header — PNG's
 * first chunk, GIF's screen, WebP's lossy, lossless or extended header, JPEG's frame header — or
 * `null` where that header is not there to read.
 */
export function pictureSize(
  drawnAs: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp',
  bytes: Buffer,
): { readonly width: number; readonly height: number } | null {
  if (drawnAs === 'image/jpeg') return jpegSize(bytes)
  const named = (from: number): string => bytes.toString('latin1', from, from + 4)
  if (drawnAs === 'image/png') {
    if (bytes.length < 24 || named(12) !== 'IHDR') return null
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  if (drawnAs === 'image/gif') {
    return bytes.length < 10
      ? null
      : { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
  }
  if (bytes.length < 30) return null
  if (named(12) === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
  }
  if (named(12) === 'VP8L' && bytes[20] === 0x2f) {
    const packed = bytes.readUInt32LE(21)
    return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 }
  }
  if (named(12) === 'VP8X') {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 }
  }
  return null
}

/**
 * ⚑ **A JPEG's size, from its frame header** — the segments are walked by their lengths from the
 * start, past fill bytes and the markers that carry none, to the first frame header, which says
 * its lines and its samples per line. ⛔ A scan, or the end, before any frame header is `null`.
 */
function jpegSize(bytes: Buffer): { readonly width: number; readonly height: number } | null {
  let at = 2
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1] ?? 0
    if (marker === 0xff) {
      at += 1
    } else if (marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2
    } else if (marker === 0xd9 || marker === 0xda) {
      return null
    } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (at + 9 > bytes.length) return null
      return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) }
    } else {
      const length = bytes.readUInt16BE(at + 2)
      if (length < 2) return null
      at += 2 + length
    }
  }
  return null
}

/**
 * ⚑ **D-032 · what these bytes are, read off their own opening** — for a file whose name says it is
 * a picture or a PDF — or `null` when they are not one.
 *
 *  - A picture: PNG's eight bytes, JPEG's three, GIF87a or GIF89a, WebP's RIFF and WEBP; else text
 *    whose first element, past its prolog, is `<svg` ({@link opensAsAnSvg}), drawn as an SVG.
 *  - A PDF: `%PDF-` within its first 1024 bytes, where a PDF reader looks for it.
 *
 * ⚠️ **Off the bytes and not the extension**: a PNG saved as `.jpg` is a PNG and is drawn as one,
 * since every type here goes to an `<img>`, which runs nothing. ⛔ But a picture is never a PDF and a
 * PDF never a picture, and a page renamed `.png` or `.svg` is neither. ⚠️ A page renamed `.pdf` that
 * holds `%PDF-` near its top is handed over as a PDF, and the viewer cannot read it as one.
 */
export function drawnAsOfBytes(form: 'image' | 'pdf', bytes: Buffer): DrawnAs | null {
  const opensWith = (signature: readonly number[], at = 0): boolean =>
    bytes.length >= at + signature.length && signature.every((one, i) => bytes[at + i] === one)
  const ascii = (text: string): number[] => [...text].map((one) => one.charCodeAt(0))
  if (form === 'pdf') return bytes.subarray(0, 1024).includes('%PDF-') ? 'application/pdf' : null
  if (opensWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (opensWith([0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (opensWith(ascii('GIF87a')) || opensWith(ascii('GIF89a'))) return 'image/gif'
  if (opensWith(ascii('RIFF')) && opensWith(ascii('WEBP'), 8)) return 'image/webp'
  // ⚑ Read as Latin-1, which every byte is, past a UTF-8 byte-order mark: the markup that decides
  // this is ASCII whether the file is UTF-8 or Latin-1, and the picture is the `<img>`'s to decode.
  const from = opensWith([0xef, 0xbb, 0xbf]) ? 3 : 0
  return opensAsAnSvg(bytes.toString('latin1', from)) ? 'image/svg+xml' : null
}

/**
 * ⚑ **Is `<svg` the first element of this text?** — past whitespace, processing instructions
 * (`<?xml …?>`), comments and a doctype, with or without its internal subset. ⛔ So a page that
 * merely holds an inline `<svg>` is not one. ⚠️ Each step moves forward by one search, so a text of
 * any size is read once; one that never closes what it opens is not an SVG.
 */
function opensAsAnSvg(text: string): boolean {
  const past = (close: string, from: number): number => {
    const found = text.indexOf(close, from)
    return found < 0 ? -1 : found + close.length
  }
  let at = 0
  while (at >= 0 && at < text.length) {
    if (' \t\r\n'.includes(text.charAt(at))) {
      at += 1
    } else if (text.startsWith('<?', at)) {
      at = past('?>', at + 2)
    } else if (text.startsWith('<!--', at)) {
      at = past('-->', at + 4)
    } else if (text.slice(at, at + 9).toUpperCase() === '<!DOCTYPE') {
      const close = text.indexOf('>', at)
      const subset = text.indexOf('[', at)
      const from = subset >= 0 && (close < 0 || subset < close) ? text.indexOf(']', subset) : at
      at = from < 0 ? -1 : past('>', from)
    } else {
      // ⚠️ Case as written: an XML name is case-sensitive, and `<SVG>` is not an SVG.
      return /^<svg[\s/>]/.test(text.slice(at, at + 5))
    }
  }
  return false
}

/**
 * A kept picture or PDF for a window to draw, read through {@link resourceBytes}.
 * Its current bytes determine the drawing type through {@link drawnAsOfBytes}.
 */
export type KeptPicture =
  | { readonly ok: true; readonly drawnAs: DrawnAs; readonly bytes: Uint8Array<ArrayBuffer> }
  | {
      readonly ok: false
      readonly reason:
        'not-a-picture-or-pdf' | 'too-large' | 'unreadable' | 'not-what-its-name-says'
    }
  | {
      readonly ok: false
      readonly reason: 'too-many-pixels'
      readonly width: number
      readonly height: number
    }

export function keptPictureOrPdf(
  root: string,
  row: KeptResource & { readonly bytes: number },
): KeptPicture {
  const form = formOfName(row.name)
  if (form !== 'image' && form !== 'pdf') return { ok: false, reason: 'not-a-picture-or-pdf' }
  // ⚑ Measured off the row before a byte is read: a file too big to draw is never read to say so.
  if (row.bytes > MOST_BYTES_A_WINDOW_DRAWS) return { ok: false, reason: 'too-large' }
  // ⚑ A file grown past what a window draws since its row was written is refused by its size on
  // disk, before it is read: the size above is what the row says, this is what is there.
  const read = resourceBytes(root, row, MOST_BYTES_A_WINDOW_DRAWS)
  // ⚠️ Gone and unreadable are one word, as the text read's: both end with a person going to look.
  if (!read.ok) {
    return { ok: false, reason: 'unreadable' }
  }
  const drawnAs = drawnAsOfBytes(form, read.bytes)
  if (drawnAs === null) return { ok: false, reason: 'not-what-its-name-says' }
  // ⚑ A picture decoded whole is held to a number of pixels; an SVG is drawn at the size it is
  // shown, and a PDF page by its viewer.
  if (drawnAs !== 'image/svg+xml' && drawnAs !== 'application/pdf') {
    const size = pictureSize(drawnAs, read.bytes)
    if (size === null) return { ok: false, reason: 'not-what-its-name-says' }
    if (size.width * size.height > MOST_PIXELS_A_WINDOW_DRAWS) {
      return { ok: false, reason: 'too-many-pixels', width: size.width, height: size.height }
    }
  }
  // ⚑ A copy the size of the file, owning its whole buffer: what crosses to the window is exactly
  // these bytes, typed as a window's `Blob` takes them.
  return { ok: true, drawnAs, bytes: new Uint8Array(read.bytes) }
}

/**
 * Gives Finder the kept file's path when something stands at the row's place in the tree. Nothing
 * is read: a file that cannot be read is shown to the person all the same, where they can see why.
 */
export function keptFileToShow(
  root: string,
  row: KeptResource,
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: 'gone' } {
  const place = placeOfKept(root, row)
  return place === null ? { ok: false, reason: 'gone' } : { ok: true, path: place.lexicalPath }
}

/** Where a kept file sits, spelled as {@link resourceBytes} places it. */
export const keptFilePath = (root: string, row: KeptResource): string =>
  join(resolve(root), row.sha256, row.name)

/** The text of bytes that are UTF-8, or `null`: this viewer cannot draw a preview of the rest. */
function previewOf(bytes: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/** Inline text stays within the text bound; every form names its kept path, type and size. */
function contentOf(form: DocumentForm, bytes: Buffer, path: string): DocumentContent {
  const as = CONTENT_OF_FORM[form]
  const kept = { path, mimeType: keptFileType(form, path, bytes), bytes: bytes.length }
  const preview =
    (as === 'markdown' || as === 'source' || form === 'file') &&
    bytes.length <= MAX_TEXT_RESOURCE_BYTES
      ? previewOf(bytes)
      : null
  if (preview !== null && (as === 'markdown' || as === 'source'))
    return { as, text: preview, ...kept }
  return { as: 'file', preview, ...kept }
}

/** Card 483: Markdown and pages by their form; any other file by its signature, else as text. */
function keptFileType(form: DocumentForm, path: string, bytes: Buffer): string {
  const drawn =
    form === 'markdown' || form === 'page'
      ? null
      : (drawnAsOfBytes('pdf', bytes) ?? drawnAsOfBytes('image', bytes))
  if (drawn !== null) return drawn
  return isUtf8(bytes) ? textTypeOf(form, path) : 'application/octet-stream'
}
