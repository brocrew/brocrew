import type { PastedImage } from './attachment-contracts'
import { pathTail } from './path-tail'
import { MAX_HANDED_PATHS } from './text-budgets'

/**
 * # ⛔ The three sentences a paste can end in (254 §2)
 *
 * ⚠️ **A paste is a gesture somebody is waiting on**, like a drop and unlike the caption pass — so
 * every way it can fail owes them a sentence rather than a silence (`106`, `118`, `169`). These are
 * the ones the classifier cannot produce, because they are about the CLIPBOARD rather than about a
 * path: by the time `classifyHandedPath` sees anything, the file exists.
 */

/**
 * ⚠️ **The clipboard held something, and it was not a picture.** The renderer knows only that the
 * paste carried an entry with no path on this machine; whether that entry is an image is main's to
 * answer, because main is the only side that may look.
 */
export const NO_IMAGE_ON_CLIPBOARD =
  'there is no picture on the clipboard — copy an image, or drop a file in'

/**
 * ⛔ **How large a pasted image BroBot will write.**
 *
 * ⚠️ **This is a DISK bound and it says so.** A full-screen retina grab is a few megabytes; this is
 * generous enough that no screenshot meets it and small enough that a runaway paste cannot fill a
 * disk BroBot is only borrowing. ⚑ **It is NOT a claim about what the agent can read** — the
 * provider's own read has its own limit, which this app does not model and must not pretend to.
 */
export const MAX_PASTED_IMAGE_BYTES = 32 * 1024 * 1024

/** The action for a picture that exceeds the paste size. */
export function pastedImageTooBig(): string {
  return 'Picture too large. Attach it as a file.'
}

/**
 * ⚠️ **What a paste carrying more than one pathless entry is told** (254 §2).
 *
 * ⛔ **The clipboard holds ONE image.** `clipboard.readImage()` is a single answer, so a paste that
 * arrived with several pathless entries can only become one attachment — and `106`'s rule is that
 * the ones that did not make it are named rather than dropped in silence.
 */
export function onlyOnePastedImage(extra: number): string {
  return `only one picture can come off the clipboard at a time — ${extra} more ${
    extra === 1 ? 'was' : 'were'
  } not added`
}

/**
 * ⛔ **The ceiling, checked BEFORE the clipboard is read** (254 §2, from the adversarial pass).
 *
 * ⚠️ **This gesture is the only one whose refusal has a side effect to avoid.** A drop that hits the
 * ceiling costs nothing; a paste that hits it after main has already written the file leaves a PNG
 * on disk that no chip, no draft and no transcript ever referenced. ⛔ The
 * composer's own `stage()` still owns the ceiling — this is a precondition on the WRITE, and it says
 * so, because `106`'s rule is that the person is told what did not happen.
 */
export function noRoomForPastedImage(): string {
  return `Up to ${MAX_HANDED_PATHS} attachments per message.`
}

/**
 * ⛔ **How many pixels BroBot will re-encode** (254 §2, found by the adversarial pass).
 *
 * ⚠️ **{@link MAX_PASTED_IMAGE_BYTES} bounds the DISK and nothing else** — it is checked on the
 * encoded buffer, which only exists after `clipboard.readImage()` has decoded the pasteboard and
 * `toPNG()` has allocated and encoded it, both synchronously, in the process that owns every live
 * session. ⛔ **A 20,000 × 20,000 canvas copied out of a design tool is gigabytes of that, and the
 * refusal sentence is unreachable because the process dies producing the number it would quote.**
 *
 * ⚑ **This is the bound that comes BEFORE the encode**, taken from the size the clipboard reports.
 * A Pro Display XDR is 20.4 megapixels, so this is two of them side by side: past it, the thing on
 * the clipboard is not a screenshot and BroBot will not spend the main process on it.
 *
 * ⚠️ **What it still cannot bound, said plainly: the DECODE.** `readImage()` has already run by the
 * time anything can ask how big the result is, and Electron offers no way to look first.
 */
export const MAX_PASTED_IMAGE_PIXELS = 40_000_000

/** The same action applies when the picture exceeds the pixel size. */
export function pastedImageTooManyPixels(): string {
  return 'Picture too large. Attach it as a file.'
}

/**
 * # ⛔ The one fact that says "a person pasted this", and it lives in the PATH (254 §2)
 *
 * ⚠️ **The first version of this carried a renderer-side flag, and the adversarial pass took it
 * apart from three directions at once**:
 *
 *  - **it did not survive the queue.** `overTheWire` maps `HandedPath` field by field, so a
 *    screenshot queued behind a running turn and then *"put back in the composer"* came back as its
 *    invented filename, with the file glyph and *"Don't send /…/pasted-a3f9….png"* on the undo —
 *    the exact three things §2 forbids, reachable through one ordinary gesture;
 *  - **it rode the caption wire unchecked.** `app:classify-attachments` applies no schema and
 *    `captionHandedPaths` spreads what it is given, so a flag on an arbitrary path would have made
 *    any file render as *"an image you pasted"* with the real path only in a hover `title`;
 *  - **it was the one field on `HandedPath` main could not re-derive**, which is the whole contract
 *    of that record (232 §1).
 *
 * ⛔ **So the authority is the NAME**, which main chose, which crosses every wire because it IS the
 * path, and which no renderer can invent for a file it did not write. ⚑ **One function, used by
 * both sides** — that is the `197` remedy rather than the `197` defect: `pasted-image.ts` builds
 * names with {@link pastedImageName} and matches with this; the composer asks this and nothing else.
 *
 * ⚠️ **It is a CAPTION rule and never a permission.** Somebody who creates a file with this name by
 * hand gets a chip that says "an image you pasted" about a file they made — which is true enough to
 * be harmless, and is the reason this is allowed to be a name test at all.
 */
const PASTED_IMAGE_NAME = /^pasted-[0-9a-f]{32}\.png$/

/** The name for a pasted image, from a hex digest of its own bytes — see {@link isPastedImage}. */
export function pastedImageName(digest: string): string {
  return `pasted-${digest.slice(0, 32)}.png`
}

/** ⛔ Is this path one BroBot wrote from the clipboard? — decided by the name, on either side. */
export function isPastedImage(path: string): boolean {
  return isPastedImageName(pathTail(path))
}

/** Directory entries are names, not paths: a literal backslash in one is not a separator. */
export function isPastedImageName(name: string): boolean {
  return PASTED_IMAGE_NAME.test(name)
}

/** ⛔ How a pasted image describes itself on a chip — one wording, so the surfaces cannot drift. */
export function pastedImageLabel(image: PastedImage | undefined): string {
  if (image === undefined) return 'an image you pasted'
  const kb = Math.max(1, Math.round(image.bytes / 1024))
  return `an image you pasted · ${image.width} × ${image.height} · ${kb} KB`
}
