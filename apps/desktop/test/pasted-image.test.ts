import {
  existsSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { platform, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  captionHandedPaths,
  classifyDroppedPaths,
  recheckHandedPaths,
  tooManyDropped,
} from '../src/main/runtime/handed-path'
import {
  PASTED_IMAGES_DIRNAME,
  PASTED_IMAGE_TTL_MS,
  handAttachments,
  isSentFileFolderName,
  pastePicture,
  pastedImagesRoot,
  pngSize,
  sentFileName,
  sweepPastedImages,
  tooManyPixels,
  writePastedImage,
} from '../src/main/runtime/pasted-image'
import {
  MAX_PASTED_IMAGE_BYTES,
  MAX_PASTED_IMAGE_PIXELS,
  isPastedImage,
  isPastedImageName,
  pastedImageTooBig,
  type DroppedPathVerdict,
} from '../src/shared/runtime-ipc'
import { MAX_HANDED_PATHS } from '../src/shared/text-budgets'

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
    const verdict = await writePastedImage(root, PNG, cwd)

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
    const first = await writePastedImage(root, PNG, cwd)
    const second = await writePastedImage(root, PNG, cwd)

    expect('handed' in first && 'handed' in second).toBe(true)
    if (!('handed' in first) || !('handed' in second)) return
    expect(second.handed.path).toBe(first.handed.path)
    expect(readdirSync(root)).toHaveLength(1)
    expect(isPastedImage(first.handed.path)).toBe(true)

    // ⚑ **The paired positive: a DIFFERENT picture is a different file**, or the digest would be a
    // constant and every paste would overwrite the last one.
    const other = await writePastedImage(root, png(800, 600), cwd)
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
      writePastedImage(root, big, cwd),
      writePastedImage(root, big, cwd),
    ])

    expect('handed' in first && 'handed' in second).toBe(true)
    if (!('handed' in first) || !('handed' in second)) return
    expect(second.handed.path).toBe(first.handed.path)
    // ⚑ **Whole, not merely present** — which is the property `wx` could not give.
    expect(readFileSync(first.handed.path)).toEqual(big)
    // ⚠️ …and no temporary is left where a chip could ever name it.
    expect(readdirSync(root)).toEqual([basename(first.handed.path)])
  })

  it('⛔ …and a half-written temporary is swept like anything else this module leaves behind', async () => {
    // A `.part` from a crash or a full disk is this module's own litter and matches nothing else.
    mkdirSync(root, { recursive: true })
    const litter = join(root, `pasted-${'f'.repeat(32)}.png.0123456789ab.part`)
    writeFileSync(litter, 'half')
    const old = (Date.now() - PASTED_IMAGE_TTL_MS * 2) / 1000
    utimesSync(litter, old, old)

    expect(await sweepPastedImages(root, Date.now())).toBe(1)
    expect(() => statSync(litter)).toThrow()
    // ⚑ …and a FRESH one is left alone, because it may be a write in flight.
    const busy = join(root, `pasted-${'e'.repeat(32)}.png.ba9876543210.part`)
    writeFileSync(busy, 'writing')
    expect(await sweepPastedImages(root, Date.now())).toBe(0)
    expect(statSync(busy).isFile()).toBe(true)
  })

  it('🔴 …and re-pasting an old picture REFRESHES it, so the sweep cannot take it out from under you', async () => {
    // ⚠️ **The consequence of content-addressing, and it had to be handled.** ⚑ `rename` gives it
    // for free — the file that ends up at the path is the one just written — where the earlier
    // `wx`-plus-`utimes` shape had to remember to do it. Without it, a screenshot from ten days ago,
    // pasted again this morning, would be staged and then removed by the next sweep.
    const first = await writePastedImage(root, PNG, cwd)
    expect('handed' in first).toBe(true)
    if (!('handed' in first)) return
    const old = (Date.now() - PASTED_IMAGE_TTL_MS * 2) / 1000
    utimesSync(first.handed.path, old, old)

    await writePastedImage(root, PNG, cwd)

    expect(Date.now() - statSync(first.handed.path).mtimeMs).toBeLessThan(60_000)
    expect(await sweepPastedImages(root, Date.now())).toBe(0)
  })

  it('⛔ `outside this conversation’s folder` is DECIDED, not assumed — and it is normally true', async () => {
    // 🔒 A pasted image lives in BroBot's directory, which is not anybody's repository — so the
    // message says "outside", truthfully, every time. ⚠️ It is still an ANSWER rather than a
    // constant, which is what this pins: point the cwd at the folder and it flips.
    const away = await writePastedImage(root, PNG, cwd)
    expect('handed' in away && away.handed.outsideCwd).toBe(true)

    mkdirSync(root, { recursive: true })
    const inside = await writePastedImage(root, PNG, realpathSync(root))
    // ⚠️ **Narrowed first, and that is not style** (found by the review over this file). Written as
    // `expect('handed' in inside && inside.handed.outsideCwd).toBe(false)`, the assertion is
    // satisfied by a REFUSAL — `false && …` is `false` — so a `writePastedImage` that had stopped
    // producing anything at all would have passed the half of this test that claims it flips.
    expect('handed' in inside, JSON.stringify(inside)).toBe(true)
    if (!('handed' in inside)) return
    expect(inside.handed.outsideCwd).toBe(false)
  })

  it('🔴 an image past the ceiling is refused with the attachment action, and NOTHING is written', async () => {
    // ⛔ `106`: a cap is fine, a silent cap is not — and the refusal has to happen before the write,
    // or a refused paste leaves a file behind that somebody could later attach.
    const huge = Buffer.alloc(MAX_PASTED_IMAGE_BYTES * 2)

    const verdict = await writePastedImage(root, huge, cwd)

    expect('refusal' in verdict).toBe(true)
    if (!('refusal' in verdict)) return
    expect(verdict.refusal).toBe('Picture too large. Attach it as a file.')
    // ⚑ …and the builder really is the thing that produced it, so the two cannot drift apart.
    expect(verdict.refusal).toBe(pastedImageTooBig())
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
    // `writePastedImage` tells an undecodable clipboard from a picture.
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

    const verdict = await writePastedImage(blocked, exactly, cwd)

    expect('refusal' in verdict && verdict.refusal).toContain('could not be saved')
    expect('refusal' in verdict && verdict.refusal).not.toContain('BroCrew writes at most')
  })

  it('an empty buffer is a refusal rather than a 0-byte attachment', async () => {
    // `nativeImage` answers with nothing for a clipboard holding an image it cannot decode, and
    // a zero-byte `.png` staged as an attachment would spend a whole turn to learn that.
    const verdict = await writePastedImage(root, Buffer.alloc(0), cwd)

    expect('refusal' in verdict).toBe(true)
    if (!('refusal' in verdict)) return
    expect(verdict.refusal).toContain('could not be read off the clipboard')
    expect(() => statSync(root)).toThrow()
  })

  it('the paste caption SURVIVES the launcher’s re-caption, and the SEND drops it', async () => {
    // The launcher's re-caption keeps the record it was given, so the chip still says "an image you
    // pasted". The send keeps only what main re-derives from the filesystem, and `pasted` is not
    // a fact the filesystem has.
    const verdict = await writePastedImage(root, PNG, cwd)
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
      const verdict = await writePastedImage(root, PNG, cwd)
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

/**
 * # ⛔ Who deletes it, and what happens if the message is never sent (254 §2)
 *
 * ⚠️ **Nothing deletes it during the conversation.** The agent reads the file at its own pace AFTER
 * the send, and the transcript names the path for as long as the conversation exists.
 * ⚑ **So the answer is age, at app start** — an abandoned paste is gone within a week, and nothing
 * on screen is ever removed under somebody, because the sweep runs before a window exists.
 */
describe('sweeping what was pasted and never sent (254 §2)', () => {
  let root: string

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'brobot2-sweep-')))
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  /**
   * A real pasted image at its real digest path, aged past the TTL — the file a startup sweep would
   * have already classified as old when the person pastes the same picture again.
   *
   * ⚠️ **Written by the module rather than named by hand.** `pastedImageName` truncates the sha256,
   * so a fixture spelling the digest out was not a name {@link isPastedImage} accepts and the sweep
   * skipped it — which made the first version of these two tests measure nothing.
   */
  const stalePasteOf = async (png: Buffer): Promise<string> => {
    const written = await writePastedImage(root, png, root)
    expect('handed' in written, JSON.stringify(written)).toBe(true)
    if (!('handed' in written)) throw new Error('unreachable')
    const when = (Date.now() - PASTED_IMAGE_TTL_MS * 2) / 1000
    utimesSync(written.handed.path, when, when)
    return written.handed.path
  }

  const aged = (name: string, ageMs: number): string => {
    const path = join(root, name)
    writeFileSync(path, 'x')
    const when = (Date.now() - ageMs) / 1000
    utimesSync(path, when, when)
    return path
  }

  it('🔴 old pasted images go, fresh ones stay', async () => {
    const old = aged(`pasted-${'a'.repeat(32)}.png`, PASTED_IMAGE_TTL_MS + 60_000)
    const fresh = aged(`pasted-${'b'.repeat(32)}.png`, 60_000)

    expect(await sweepPastedImages(root, Date.now())).toBe(1)

    expect(() => statSync(old)).toThrow()
    // ⚑ The paired positive, and it is the half that makes this a sweep rather than a delete: a
    // paste from this morning is still there.
    expect(statSync(fresh).isFile()).toBe(true)
  })

  it('⛔ it touches NOTHING it did not write — the blast radius of a wrong folder is zero', async () => {
    // ⚠️ **A sweep that removed whatever it found is one wrong `root` away from deleting somebody's
    // documents.** The pattern is this module's own output and nothing else.
    const mine = aged(`pasted-${'c'.repeat(32)}.png`, PASTED_IMAGE_TTL_MS + 60_000)
    const theirs = aged('holiday.png', PASTED_IMAGE_TTL_MS + 60_000)
    const nearly = aged('pasted-not-hex.png', PASTED_IMAGE_TTL_MS + 60_000)
    const wrongSuffix = aged(`pasted-${'d'.repeat(32)}.jpg`, PASTED_IMAGE_TTL_MS + 60_000)

    expect(await sweepPastedImages(root, Date.now())).toBe(1)

    expect(() => statSync(mine)).toThrow()
    for (const kept of [theirs, nearly, wrongSuffix]) expect(statSync(kept).isFile()).toBe(true)
  })

  it.skipIf(platform() === 'win32')(
    'keeps a literal backslash name that only resembles a pasted path',
    async () => {
      // POSIX permits a backslash in one file name; Windows treats it as a separator instead.
      const other = aged(`folder\\pasted-${'e'.repeat(32)}.png`, PASTED_IMAGE_TTL_MS + 60_000)
      expect(await sweepPastedImages(root, Date.now())).toBe(0)
      expect(statSync(other).isFile()).toBe(true)
    },
  )

  it('⚠️ a directory that is not there is the ordinary first run, not an error', async () => {
    // It never throws: the app has no business refusing to open because a week-old screenshot could
    // not be removed, and on a fresh install there is nothing to remove at all.
    await expect(sweepPastedImages(join(root, 'never-made'), Date.now())).resolves.toBe(0)
  })

  /**
   * # 🔴 The sweep that could unlink a file somebody had just pasted (262 §3)
   *
   * ⛔ **`259` lens D finding 4.** The startup sweep is deliberately not awaited, so it could `stat`
   * a digest path as older than the TTL, be descheduled, and land its `unlink` AFTER a re-paste had
   * atomically renamed a brand-new inode onto that same pathname — deleting a picture from seconds
   * ago, handing the chip a path that had already vanished, and refusing the send.
   *
   * ⚠️ **What these tests can and cannot prove, said before they are read.** The race itself is
   * threadpool scheduling and is not reproducible on demand; what IS decidable is the property that
   * makes it impossible — **every touch of the root happens one at a time, in call order**. So they
   * assert ORDERING, from outside, through the only two things a caller can see: how many files a
   * sweep removed, and whether the picture is still there afterwards.
   */
  describe('one at a time on the root (262 §3)', () => {
    it('🔴 a paste cannot BEGIN while a sweep is still walking the root', async () => {
      // ⛔ **The property, asserted directly.** Two hundred stale files make the sweep many awaits
      // long and the paste three; unserialized, the paste finishes first and every `unlink` after
      // that point is landing on a directory somebody else is writing into. ⚑ This is the one
      // assertion here that does not depend on which interleaving the threadpool happens to pick:
      // with the queue, the sweep has RESOLVED before the paste's first syscall.
      for (let each = 0; each < 200; each += 1) {
        aged(`pasted-${each.toString(16).padStart(32, '0')}.png`, PASTED_IMAGE_TTL_MS * 2)
      }
      let sweptAlready = false
      const sweeping = sweepPastedImages(root, Date.now()).then((count) => {
        sweptAlready = true
        return count
      })

      const pasting = pastePicture(root, PNG, root, Date.now())
      await pasting

      expect(sweptAlready, 'the paste ran while a sweep was still inside the root').toBe(true)
      expect(await sweeping).toBe(200)
    })

    it('🔴 a sweep already in flight cannot take out a picture pasted while it runs', async () => {
      // The paste writes to exactly the pathname the sweep is about to remove — a re-paste of an
      // image whose old copy has gone stale, which is the ordinary shape of this race.
      const stale = await stalePasteOf(PNG)
      expect(statSync(stale).mtimeMs).toBeLessThan(Date.now() - PASTED_IMAGE_TTL_MS)

      // ⚠️ **Not awaited**, exactly as `main/index.ts` starts it — that is the whole finding.
      const sweeping = sweepPastedImages(root, Date.now())
      const pasting = pastePicture(root, PNG, root, Date.now())

      expect(await sweeping, 'the startup sweep did not run first').toBe(1)
      const verdict = await pasting
      expect('handed' in verdict, JSON.stringify(verdict)).toBe(true)
      if (!('handed' in verdict)) return
      // 🔴 The picture the person pasted is still there — and it is the FRESH inode, not the one
      // the sweep had already classified as old and was on its way to unlinking.
      expect(verdict.handed.path).toBe(stale)
      expect(statSync(stale).size).toBe(PNG.length)
      expect(statSync(stale).mtimeMs).toBeGreaterThan(Date.now() - 60_000)
    })

    it('⛔ …and in the other order, the paste finishes before the next sweep looks at all', async () => {
      // ⚑ **The ordering signature.** The paste's own sweep removes the stale copy and then writes a
      // FRESH one, so the sweep queued behind it finds nothing old left to take: `0`. If the two
      // interleaved, the second sweep could see the stale inode and answer `1` — or take the fresh
      // file out from under the chip.
      const stale = await stalePasteOf(PNG)

      const pasting = pastePicture(root, PNG, root, Date.now())
      const sweeping = sweepPastedImages(root, Date.now())

      const verdict = await pasting
      expect('handed' in verdict).toBe(true)
      expect(await sweeping, 'the sweep ran inside the paste it was queued behind').toBe(0)
      expect(readdirSync(root)).toEqual([basename(stale)])
    })

    it('⚑ …and a paste that FAILS does not wedge the queue for every one after it', async () => {
      // ⛔ **A lock that fails closed on a job it was only supposed to order** is the way this goes
      // wrong. The queue holds a twin that settles either way; the caller still gets the refusal.
      const blocked = join(root, 'blocked')
      writeFileSync(blocked, 'not a directory')
      const refused = await pastePicture(blocked, PNG, root, Date.now())
      expect('refusal' in refused, JSON.stringify(refused)).toBe(true)

      const after = await pastePicture(root, PNG, root, Date.now())
      expect('handed' in after, 'one failed paste refused every paste after it').toBe(true)
    })

    it('⛔ the paste SWEEPS before it writes, which is why an abandoned draft has a bound', async () => {
      // ⚠️ `window-all-closed` deliberately does not quit, so this app runs for weeks: a start-only
      // sweep would promise a week-long bound it could keep only on a process that restarts more
      // often than the bound.
      const old = aged(`pasted-${'d'.repeat(32)}.png`, PASTED_IMAGE_TTL_MS * 2)

      const verdict = await pastePicture(root, PNG, root, Date.now())

      expect(() => statSync(old), 'the paste did not sweep').toThrow()
      expect('handed' in verdict).toBe(true)
      if (!('handed' in verdict)) return
      // ⚑ …and BEFORE the write, never after — a sweep running afterwards could race the file it
      // had just created. The picture survives its own paste, which is what says the order held.
      expect(statSync(verdict.handed.path).size).toBe(PNG.length)
    })
  })

  it('⛔ the TTL is an argument, so the rule is testable rather than a week-long wait', async () => {
    const recent = aged(`pasted-${'e'.repeat(32)}.png`, 5_000)

    expect(await sweepPastedImages(root, Date.now(), 1_000)).toBe(1)
    expect(() => statSync(recent)).toThrow()
    // ⚑ …and the shipped constant is the week this module's note claims it is, so the default the
    // app runs with is the one that was argued for.
    expect(PASTED_IMAGE_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000)
  })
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
    handAttachments({ paths, files }, cwd, root, Date.now())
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

  it('past the paste size it is refused with the paste’s words, and nothing is written', async () => {
    const [verdict] = await send([
      { bytes: new Uint8Array(MAX_PASTED_IMAGE_BYTES + 1), name: 'big.mov' },
    ])
    expect(verdict).toEqual({ refusal: pastedImageTooBig() })
    expect(existsSync(root) ? readdirSync(root) : []).toEqual([])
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
    expect(await handAttachments({ paths: [notes] }, cwd, root, Date.now())).toEqual(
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

  it('is swept with the pasted pictures once its folder is a week old, and sending it again keeps it', async () => {
    const old = handed((await send([{ bytes: PLAN, name: 'old.pdf' }]))[0]).path
    const kept = handed(
      (await send([{ bytes: new TextEncoder().encode('k'), name: 'k.pdf' }]))[0],
    ).path
    const fresh = handed(
      (await send([{ bytes: new TextEncoder().encode('f'), name: 'f.pdf' }]))[0],
    ).path
    const aged = (Date.now() - PASTED_IMAGE_TTL_MS * 2) / 1000
    for (const path of [old, kept]) utimesSync(dirname(path), aged, aged)

    await send([{ bytes: new TextEncoder().encode('k'), name: 'k.pdf' }])
    expect(existsSync(dirname(old))).toBe(false)
    expect(await sweepPastedImages(root, Date.now())).toBe(0)
    expect(statSync(kept).isFile()).toBe(true)
    expect(statSync(fresh).isFile()).toBe(true)
  })

  it.skipIf(platform() === 'win32')(
    'leaves a link that only has a sent folder’s name',
    async () => {
      mkdirSync(root, { recursive: true })
      const theirs = join(dir, 'theirs')
      mkdirSync(theirs)
      writeFileSync(join(theirs, 'keep.md'), 'x')
      const link = join(root, 'a'.repeat(32))
      symlinkSync(theirs, link)
      const aged = (Date.now() - PASTED_IMAGE_TTL_MS * 2) / 1000
      utimesSync(theirs, aged, aged)
      lutimesSync(link, aged, aged)

      expect(await sweepPastedImages(root, Date.now())).toBe(0)
      expect(lstatSync(link).isSymbolicLink()).toBe(true)
      expect(readFileSync(join(theirs, 'keep.md'), 'utf8')).toBe('x')
    },
  )
})
