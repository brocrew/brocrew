import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { platform, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captionHandedPaths,
  classifyDroppedPaths,
  recheckHandedPaths,
  tooManyDropped,
} from '../src/main/runtime/handed-path'
import {
  PASTED_IMAGES_DIRNAME,
  handAttachments,
  isSentFileFolderName,
  pastePicture,
  pastedImagesRoot,
  pngSize,
  saveSentFileStream,
  sentFileName,
  tooManyPixels,
} from '../src/main/runtime/pasted-image'
import { type DroppedPathVerdict } from '../src/shared/runtime-ipc'
import {
  MAX_PASTED_IMAGE_BYTES,
  MAX_PASTED_IMAGE_PIXELS,
  isPastedImage,
  isPastedImageName,
  PASTED_IMAGE_TOO_LARGE,
} from '../src/shared/pasted-images'
import { MAX_HANDED_PATHS } from '../src/shared/text-budgets'

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, rm: vi.fn(fs.rm) }
})

/**
 * A PNG whose HEADER is real, because {@link pngSize} reads it — signature, an IHDR length and type,
 * then the width and height the chip will quote. The pixel data is filler; nothing here decodes it.
 */
function png(width = 1512, height = 982, filler = 64): Buffer {
  const head = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0)
  head.writeUInt32BE(13, 8)
  head.write('IHDR', 12, 'ascii')
  head.writeUInt32BE(width, 16)
  head.writeUInt32BE(height, 20)
  return Buffer.concat([head, Buffer.alloc(filler, 7)])
}

const PNG = png()
const SIZE = { width: 1512, height: 982, bytes: PNG.length }

describe('writing the clipboard’s picture down (254 §2)', () => {
  let dir: string
  let userData: string
  let root: string
  let cwd: string

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'brobot2-pasted-')))
    // ⛔ **`userData` is a CHILD of the fixture root**, because {@link pastedImagesRoot} answers with
    // its SIBLING — see the module's own note. Handed the fixture root itself, the
    // pasted directory would land in the system temp beside every other run's, which is exactly what
    // happened while this change was being written: three tests went red on each other's leftovers.
    userData = join(dir, 'user-data')
    root = pastedImagesRoot(userData)
    cwd = join(dir, 'repo')
    mkdirSync(cwd, { recursive: true })
  })

  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('🔴 a pasted image becomes a real file, and a classified PATH — not bytes on the wire', async () => {
    const verdict = await pastePicture(root, PNG, cwd)

    expect('handed' in verdict, JSON.stringify(verdict)).toBe(true)
    if (!('handed' in verdict)) return
    // ⛔ **`kind: 'file'` comes from `stat`, not from this module's confidence** — it went through
    // `classifyHandedPath` like every other gesture's path.
    expect(verdict.handed.kind).toBe('file')
    expect(verdict.handed.path.startsWith(root)).toBe(true)
    // ⚑ The bytes really landed, unchanged: the agent will read this file, and BroBot will not.
    expect(readFileSync(verdict.handed.path)).toEqual(PNG)
    // ⛔ The SIZE rides back as a caption for the chip — see `HandedPath.pasted`.
    expect(verdict.handed.pasted).toEqual(SIZE)
  })

  it('⛔ the name is BroBot’s own and says what it is — no clock, no content, no chosen name', () => {
    // ⚠️ **A timestamp is a fact about somebody's day** that would live in the model's prompt and in
    // the transcript forever. ⛔ **And the NAME is what makes every surface agree** (099/064): the
    // chip, the queue restore and the transcript all read `isPastedImage(path)` — one fact, one
    // function, main's own choice, and nothing a renderer can invent for a file it did not write.
    expect(PASTED_IMAGES_DIRNAME).toBe('pasted-images')
    expect(isPastedImage(`/x/pasted-${'a'.repeat(32)}.png`)).toBe(true)
    expect(isPastedImage(`C:\\pictures\\pasted-${'a'.repeat(32)}.png`)).toBe(true)
    expect(isPastedImageName(`folder\\pasted-${'a'.repeat(32)}.png`)).toBe(false)
    // 🔴 **NAMED after `userData`, not merely beside it** — and this is the assertion that would have
    // caught the second version of `pastedImagesRoot`. `join(dirname(userData), 'pasted-images')` is
    // app-owned only by accident of the app's name (`@brobot2/desktop`); a data folder directly under
    // Application Support — a `--user-data-dir` a person picks, or an unscoped name like `BroBot2` —
    // has Application Support ITSELF as its dirname. ⚠️ Nothing under a `--user-data-dir` could see it.
    expect(pastedImagesRoot(resolve('/Users/x/Library/Application Support/BroBot2'))).toBe(
      resolve('/Users/x/Library/Application Support/BroBot2-pasted-images'),
    )
    expect(pastedImagesRoot(resolve('/Users/x/Library/Application Support/@brobot2/desktop'))).toBe(
      resolve('/Users/x/Library/Application Support/@brobot2/desktop-pasted-images'),
    )
    // ⚑ The paired negatives, or the matcher would be `true` and the rule would be nothing.
    for (const other of [
      '/x/holiday.png',
      '/x/pasted-nothex.png',
      `/x/pasted-${'a'.repeat(31)}.png`,
    ]) {
      expect(isPastedImage(other), other).toBe(false)
    }
  })

  it('🔴 the SAME picture pasted twice is ONE file and one path — so `stage()` can dedup it', async () => {
    // ⛔ **The name is a digest of the bytes, and that is a correction from the review.** With a
    // random name, ⌘V twice produced two files, two chips reading the identical *"an image you
    // pasted"*, two identical undo sentences, and the same picture quoted to the model twice — with
    // `stage()`'s *"the same path twice is not two attachments"* rule unreachable by construction.
    const first = await pastePicture(root, PNG, cwd)
    const second = await pastePicture(root, PNG, cwd)

    expect('handed' in first && 'handed' in second).toBe(true)
    if (!('handed' in first) || !('handed' in second)) return
    expect(second.handed.path).toBe(first.handed.path)
    expect(readdirSync(root)).toHaveLength(1)
    expect(isPastedImage(first.handed.path)).toBe(true)

    // ⚑ **The paired positive: a DIFFERENT picture is a different file**, or the digest would be a
    // constant and every paste would overwrite the last one.
    const other = await pastePicture(root, png(800, 600), cwd)
    expect('handed' in other && other.handed.path).not.toBe(first.handed.path)
    expect(readdirSync(root)).toHaveLength(2)
  })

  it('🔴 the name only ever appears on a COMPLETE file — written aside, then renamed into place', async () => {
    // ⛔ **`writeFile(…, {flag:'wx'})` creates the file at `open` and fills it afterwards**, so a
    // second paste of the same picture took the `EEXIST` branch while the first was still writing and
    // handed the agent a partial file — and content addressing made that PERMANENT: a truncated file
    // left by a crash matched every future paste of that screenshot forever.
    const big = png(2000, 1500, 400_000)
    const [first, second] = await Promise.all([
      pastePicture(root, big, cwd),
      pastePicture(root, big, cwd),
    ])

    expect('handed' in first && 'handed' in second).toBe(true)
    if (!('handed' in first) || !('handed' in second)) return
    expect(second.handed.path).toBe(first.handed.path)
    // ⚑ **Whole, not merely present** — which is the property `wx` could not give.
    expect(readFileSync(first.handed.path)).toEqual(big)
    // ⚠️ …and no temporary is left where a chip could ever name it.
    expect(readdirSync(root)).toEqual([basename(first.handed.path)])
  })

  it('⛔ `outside this conversation’s folder` is DECIDED, not assumed — and it is normally true', async () => {
    // 🔒 A pasted image lives in BroBot's directory, which is not anybody's repository — so the
    // message says "outside", truthfully, every time. ⚠️ It is still an ANSWER rather than a
    // constant, which is what this pins: point the cwd at the folder and it flips.
    const away = await pastePicture(root, PNG, cwd)
    expect('handed' in away && away.handed.outsideCwd).toBe(true)

    mkdirSync(root, { recursive: true })
    const inside = await pastePicture(root, PNG, realpathSync(root))
    // ⚠️ **Narrowed first, and that is not style** (found by the review over this file). Written as
    // `expect('handed' in inside && inside.handed.outsideCwd).toBe(false)`, the assertion is
    // satisfied by a REFUSAL — `false && …` is `false` — so a `pastePicture` that had stopped
    // producing anything at all would have passed the half of this test that claims it flips.
    expect('handed' in inside, JSON.stringify(inside)).toBe(true)
    if (!('handed' in inside)) return
    expect(inside.handed.outsideCwd).toBe(false)
  })

  it('🔴 an image past the ceiling is refused with the attachment action, and NOTHING is written', async () => {
    // ⛔ `106`: a cap is fine, a silent cap is not — and the refusal has to happen before the write,
    // or a refused paste leaves a file behind that somebody could later attach.
    const huge = Buffer.alloc(MAX_PASTED_IMAGE_BYTES * 2)

    const verdict = await pastePicture(root, huge, cwd)

    expect('refusal' in verdict).toBe(true)
    if (!('refusal' in verdict)) return
    expect(verdict.refusal).toBe('Picture too large. Attach it as a file.')
    // ⚑ …and the builder really is the thing that produced it, so the two cannot drift apart.
    expect(verdict.refusal).toBe(PASTED_IMAGE_TOO_LARGE)
    // ⚑ Not even the directory: a refusal leaves the disk exactly as it found it.
    expect(() => statSync(root)).toThrow()
  })

  it('🔴 a picture too LARGE to encode is refused before the encode with the attachment action', async () => {
    // ⛔ **The bound that comes before `toPNG()`** (review). The byte ceiling is checked on the
    // ENCODED buffer, so it bounds the disk and nothing else: a 20,000 × 20,000 canvas is gigabytes
    // of allocate-and-encode in the process that owns every live session, and the refusal it would
    // have quoted is unreachable because the process dies producing the number.
    expect(tooManyPixels(1512, 982)).toBeNull()
    expect(tooManyPixels(6016, 3384), 'a Pro Display XDR is refused').toBeNull()
    const refusal = tooManyPixels(20_000, 20_000)
    expect(refusal).toBe('Picture too large. Attach it as a file.')
    // ⚑ The boundary itself, both sides, so the comparison is not off by one.
    expect(tooManyPixels(MAX_PASTED_IMAGE_PIXELS, 1)).toBeNull()
    expect(tooManyPixels(MAX_PASTED_IMAGE_PIXELS + 1, 1)).not.toBeNull()
  })

  it('🔴 the chip’s numbers come out of the PNG BroBot wrote, never out of the clipboard’s opinion', async () => {
    // ⛔ **`nativeImage.getSize()` answers in DIPs** (review). A Retina grab reports `1512 × 982`
    // while `toPNG()` encodes `3024 × 1964` — so the chip, whose whole job is to say something true
    // about a picture whose name is suppressed, would have reported half the real thing.
    // ⚑ The IHDR cannot disagree with the file, because it came out of it.
    expect(pngSize(png(3024, 1964))).toEqual({
      width: 3024,
      height: 1964,
      bytes: png(3024, 1964).length,
    })
    // ⚠️ …and a buffer that is not a PNG has no size rather than a made-up one — which is also how
    // `pastePicture` tells an undecodable clipboard from a picture.
    expect(pngSize(Buffer.alloc(0))).toBeNull()
    expect(pngSize(Buffer.alloc(64, 7))).toBeNull()
    expect(pngSize(png(0, 10))).toBeNull()
    const notIhdr = png()
    notIhdr.write('IDAT', 12, 'ascii')
    expect(pngSize(notIhdr)).toBeNull()
  })

  it('⚑ …and an image EXACTLY at the ceiling is allowed — the bound is not off by one', async () => {
    // ⛔ **Measured without writing 32 MB to a disk on every CI run.** The root is a FILE, so the
    // write cannot succeed — and which refusal comes back is what separates `>` from `>=`: past the
    // bound it never reaches the disk at all, at the bound it tries and fails for another reason.
    const blocked = join(dir, 'not-a-directory')
    writeFileSync(blocked, 'x')
    const exactly = png(4, 4, MAX_PASTED_IMAGE_BYTES - 24)
    expect(exactly.length).toBe(MAX_PASTED_IMAGE_BYTES)

    const verdict = await pastePicture(blocked, exactly, cwd)

    expect('refusal' in verdict && verdict.refusal).toContain('could not be saved')
    expect('refusal' in verdict && verdict.refusal).not.toContain('BroCrew writes at most')
  })

  it('an empty buffer is a refusal rather than a 0-byte attachment', async () => {
    // `nativeImage` answers with nothing for a clipboard holding an image it cannot decode, and
    // a zero-byte `.png` staged as an attachment would spend a whole turn to learn that.
    const verdict = await pastePicture(root, Buffer.alloc(0), cwd)

    expect('refusal' in verdict).toBe(true)
    if (!('refusal' in verdict)) return
    expect(verdict.refusal).toContain('could not be read off the clipboard')
    expect(() => statSync(root)).toThrow()
  })

  it('the paste caption SURVIVES the launcher’s re-caption, and the SEND drops it', async () => {
    // The launcher's re-caption keeps the record it was given, so the chip still says "an image you
    // pasted". The send keeps only what main re-derives from the filesystem, and `pasted` is not
    // a fact the filesystem has.
    const verdict = await pastePicture(root, PNG, cwd)
    expect('handed' in verdict).toBe(true)
    if (!('handed' in verdict)) return

    expect(await captionHandedPaths([verdict.handed], cwd)).toEqual([verdict.handed])
    const sent = await recheckHandedPaths([verdict.handed], cwd)
    expect('paths' in sent, JSON.stringify(sent)).toBe(true)
    if (!('paths' in sent)) return
    expect(sent.paths[0]?.pasted).toBeUndefined()
    // Losing it costs nothing: the chip reads the NAME, and the name crosses.
    expect(isPastedImage(sent.paths[0]?.path ?? '')).toBe(true)
    expect(sent.paths[0]?.path).toContain(PASTED_IMAGES_DIRNAME)
  })

  // Windows cannot create a filename containing a newline, so this filesystem witness is POSIX-only.
  it.skipIf(platform() === 'win32')(
    'keeps a pasted image whose parent directory contains a newline',
    async () => {
      const root = join(dir, 'images\nfrom a note')
      mkdirSync(root, { recursive: true })
      const verdict = await pastePicture(root, PNG, cwd)
      expect('handed' in verdict).toBe(true)
      if (!('handed' in verdict)) throw new Error('pasted image did not classify')
      expect(verdict.handed.path.startsWith(root)).toBe(true)
      expect(readdirSync(root)).toHaveLength(1)
      expect(await recheckHandedPaths([verdict.handed], cwd)).toEqual({
        paths: [{ path: verdict.handed.path, kind: 'file', outsideCwd: true }],
      })
    },
  )
})

describe('files sent as their contents by a client without the Mac’s disk', () => {
  let dir: string
  let root: string
  let cwd: string

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'brobot2-sent-')))
    root = pastedImagesRoot(join(dir, 'user-data'))
    cwd = join(dir, 'repo')
    mkdirSync(cwd, { recursive: true })
    writeFileSync(join(cwd, 'notes.md'), '# notes\n')
  })

  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const PLAN = new TextEncoder().encode('%PDF-1.7 fictional plan')
  const send = (files: unknown[], paths: unknown[] = []) =>
    handAttachments({ paths, files }, cwd, root)
  const handed = (verdict: DroppedPathVerdict | undefined) => {
    if (verdict === undefined || !('handed' in verdict)) throw new Error(JSON.stringify(verdict))
    return verdict.handed
  }

  it('lands on the Mac in a folder of its own, under its own name, and comes back as a path', async () => {
    const [verdict] = await send([{ bytes: PLAN, name: 'garden plan.pdf' }])
    const file = handed(verdict)

    expect(dirname(dirname(file.path))).toBe(root)
    expect(isSentFileFolderName(basename(dirname(file.path)))).toBe(true)
    expect(basename(file.path)).toBe('garden plan.pdf')
    expect(new Uint8Array(readFileSync(file.path))).toEqual(PLAN)
    expect(file).toEqual({ path: file.path, kind: 'file', outsideCwd: true })
  })

  it('is one path when the same file is sent twice', async () => {
    const [first, second] = await send([
      { bytes: PLAN, name: 'plan.pdf' },
      { bytes: PLAN, name: 'plan.pdf' },
    ])
    expect(handed(first).path).toBe(handed(second).path)
    expect(readdirSync(root)).toHaveLength(1)
  })

  it('keeps the existing path and bytes when a file arrives in chunks', async () => {
    const name = 'garden plan.pdf'
    const [existing] = await send([{ bytes: PLAN, name }])
    async function* bytes() {
      yield PLAN.subarray(0, 5)
      yield PLAN.subarray(5)
    }

    const streamed = await saveSentFileStream(root, { name, bytes: bytes() }, cwd)

    expect(streamed).toEqual(existing)
    expect(new Uint8Array(readFileSync(handed(streamed).path))).toEqual(PLAN)
    expect(readdirSync(root)).toEqual([basename(dirname(handed(streamed).path))])
  })

  it('returns the saved attachment when its empty staging folder cannot be removed', async () => {
    const name = 'garden plan.pdf'
    const [existing] = await send([{ bytes: PLAN, name }])
    const path = handed(existing).path
    rmSync(path)
    const cleanupError = Object.assign(new Error('fictional staging removal failure'), {
      code: 'EIO',
    })
    const removeStage = vi.mocked(rm).mockRejectedValueOnce(cleanupError)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    async function* bytes() {
      yield PLAN
    }

    try {
      const streamed = await saveSentFileStream(root, { name, bytes: bytes() }, cwd)
      const orphans = readdirSync(root).filter((folder) => folder !== basename(dirname(path)))
      expect(orphans).toHaveLength(1)
      const stage = join(root, orphans[0]!)
      expect(isSentFileFolderName(basename(stage))).toBe(true)
      expect(readdirSync(stage)).toEqual([])
      expect(removeStage).toHaveBeenLastCalledWith(stage, { recursive: true, force: true })
      expect(new Uint8Array(readFileSync(path))).toEqual(PLAN)
      expect(streamed).toEqual(existing)
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('staging folder'), cleanupError)
    } finally {
      removeStage.mockReset()
      warning.mockRestore()
    }
  })

  it('discards the partial file when an upload stream is interrupted', async () => {
    async function* interrupted() {
      yield PLAN.subarray(0, 5)
      throw new Error('fictional upload interruption')
    }

    const verdict = await saveSentFileStream(
      root,
      { name: 'garden plan.pdf', bytes: interrupted() },
      cwd,
    )

    expect(verdict).toEqual({ refusal: expect.stringContaining('fictional upload interruption') })
    expect(readdirSync(root)).toEqual([])
  })

  it('past the paste size it is still saved whole: a file has no size limit', async () => {
    const big = new Uint8Array(MAX_PASTED_IMAGE_BYTES + 1)
    const [verdict] = await send([{ bytes: big, name: 'big.mov' }])
    expect(readFileSync(handed(verdict).path).length).toBe(big.length)
  })

  it('keeps only the last part of its name, and replaces what Windows or macOS cannot hold', async () => {
    const [verdict] = await send([{ bytes: PLAN, name: '../../escape.md' }])
    expect(dirname(dirname(handed(verdict).path))).toBe(root)
    expect(basename(handed(verdict).path)).toBe('escape.md')

    expect(sentFileName('C:\\Users\\someone\\notes.md')).toBe('notes.md')
    expect(sentFileName('a:b?<c>|"d"*.txt')).toBe('a_b__c___d__.txt')
    expect(sentFileName('tab\there.txt')).toBe('tab_here.txt')
    expect(sentFileName('..')).toBe('__')
    expect(sentFileName('report. ')).toBe('report__')
    expect(sentFileName('')).toBe('_')
    expect(sentFileName('CON.txt')).toBe('_CON.txt')
    expect(sentFileName('console.txt')).toBe('console.txt')
  })

  it('leaves the window’s path route as it was, and puts paths first', async () => {
    const notes = join(cwd, 'notes.md')
    expect(await handAttachments({ paths: [notes] }, cwd, root)).toEqual(
      await classifyDroppedPaths([notes], cwd),
    )
    expect(existsSync(root)).toBe(false)

    const [path, file] = await send([{ bytes: PLAN, name: 'plan.pdf' }], [notes])
    expect(handed(path).path).toBe(notes)
    expect(basename(handed(file).path)).toBe('plan.pdf')
  })

  it('shares the attachment ceiling with paths, and skips what is not a file', async () => {
    const notes = join(cwd, 'notes.md')
    const paths = Array.from({ length: MAX_HANDED_PATHS - 1 }, () => notes)
    const files = [
      { bytes: PLAN, name: 'one.pdf' },
      { bytes: 'not bytes', name: 'two.pdf' },
      { bytes: new TextEncoder().encode('b'), name: 'three.pdf' },
      { bytes: new TextEncoder().encode('c'), name: 'four.pdf' },
    ]
    const verdicts = await send(files, paths)
    expect(verdicts).toHaveLength(MAX_HANDED_PATHS + 1)
    expect(basename(handed(verdicts[MAX_HANDED_PATHS - 1]).path)).toBe('one.pdf')
    expect(verdicts.at(-1)).toEqual({ refusal: tooManyDropped(2) })
  })

  it('nothing a person pasted or sent is deleted, however old, by the next paste or save', async () => {
    const picture = handed(await pastePicture(root, PNG, cwd)).path
    const file = handed((await send([{ bytes: PLAN, name: 'plan.pdf' }]))[0]).path
    const monthAgo = (Date.now() - 30 * 24 * 60 * 60 * 1000) / 1000
    for (const path of [picture, file, dirname(file)]) utimesSync(path, monthAgo, monthAgo)

    await pastePicture(root, png(800, 600), cwd)
    await send([{ bytes: new TextEncoder().encode('next'), name: 'next.pdf' }])

    expect(readFileSync(picture)).toEqual(PNG)
    expect(new Uint8Array(readFileSync(file))).toEqual(PLAN)
  })
})
