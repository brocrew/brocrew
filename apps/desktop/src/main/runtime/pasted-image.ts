import { writeAtomically } from '@brobot2/runtime/atomic-write'
import type { PastedImage } from '../../shared/attachment-contracts'
import { createHash } from 'node:crypto'
import { mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  MAX_PASTED_IMAGE_BYTES,
  MAX_PASTED_IMAGE_PIXELS,
  isPastedImageName,
  pastedImageName,
  pastedImageTooBig,
  pastedImageTooManyPixels,
  type DroppedPathVerdict,
} from '../../shared/runtime-ipc'
import { classifyHandedPath } from './handed-path'

/**
 * A clipboard image has no path, so it is written to disk, then classified like any handed path.
 * The folder sits beside userData (pastedImagesRoot): normally outside the session cwd so it
 * stays out of git status, not in system temp which may be swept before an agent reads it, and
 * it moves with --user-data-dir. Names come from the content digest, so pasting the same image
 * twice gives one path. Files are swept by age at start and before each paste. Work on the
 * folder is serialized (onTheRoot): the start-up sweep is not awaited and could otherwise
 * unlink a file a re-paste just renamed onto the same name.
 */

/**
 * Process-wide, since there is one paste folder per app. The chain swallows rejections, so one
 * failed write does not block later pastes.
 */
let onTheRootQueue: Promise<unknown> = Promise.resolve()

function onTheRoot<T>(work: () => Promise<T>): Promise<T> {
  const mine = onTheRootQueue.then(work)
  onTheRootQueue = mine.then(
    () => undefined,
    () => undefined,
  )
  return mine
}

export const PASTED_IMAGES_DIRNAME = 'pasted-images'

export const PASTED_PART = /^pasted-[0-9a-f]{32}\.png\.[0-9a-f]{12}\.(?:part|tmp)$/

/**
 * At launch, keepDraftedPastes refreshes the mtime of pictures a kept draft names before the
 * start-up sweep reads it.
 */
export const PASTED_IMAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Named after userData rather than a plain `pasted-images` in its parent: when userData sits
 * directly under Application Support, a plain name would land among other apps' data.
 */
export function pastedImagesRoot(userData: string): string {
  return join(dirname(userData), `${basename(userData)}-${PASTED_IMAGES_DIRNAME}`)
}

/** Read from the PNG header, not nativeImage.getSize(), which answers in DIPs, not pixels. */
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
 * Checked before toPNG() encodes the image. Pure and exported so a test can reach it; its
 * caller is an electron ipcMain handler.
 */
export function tooManyPixels(width: number, height: number): string | null {
  return width * height > MAX_PASTED_IMAGE_PIXELS ? pastedImageTooManyPixels() : null
}

/**
 * The write alone, without the sweep; the paste handler uses pastePicture. @param cwd only
 * decides the outside-cwd caption.
 */
export function writePastedImage(
  root: string,
  png: Buffer,
  cwd: string,
): Promise<DroppedPathVerdict> {
  return onTheRoot(() => writeOne(root, png, cwd))
}

/** Sweep and write in one queue turn, so no other sweep can run between them. */
export function pastePicture(
  root: string,
  png: Buffer,
  cwd: string,
  now: number,
): Promise<DroppedPathVerdict> {
  return onTheRoot(async () => {
    await sweepRoot(root, now, PASTED_IMAGE_TTL_MS)
    return await writeOne(root, png, cwd)
  })
}

/** {@link writePastedImage} without the queue — for callers that are already holding it. */
async function writeOne(root: string, png: Buffer, cwd: string): Promise<DroppedPathVerdict> {
  // Checked before mkdir, so a too-big paste leaves nothing on disk.
  if (png.length > MAX_PASTED_IMAGE_BYTES) return { refusal: pastedImageTooBig() }
  const size = pngSize(png)
  if (size === null) return { refusal: 'that picture could not be read off the clipboard' }
  const path = join(root, pastedImageName(createHash('sha256').update(png).digest('hex')))
  try {
    await mkdir(root, { recursive: true })
    await writeAtomically(path, png)
  } catch (error) {
    return {
      refusal:
        `that picture could not be saved — BroCrew needs to write it down before an agent can ` +
        `read it (${error instanceof Error ? error.message : String(error)})`,
    }
  }
  // The classifier the other gestures use, so the path is resolved and captioned like a dropped
  // one.
  const verdict = await classifyHandedPath(path, cwd)
  if ('refusal' in verdict) return { refusal: verdict.refusal }
  return { handed: { ...verdict.handed, pasted: size } }
}

/** Only this module's own names are removed, so a wrong `root` deletes nothing else. */
export function sweepPastedImages(
  root: string,
  now: number,
  ttlMs: number = PASTED_IMAGE_TTL_MS,
): Promise<number> {
  return onTheRoot(() => sweepRoot(root, now, ttlMs))
}

/** {@link sweepPastedImages} without the queue — for callers that are already holding it. */
async function sweepRoot(root: string, now: number, ttlMs: number): Promise<number> {
  let swept = 0
  let names: string[]
  try {
    names = await readdir(root)
  } catch {
    return 0
  }
  for (const name of names) {
    // Also leftover atomic-write temporaries, e.g. after a crash.
    if (!isPastedImageName(name) && !PASTED_PART.test(name)) continue
    const path = join(root, name)
    try {
      // mtime, because a re-paste and keepDraftedPastes refresh it.
      if (now - (await stat(path)).mtimeMs <= ttlMs) continue
      await unlink(path)
      swept += 1
    } catch {
      // Gone already, or not ours to remove. Either way the next file is what matters.
    }
  }
  return swept
}
