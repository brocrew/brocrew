import { flushFile, retrying, syncFolder, writeAtomically } from '@brobot2/runtime/atomic-write'
import type { PastedImage, SentFile } from '../../shared/attachment-contracts'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { pathTail } from '../../shared/path-tail'
import { type DroppedPathVerdict } from '../../shared/runtime-ipc'
import {
  MAX_PASTED_IMAGE_BYTES,
  MAX_PASTED_IMAGE_PIXELS,
  pastedImageName,
  PASTED_IMAGE_TOO_LARGE,
} from '../../shared/pasted-images'
import { MAX_HANDED_PATHS } from '../../shared/text-budgets'
import { classifyDroppedPaths, classifyHandedPath, tooManyDropped } from './handed-path'

/**
 * # ⛔ The one attachment BroBot has to WRITE before it can hand it over (254 §2)
 *
 * ⚠️ **`216`'s standing rule is that BroBot never opens an attached file — it hands the path**, and
 * every gesture until now has honoured it for free: a picker, a drop and a Finder copy all begin
 * with something that already exists. ⛔ **A screenshot on the clipboard has no path**, so there is
 * nothing to hand until somebody writes it down. That is a genuine exception to the rule and the
 * dispatch asks for it to be named as one rather than smuggled in.
 *
 * ## ⛔ What the exception is, exactly — and what it is NOT
 *
 * ⚑ **BroBot reads the CLIPBOARD, never a file.** The bytes come from `clipboard.readImage()` in
 * `main/index.ts` — content the OS is holding because a person pressed ⌘C — and they arrive here as
 * a `Buffer` this module writes once and never reads back. ⛔ **`215` §3.3's authority is the
 * authority to open somebody's FILES**, and nothing here acquires it: `no-byte-authority.test.ts`
 * censuses this module with the rest of the route, its `node:fs` allowlist is now per-file, and the
 * six bindings below are the whole of what this file may do — none returns a file's contents.
 *
 * ⚠️ **And the write is the END of the special case.** What comes out is a path, classified by
 * {@link classifyHandedPath} exactly like a dropped one — same control-character gate, same
 * `realpath`, same outside-the-cwd caption, same send-time re-check. ⛔ **There is no second staging
 * path** (`216`'s `one-way-to-stage.test.ts` is the census that says so): the renderer hands this
 * verdict to `stage()` beside the drop's.
 *
 * ## 🔴 Where the bytes live, and why it is NOT under `userData`
 *
 * ⛔ **The first version of this wrote into `<userData>/pasted-images`, and that made the whole
 * feature dead on Claude.** Two independent reviewers found it over this dispatch's own diff.
 * `main/index.ts` handed the runtime `protectedRoots: () => [userData]`, and `confinement.ts`'s
 * `place()` carved back out exactly two directories — the session's `cwd` and its `providerHome`.
 * A path anywhere else under `userData` placed as **`refused`**, and the Claude adapter's prompt
 * guard denied that read ABOVE the mode check: no card, no chip, in `ask` and in `auto` alike.
 * ⚠️ **Everything else would have worked** — the chip, the file, the classifier, the transcript —
 * and the one thing the gesture exists for, the model seeing the picture, would have been refused
 * by this app's own confinement.
 *
 * ⚑ **`726` · R92 — and that reasoning is history now.** `protectedRoots` and the scan that refused
 * a path under it are gone, so a pasted file would be readable wherever it was written; it stays in
 * a sibling of `userData` because moving it would move every pasted file a conversation still names.
 *
 * ⚠️ **From `262` until `726` the list was `[userData, pastedImagesRoot(userData)]`**: `262` lens D
 * found this very directory readable from another session with no card and put it back under
 * protection, with the pasted FILES granted individually. `726` removed the root and the grants
 * with the rest of the scan.
 *
 * ⚑ **So the directory is a SIBLING of `userData`**, normally outside the conversation's working
 * directory: the message says so, and the provider's own approval mode decides the read — the
 * same standing an attachment picked from anywhere else on the disk has, which is what `215`/`216`
 * chose and what a pasted image ought to have too.
 *
 *  - Keep invented paste files out of the session cwd so they do not appear in the person's `git status`.
 *  - Avoid system temp, which may be swept before an agent reads the file.
 *  - Derive the root from `userData`, so `--user-data-dir` keeps an isolated launch's writes in its own tree instead of the person's default Application Support folder.
 *
 * ## 🔒 Named from its own BYTES, and never deleted by the app
 *
 * ⛔ **Content-addressed** (the adversarial pass, from three angles). A random name meant ⌘V twice
 * produced two files, two chips reading the identical *"an image you pasted"*, two undos reading the
 * identical sentence, and the same picture quoted to the model twice — with `stage()`'s
 * *"the same path twice is not two attachments"* rule unreachable by construction. ⚑ The digest
 * makes the second paste the SAME path, so the existing dedup collapses it and the disk holds one
 * copy. ⚠️ **No clock and no chosen name**: a timestamp is a fact about somebody's day that would
 * then live in the model's prompt and in the transcript forever.
 *
 * The app never deletes what is written here: the agent reads it at its own pace, and the
 * transcript and kept drafts name it for as long as they exist. Two writes of the same name carry
 * the same bytes and each lands by an atomic rename, so they need no ordering.
 */

/** The directory BroBot writes pasted images into. */
export const PASTED_IMAGES_DIRNAME = 'pasted-images'

export const PASTED_PART = /^pasted-[0-9a-f]{32}\.png\.[0-9a-f]{12}\.(?:part|tmp)$/

/**
 * ⛔ **A sibling of `userData`, NAMED AFTER IT** — see this module's own note for why it is not
 * under `userData` (a reason `726` · R92 retired; the location stays so named paths stay true).
 *
 * 🔴 **`join(dirname(userData), 'pasted-images')` was the second version and it would have SHIPPED**
 * (found reviewing the fix for the first one). It is app-owned only by accident of the app's name:
 * `apps/desktop/package.json` is `@brobot2/desktop`, so `dirname` lands inside `@brobot2`. A data
 * folder directly under Application Support — a `--user-data-dir` a person picks, or a name without
 * a scope (`~/Library/Application Support/BroBot2`, as this note once wrongly said the packaged app
 * used; `data-folder.ts` pins every build to `@brobot2/desktop`) — makes `dirname` **Application
 * Support itself**: BroBot would have created a bare `pasted-images` folder among every other app's
 * data. ⚠️ **No test could have seen it**: everything here runs under a `--user-data-dir` whose parent is the run's own tree.
 *
 * ⚑ **`<userData>-pasted-images` cannot go wrong that way.** It is namespaced by construction
 * whatever the app is called, and it still moves with `--user-data-dir`.
 *
 * ⚠️ **`pasted-image.test.ts` is what keeps this honest**: it asserts the NAMESPACING, which is the
 * failure only a packaged build could show.
 */
export function pastedImagesRoot(userData: string): string {
  return join(dirname(userData), `${basename(userData)}-${PASTED_IMAGES_DIRNAME}`)
}

/**
 * ⛔ **The size of the image BroBot actually WROTE, read out of the PNG it just built.**
 *
 * ⚠️ **Not `nativeImage.getSize()`, and that is a correction from the review.** That call answers in
 * DIPs: a Retina screenshot reports `1512 × 982` while `toPNG()` encodes `3024 × 1964`, so the chip
 * — whose whole job is to say something true about a picture whose name is suppressed — would have
 * reported half the real thing. ⚑ The IHDR is the file's own answer, it costs no call, and it cannot
 * disagree with the bytes on disk because it came out of them.
 *
 * @returns the size, or `null` when the buffer is not a PNG at all
 */
export function pngSize(png: Buffer): PastedImage | null {
  // Signature (8) + length (4) + 'IHDR' (4), then width and height as big-endian 32-bit.
  if (png.length < 24) return null
  if (!png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return null
  }
  if (png.toString('ascii', 12, 16) !== 'IHDR') return null
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  return width > 0 && height > 0 ? { width, height, bytes: png.length } : null
}

/**
 * ⛔ **The bound that comes BEFORE the encode** — `null` when the picture may be encoded.
 *
 * ⚠️ **Exported and pure so it is reachable**, because its caller is an `ipcMain.handle` callback in
 * a file no test process can load (`electron`). The handler asks this with the clipboard's own size
 * multiplied by its scale factors, and only then calls `toPNG()`.
 */
export function tooManyPixels(width: number, height: number): string | null {
  return width * height > MAX_PASTED_IMAGE_PIXELS ? PASTED_IMAGE_TOO_LARGE : null
}

/**
 * ⛔ **Write the clipboard's picture down, then classify the path like any other** (254 §2).
 *
 * ⚠️ **PNG, always.** The clipboard holds a decoded bitmap rather than a file format, so something
 * has to be chosen; PNG is lossless, is what every provider's read tool understands, and is what
 * `nativeImage.toPNG()` hands over without a second encode.
 *
 * @param root {@link pastedImagesRoot} — the caller owns `userData`, this module owns the folder
 * @param png  the clipboard's image, already encoded
 * @param cwd  the conversation's folder, for the `outside` caption only
 */
export async function pastePicture(
  root: string,
  png: Buffer,
  cwd: string,
): Promise<DroppedPathVerdict> {
  // ⛔ **The bound is checked BEFORE the directory is made**, so a refused paste leaves nothing
  // behind at all — not an empty folder, and certainly not a partial file somebody could later
  // attach. ⚠️ `length` is the encoded size, which is the number that lands on the disk and the one
  // {@link PASTED_IMAGE_TOO_LARGE} quotes.
  if (png.length > MAX_PASTED_IMAGE_BYTES) return { refusal: PASTED_IMAGE_TOO_LARGE }
  // ⚠️ **An unreadable buffer is a refusal rather than a file.** `nativeImage` answers with nothing
  // for a clipboard holding an image it cannot decode, and a 0-byte `.png` staged as an attachment
  // would spend a whole turn to learn that. ⚑ {@link pngSize} is the same question asked precisely:
  // if there is no header there is no picture, whatever the length says.
  const size = pngSize(png)
  if (size === null) return { refusal: 'that picture could not be read off the clipboard' }
  const path = join(root, pastedImageName(createHash('sha256').update(png).digest('hex')))
  try {
    await mkdir(root, { recursive: true })
    await writeAtomically(path, png)
  } catch (error) {
    return notSaved(error)
  }
  // ⛔ **The SAME classifier every other gesture ends in** (218's acceptance 7, one gesture further
  // on). It re-derives the canonical path, refuses a control character, and decides the `outside`
  // caption — none of which this module is entitled to answer for itself, however sure it is.
  const verdict = await classifyHandedPath(path, cwd)
  if ('refusal' in verdict) return { refusal: verdict.refusal }
  return { handed: { ...verdict.handed, pasted: size } }
}

/**
 * A file sent as its contents by a client that does not share the Mac's disk sits in a folder of
 * its own, named from its bytes, so it keeps its own name and the same file sent twice is one path.
 */
const SENT_FILE_FOLDER = /^[0-9a-f]{32}$/

/** Whether a name in the pasted-images folder is a sent file's folder. */
export function isSentFileFolderName(name: string): boolean {
  return SENT_FILE_FOLDER.test(name)
}

/**
 * The last part of a sent file's name, with what Windows or macOS cannot hold in a file name
 * replaced: separators, reserved and control characters, trailing dots and spaces, an empty name
 * and Windows device names.
 */
export function sentFileName(name: string): string {
  const cleaned = pathTail(name)
    // eslint-disable-next-line no-control-regex -- control characters are among what is replaced
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, (end) => '_'.repeat(end.length))
  if (cleaned === '') return '_'
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned
}

/**
 * Attachments handed to the Mac: paths on its own disk, which are classified as a drop's are, and
 * files sent as their contents, which are saved here first so the agent still gets a Mac path.
 * One verdict per accepted entry: the paths' first, then the files', in order.
 */
export async function handAttachments(
  input: { paths?: unknown; files?: unknown },
  cwd: string,
  root: string,
): Promise<DroppedPathVerdict[]> {
  const paths = Array.isArray(input.paths) ? input.paths : []
  const files = (Array.isArray(input.files) ? input.files : []).filter(isSentFile)
  const verdicts = await classifyDroppedPaths(paths, cwd)
  const room = Math.max(0, MAX_HANDED_PATHS - paths.length)
  for (const file of files.slice(0, room)) verdicts.push(await saveSentFile(root, file, cwd))
  if (files.length > room) verdicts.push({ refusal: tooManyDropped(files.length - room) })
  return verdicts
}

function isSentFile(value: unknown): value is SentFile {
  if (typeof value !== 'object' || value === null) return false
  const { bytes, name } = value as Record<string, unknown>
  return bytes instanceof Uint8Array && typeof name === 'string'
}

type StreamedSentFile = { name: string; bytes: AsyncIterable<Uint8Array> }

/** Saves one sent file in its own folder and classifies the saved path. */
async function saveSentFile(
  root: string,
  file: SentFile | StreamedSentFile,
  cwd: string,
): Promise<DroppedPathVerdict> {
  const name = sentFileName(file.name)
  let path: string
  try {
    if (file.bytes instanceof Uint8Array) {
      const folder = join(root, createHash('sha256').update(file.bytes).digest('hex').slice(0, 32))
      path = join(folder, name)
      await mkdir(folder, { recursive: true })
      await writeAtomically(path, file.bytes)
    } else {
      path = await writeSentFileStream(root, name, file.bytes)
    }
  } catch (error) {
    return notSaved(error)
  }
  const verdict = await classifyHandedPath(path, cwd)
  return 'refusal' in verdict ? { refusal: verdict.refusal } : { handed: verdict.handed }
}

/** Save a file from a remote client without retaining its bytes while finding its final name. */
export function saveSentFileStream(
  root: string,
  file: StreamedSentFile,
  cwd: string,
): Promise<DroppedPathVerdict> {
  return saveSentFile(root, file, cwd)
}

async function writeSentFileStream(
  root: string,
  name: string,
  bytes: AsyncIterable<Uint8Array>,
): Promise<string> {
  const hash = createHash('sha256')
  await mkdir(root, { recursive: true })
  // Use the existing sent-file layout so workspace deletion can recognize a leftover after a crash.
  const staging = join(root, randomBytes(16).toString('hex'))
  await mkdir(staging)
  try {
    const staged = join(staging, name)
    await writeAtomically(staged, async (append) => {
      for await (const chunk of bytes) {
        hash.update(chunk)
        await append(chunk)
      }
    })
    const folder = join(root, hash.digest('hex').slice(0, 32))
    const path = join(folder, name)
    await mkdir(folder, { recursive: true })
    const fs = { open, rename, rm }
    await retrying(() => rename(staged, path))
    if (process.platform === 'win32') await flushFile(path, fs)
    else await syncFolder(folder, fs, process.platform)
    return path
  } finally {
    try {
      await retrying(() => rm(staging, { recursive: true, force: true }))
    } catch (error) {
      console.warn('BroCrew could not remove its upload staging folder:', error)
    }
  }
}

function notSaved(error: unknown): DroppedPathVerdict {
  return {
    refusal:
      `that picture could not be saved — BroCrew needs to write it down before an agent can ` +
      `read it (${error instanceof Error ? error.message : String(error)})`,
  }
}
