import { computed, ref, type ComputedRef } from 'vue'
import type { HandedPath } from '../../../shared/attachment-contracts'
import {
  MAX_HANDED_PATHS,
  noRoomForPastedImage,
  onlyOnePastedImage,
  type DroppedPathVerdict,
} from '../../../shared/runtime-ipc'
import type { useClientApi } from '../client-provider/injection'
import type { DraftHanding } from '../lib/drafts'

/**
 * The files a person hands to a message from the composer: the paperclip, a drop, a paste, and
 * taking one back. Every gesture stages through the draft's one handing.
 */
export function useComposerHanding(input: {
  composer: ReturnType<typeof useClientApi>['composer']
  handing: () => DraftHanding
  canAttach: () => boolean
  canType: ComputedRef<boolean>
  cwd: () => string
  staged: ComputedRef<readonly HandedPath[]>
  acquire: (work: () => Promise<readonly DroppedPathVerdict[] | null>) => Promise<void>
}) {
  const { composer, handing, canAttach, canType, cwd, staged, acquire } = input

  /**
   * ⛔ **The picker's refusal, at choose-time — kept in the DRAFT** (216 §3, moved by 292 §2).
   *
   * `106`/`118`/`169`: the gesture is not allowed to happen and then be undone. Main classifies what
   * came back before this ever sees it, so a bad choice produces a sentence here rather than a failed
   * turn later. ⚠️ `null` is CANCELLED and changes nothing — including the refusal already on screen,
   * because a person who opened the picker and thought better of it has not answered anything.
   *
   * ⛔ **It was a local `ref`, and a sentence about A shown only while A is on screen is half a
   * disclosure** (292 §2). The gesture whose refusal this is can be answered by main after the
   * composer that made it is gone — *"there is no image on the clipboard"* arriving for A while B is
   * on screen had nowhere to go at all. Held in the transaction it waits in A, like the chip does.
   */
  const attachRefusal = computed<string | null>({
    get: () => handing().refusal,
    set: (why) => handing().refuse(why),
  })

  /**
   * ⛔ **Whether anything can be staged here at all** — the paperclip's rule AND the drop's (218 §2).
   *
   * ⚑ **One predicate, because they are one question.** A composer that greyed the button and still
   * took a drop would be two answers to *"can you attach right now"*, which is the shape acceptance 7
   * is about. `canAttach` is the mount's opt-in (216), `canType` is the state (a launch in flight has
   * nothing to attach TO), and the ceiling is the ceiling.
   */
  const canStage = computed(
    () => !!composer && canAttach() && canType.value && staged.value.length < MAX_HANDED_PATHS,
  )

  async function attach(): Promise<void> {
    if (!composer || !canStage.value) return
    // ⛔ **Through {@link acquire}, like every other gesture that asks main something** (262 §1). A
    // picker is the SLOWEST of the three — it is a person deciding, in a modal that can stand open
    // for a minute — so a send in the middle of it is the likeliest instance of the defect, not the
    // rarest.
    await acquire(async () => {
      const chosen = await composer.chooseAttachment({ cwd: cwd() })
      // ⚠️ `null` is CANCELLED and changes nothing — including the refusal already on screen. Kept
      // out of `stage` rather than handed to it, because a drop has no cancel: by the time main sees
      // the paths the person has already let go. ⚑ {@link acquire} passes it straight through.
      return chosen === null ? null : [chosen]
    })
  }

  /**
   * # ⛔ Drop it on the composer (218 §2)
   *
   * ⚑ **A third GESTURE, not a third code path.** Everything below resolves paths and hands them to
   * {@link stage}; what a path IS, whether it exists, whether it is a folder and whether it is outside
   * the working directory are all still `classifyHandedPath` in main, exactly as the picker's are.
   *
   * ⛔ **BroBot never opens the file** (216), and here that is structural rather than disciplined: the
   * only thing the renderer can do with a `File` is send it across the preload bridge to
   * `webUtils.getPathForFile`, which returns a *path*. Nothing here reads bytes because nothing here
   * can — see `no-byte-authority.test.ts`, which now censuses this file for the web half of the same
   * rule (`FileReader`, `.arrayBuffer(`, `webkitGetAsEntry`).
   */

  /**
   * How many drag-enters are outstanding — a COUNTER, not a boolean.
   *
   * ⚠️ `dragenter` and `dragleave` both fire when the pointer crosses between the composer's own
   * children (the textarea, a chip, a button), so a boolean set on enter and cleared on leave flickers
   * the target off the moment the cursor reaches the field it is inviting you to drop on.
   */
  const dragDepth = ref(0)
  /**
   * ⛔ **`canStage` as well as the counter — found reviewing this diff.**
   *
   * ⚠️ Every handler below is gated on `canStage`, so it can only be raised when a drop is possible.
   * But `canStage` can go FALSE while a drag is still in the air: a permission card arriving turns a
   * live conversation `frozen` mid-gesture, and nothing lowers the counter for that. The composer was
   * left saying *"Drop to attach"* over a drop it would then silently ignore — `106`'s exact shape, and
   * the one this feature's own refusal path exists to avoid.
   */
  const dropping = computed(() => canStage.value && dragDepth.value > 0)

  /**
   * Is this drag carrying FILES? — the question that keeps the target from lighting up on a text drag.
   *
   * ⚠️ **`types` is all that is readable during a drag.** `dataTransfer.files` is empty until the drop
   * itself, by design: the page is not allowed to know what you are dragging until you let go. So the
   * target is offered on the promise of files and the refusal happens on the drop, which is also why
   * {@link attachRefusal} has to carry a sentence for a drop that turns out to hold nothing usable.
   */
  function carriesFiles(event: DragEvent): boolean {
    return Array.from(event.dataTransfer?.types ?? []).includes('Files')
  }

  function onDragEnter(event: DragEvent): void {
    if (!canStage.value || !carriesFiles(event)) return
    dragDepth.value += 1
  }

  function onDragOver(event: DragEvent): void {
    if (!canStage.value || !carriesFiles(event)) return
    // ⛔ **`dragover` is the ground truth that a drag is here — `dragenter` only refines it.**
    //
    // ⚠️ **Measured, live, and it is why this line exists.** `218`'s smoke drove a real file over
    // this composer through Chromium's own drag pipeline and the page received
    // `dragover[text/uri-list|Files]` TWICE with **no `dragenter` at all** — so a target counting
    // only enters stayed dark for a drag that was plainly over it. HTML5 says an enter precedes every
    // over; a pipeline that is going to drive this feature for the rest of its life disagrees, and
    // the measurement wins.
    //
    // ⚑ **Self-healing, which is what makes it safe to mix with the counter.** `dragover` repeats for
    // as long as the drag is held, so a missed enter costs nothing and a stray `dragleave` from a
    // child is undone on the next frame. With ordinary enters this line never fires.
    if (dragDepth.value === 0) dragDepth.value = 1
    // ⛔ **`preventDefault` on dragover is what makes this a drop TARGET.** Without it the `drop`
    // event never fires here at all and the drag falls through to the window.
    // ⚠️ **That fall-through is safe by RULE, not by measurement** (corrected reviewing this diff).
    // `218` §1's probe returned INCONCLUSIVE — a synthesised drop performs no default action, proven
    // with a URL control, so it could not observe what a real one would do. What is decidable is
    // asserted instead, in `window-navigation.test.ts`: a dropped file is not this window's document,
    // so the navigation is refused and no conversation is released; and `externalTarget` is
    // http/https-only, so it is not handed to the browser either. Safe is not the same as useful.
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    event.preventDefault()
  }

  function onDragLeave(): void {
    if (dragDepth.value > 0) dragDepth.value -= 1
  }

  /**
   * ⛔ **The drop** — resolve first, then everything else.
   *
   * ⚠️ **`dataTransfer.files` is read SYNCHRONOUSLY, before any `await`.** The list is only valid
   * while the event is being dispatched; an `await` first and it comes back empty. That is why the
   * paths are all resolved up front and only the classification is asynchronous.
   *
   * ⛔ **A path we cannot get is REFUSED with a reason** (acceptance 5). `getPathForFile` answers `''`
   * for dragged text, a URL, an image from a web page, a file on a remote volume — things that look
   * like files to the browser and are not files on this machine. `106`/`118`: the gesture is not
   * allowed to happen and then quietly do nothing.
   *
   * ⛔ **A dropped FOLDER is one path** (§3). It arrives as one `File` with a path, main classifies it
   * `directory`, and nothing anywhere enumerates it. `webkitGetAsEntry` and `readEntries` — the APIs
   * that would walk it — are on the census's denylist for this file.
   */
  async function onDrop(event: DragEvent): Promise<void> {
    dragDepth.value = 0
    if (!canStage.value) return
    const dropped = Array.from(event.dataTransfer?.files ?? [])
    if (dropped.length === 0) return
    const { paths, pathless } = pathsIn(dropped)
    await acquire(async () => {
      const verdicts = await classify(paths)
      // The generic sentence goes LAST so a real path's specific refusal — which names it — wins the
      // one slot on screen.
      return pathless === 0 ? verdicts : [...verdicts, { refusal: pathlessRefusal(pathless) }]
    })
  }

  /**
   * ⛔ **Which of these `File`s are files on THIS machine — SYNCHRONOUSLY** (254 §2).
   *
   * ⚠️ **Written out twice, this was the same eleven lines in two handlers** — and `216`'s mutation
   * table said so out loud: three rows that had been protecting `onDrop` matched in two places at
   * once the moment the paste was written, which is a duplicate reported by an instrument rather than
   * by a reviewer. ⚑ One copy means one rule: the same `''`-means-no-path discriminator for a drag, a
   * Finder copy, and a screenshot.
   *
   * ⛔ **Split from {@link classify}, and the split is the fix for a real ordering defect** (found by
   * two review angles). Both facts here are readable without an `await`, and the PASTE needs the
   * pathless count BEFORE it asks main to look at the clipboard: with the round trip first, a
   * `handDroppedPaths` that took seconds on a stalled mount left a window in which a clipboard manager
   * — or macOS Universal Clipboard — could put something else on the pasteboard, and main would write
   * and stage THAT. ⚠️ The chip deliberately shows no filename and no preview, so the substitution
   * would have been invisible by design.
   *
   * ⛔ **`pathless` is returned rather than turned into a sentence here**, because the two gestures
   * owe DIFFERENT sentences for it: a drop of dragged text is *"that is not a file on this machine"*,
   * and a paste with no path is the ordinary case of a screenshot, which is the whole feature.
   */
  function pathsIn(files: readonly File[]): { paths: string[]; pathless: number } {
    const paths: string[] = []
    let pathless = 0
    for (const file of files) {
      const path = composer ? composer.pathForDroppedFile(file) : ''
      if (path === '') {
        pathless += 1
        continue
      }
      paths.push(path)
    }
    return { paths, pathless }
  }

  /** ⛔ What main says these paths are — the one door, for every gesture that has one to ask about. */
  async function classify(paths: readonly string[]): Promise<DroppedPathVerdict[]> {
    return !composer || paths.length === 0
      ? []
      : await composer.handDroppedPaths({ paths: [...paths], cwd: cwd() })
  }

  /**
   * # ⛔ Paste it into the composer (254 §2)
   *
   * Clipboard screenshots use {@link stage}, the same path as the picker and drop. `one-way-to-stage.test.ts` checks that all gestures converge there.
   *
   * ## ⛔ Two clipboards, told apart by the ONE question this side is allowed to ask
   *
   * ⚠️ **A file copied in Finder and a screenshot on the clipboard both arrive as `File` objects**,
   * and only one of them is a file on this machine. `pathForDroppedFile` answers `''` for the other —
   * the same discriminator {@link onDrop} already uses for dragged text and web images — so:
   *
   *  - **it has a path** → it is a drop by another gesture, and it goes through `handDroppedPaths`
   *    with no bytes touched anywhere. ⚑ **Better than writing a copy**: the file already exists, and
   *    inventing a second one would hand the agent a path nobody could find again.
   *  - **it has none** → main reads the clipboard itself. ⛔ **The renderer never looks at the bytes**,
   *    and could not: `.arrayBuffer()` and `FileReader` are on `no-byte-authority.test.ts`'s denylist
   *    for this file. Whether that entry is a picture is main's answer, from the clipboard, once.
   *
   * ⛔ **`preventDefault` is deliberately NOT called**, and that is a decision rather than an omission.
   * A textarea takes text and ignores everything else, so an image paste inserts nothing on its own;
   * a clipboard carrying BOTH an image and text (which plenty of apps write) would lose the text if
   * this swallowed the event. ⚑ Staging is additive — the picture becomes a chip, the words land in
   * the box, and neither gesture takes anything from the other.
   */
  async function onPaste(event: ClipboardEvent): Promise<void> {
    // ⛔ **"This surface cannot attach" and "this message has no room" are DIFFERENT facts, and this
    // guard used to answer both with silence** (292 §4, from `288` M3).
    //
    // ⚠️ **It read `canStage`, which folds the ceiling in** — so at ten staged, ⌘V with a screenshot
    // returned here: no file written (right), no chip, no refusal, and — because an image-only paste
    // inserts no text either — **the entire gesture disappeared**. `106` in the shape this whole
    // feature's refusal path exists to avoid, on the one gesture with no control of its own to grey.
    //
    // ⚑ **The ceiling is not re-implemented here; it is let through to the rules that already own
    // it.** `room` below is already `≤ 0` at the ceiling, so main is never asked for the picture and
    // {@link stageVerdicts} answers with the same `noRoomForPastedImage()` the nine-files-plus-paste
    // case produces — one sentence, from one place, for one fact.
    //
    // ⚠️ **The DROP is deliberately still gated on `canStage`, and it is not the same defect**: it
    // has an affordance, and at the ceiling that affordance is withheld — `dropping` is false, so the
    // composer never says *"Drop to attach"* over a drop it would refuse. A paste has nothing to
    // withhold, which is exactly why silence reads as breakage.
    if (!composer || !canAttach() || !canType.value) return
    // ⚠️ **Read SYNCHRONOUSLY, before any `await`** — `clipboardData` is only valid while the event is
    // being dispatched, for the same reason `dataTransfer.files` is in {@link onDrop}.
    const pasted = Array.from(event.clipboardData?.files ?? [])
    // ⛔ **TEXT WINS, and this is a correction from the review.** A pathless `File` was taken as
    // *"a screenshot"*, and it is not: copying a range out of Numbers, a table out of a web page or a
    // block out of Word puts plain text AND a picture of it on the pasteboard, and Chromium hands both
    // over. ⚠️ **Every one of those pastes would have staged a bitmap of the thing the person was
    // pasting as words** — with a chip that says only *"an image you pasted"*, no filename and no
    // preview, so there was nothing on screen that could have told them. ⚑ A textarea takes text, so
    // when the clipboard has text that is what ⌘V meant; the picture is only the payload when it is
    // the ONLY payload.
    // ⚠️ **NON-EMPTY text, not merely the flavour's presence** (review). Clipboard managers, Universal
    // Clipboard and several capture tools re-put an image with an empty `text/plain` beside it — and a
    // discriminator that read only `types` swallowed those pastes in total silence: no chip, no
    // refusal, no IPC, which is the `106` failure the rest of this gesture is built to avoid.
    const carriesText = (event.clipboardData?.getData('text/plain') ?? '').trim() !== ''
    if (pasted.length === 0) return
    const { paths, pathless } = pathsIn(pasted)
    // ⛔ **The ceiling is checked BEFORE main is asked to write anything** (review). `stage()` still
    // owns the ceiling; this is a precondition on the SIDE EFFECT, because a paste refused after the
    // write leaves a PNG on disk that no chip, no draft and no transcript ever referenced.
    // ⚠️ Deliberately conservative — `paths.length` counts entries that may yet be refused — because
    // the safe error is not writing a file we had room for, and the person is told either way.
    const room = MAX_HANDED_PATHS - staged.value.length - paths.length
    // 🔴 **The slot is reserved HERE, before main is asked anything** (262 §1). Everything above this
    // line is synchronous by rule — the clipboard is only readable while the event is dispatching —
    // and everything below it is an await, which is precisely the interval a Send used to cross.
    await acquire(async () => {
      // ⛔ **Main is asked about the CLIPBOARD first, and about the paths second.** It is the same
      // pasteboard a moment later either way, and the ordering keeps the window as small as this side
      // can make it — see {@link pathsIn}.
      const image =
        pathless === 0 || carriesText
          ? []
          : room > 0
            ? [await composer.pasteImage({ cwd: cwd() })]
            : [{ refusal: noRoomForPastedImage() }]
      const verdicts = await classify(paths)
      // ⛔ **One picture, because `clipboard.readImage()` is one answer** — and the rest are SAID
      // rather than dropped in silence (`106`, and `232` §3's own correction to the drop's ceiling).
      const extra =
        pathless > 1 && !carriesText ? [{ refusal: onlyOnePastedImage(pathless - 1) }] : []
      return [...verdicts, ...image, ...extra]
    })
  }

  function pathlessRefusal(count: number): string {
    return count === 1 ? 'Not a file. Drop files or folders.' : 'Drop files or folders.'
  }

  /** ⛔ §2's undo: remove one before send, by the path it names. */
  function detach(path: string): void {
    attachRefusal.value = null
    // ⚠️ From {@link staged}, so a detach pressed while a drop is still resolving removes from the
    // list that drop is about to add to — rather than from a list one tick out of date, which would
    // put the detached file back (236 §4, and 292 §2 made "one tick out of date" unrepresentable).
    handing().stage(staged.value.filter((each) => each.path !== path))
  }

  return {
    attachRefusal,
    canStage,
    attach,
    dropping,
    onDragEnter,
    onDragOver,
    onDragLeave,
    onDrop,
    onPaste,
    detach,
  }
}
