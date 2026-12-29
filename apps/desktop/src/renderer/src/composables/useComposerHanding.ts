import { computed, ref, type ComputedRef } from 'vue'
import type { HandedPath } from '../../../shared/attachment-contracts'
import { type DroppedPathVerdict } from '../../../shared/runtime-ipc'
import { NO_ROOM_FOR_PASTED_IMAGE, onlyOnePastedImage } from '../../../shared/pasted-images'
import { MAX_HANDED_PATHS } from '../../../shared/text-budgets'
import type { useClientApi } from '../client-provider/injection'
import type { DraftAttachmentVerdict, DraftHanding } from '../lib/drafts'

/** What the drop look says; the box and the whole conversation show the same words. */
export const DROP_TO_ATTACH = 'Drop to attach — the agent reads it, BroCrew does not'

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
  acquire: (work: () => Promise<readonly DraftAttachmentVerdict[] | null>) => Promise<void>
}) {
  const { composer, handing, canAttach, canType, cwd, staged, acquire } = input

  /**
   * Why the last gesture was refused. It lives in the draft, so an answer that arrives after the
   * person switched conversations waits there with its chips.
   */
  const attachRefusal = computed<string | null>({
    get: () => handing().refusal,
    set: (why) => handing().refuse(why),
  })

  /** Whether this composer takes files at all. A full one still takes the gesture, to say why not. */
  const canTake = computed(() => canAttach() && canType.value)
  /** Whether anything can be staged here: the paperclip and the drop's invitation ask this. */
  const canStage = computed(() => canTake.value && staged.value.length < MAX_HANDED_PATHS)

  async function attach(): Promise<void> {
    if (!canStage.value) return
    await acquire(async () => {
      const chosen = await composer.chooseAttachment({ cwd: cwd() })
      // A cancelled picker changes nothing, not even a refusal already on screen.
      return chosen === null ? null : [chosen]
    })
  }

  /**
   * Drag-enters still outstanding. A counter, because crossing the composer's own children fires
   * enter and leave in pairs, and a flag would flicker off over the field.
   */
  const dragDepth = ref(0)
  /** A conversation can be opened again mid-drag; then the composer stops offering the drop. */
  const dropping = computed(() => canStage.value && dragDepth.value > 0)

  /** Only the types are readable during a drag; the files themselves arrive with the drop. */
  function carriesFiles(event: DragEvent): boolean {
    return Array.from(event.dataTransfer?.types ?? []).includes('Files')
  }

  function onDragEnter(event: DragEvent): void {
    if (!canStage.value || !carriesFiles(event)) return
    dragDepth.value += 1
  }

  function onDragOver(event: DragEvent): void {
    if (!canTake.value || !carriesFiles(event)) return
    // Chromium can send dragover with no dragenter first, so a dragover also raises the target.
    if (canStage.value && dragDepth.value === 0) dragDepth.value = 1
    // Cancelling dragover is what makes the composer a drop target.
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    event.preventDefault()
  }

  function onDragLeave(): void {
    if (dragDepth.value > 0) dragDepth.value -= 1
  }

  /**
   * The drop. The files are read before any await, while the event is still dispatching. A file
   * with no path on this machine is refused with a reason, and a folder is one path. On a full
   * composer the staging says the ceiling's own sentence.
   */
  async function onDrop(event: DragEvent): Promise<void> {
    dragDepth.value = 0
    if (!canTake.value) return
    const dropped = Array.from(event.dataTransfer?.files ?? [])
    if (dropped.length === 0) return
    const { paths, pathless } = pathsIn(dropped)
    await acquire(async () => {
      const verdicts = await classify(paths)
      // The general sentence goes last, so a refusal that names a path is the one shown.
      return pathless.length === 0
        ? verdicts
        : [...verdicts, { refusal: pathlessRefusal(), summary: pathlessRefusal() }]
    })
  }

  /**
   * Which of these files have a path on this machine, without an await. A paste needs the pathless
   * ones before it asks main to read the clipboard, so nothing else can reach the clipboard first.
   */
  function pathsIn(files: readonly File[]): { paths: string[]; pathless: File[] } {
    const paths: string[] = []
    const pathless: File[] = []
    for (const file of files) {
      const path = composer.pathForDroppedFile(file)
      if (path === '') {
        pathless.push(file)
        continue
      }
      paths.push(path)
    }
    return { paths, pathless }
  }

  /** What main says these paths are. */
  async function classify(paths: readonly string[]): Promise<DroppedPathVerdict[]> {
    return paths.length === 0
      ? []
      : await composer.handDroppedPaths({ paths: [...paths], cwd: cwd() })
  }

  /**
   * A paste. A copied file has a path and is staged like a drop. A screenshot has none: main
   * reads it from the clipboard, or the phone sends the one the paste carries. The paste is not
   * cancelled, so any text still lands in the box.
   */
  async function onPaste(event: ClipboardEvent): Promise<void> {
    // Not canStage: at the limit a pasted picture still gets its "no room" sentence below.
    if (!canTake.value) return
    const pasted = Array.from(event.clipboardData?.files ?? [])
    // Text wins: a copied table carries a picture of itself too, and the person meant words.
    const carriesText = (event.clipboardData?.getData('text/plain') ?? '').trim() !== ''
    if (pasted.length === 0) return
    const { paths, pathless } = pathsIn(pasted)
    // Checked before main writes the picture, so a refused paste leaves no file behind.
    const room = MAX_HANDED_PATHS - staged.value.length - paths.length
    await acquire(async () => {
      const image =
        pathless.length === 0 || carriesText
          ? []
          : room > 0
            ? [await composer.pasteImage({ cwd: cwd() }, pathless[0])]
            : [{ refusal: NO_ROOM_FOR_PASTED_IMAGE, summary: NO_ROOM_FOR_PASTED_IMAGE }]
      const verdicts = await classify(paths)
      // The clipboard holds one picture; any others are refused out loud.
      const extra =
        pathless.length > 1 && !carriesText
          ? [
              {
                refusal: onlyOnePastedImage(pathless.length - 1),
                summary: onlyOnePastedImage(pathless.length - 1),
              },
            ]
          : []
      return [...verdicts, ...image, ...extra]
    })
  }

  function pathlessRefusal(): string {
    return 'Not a file. Drop files or folders.'
  }

  /** Takes one file back, from the live list, so a drop still resolving cannot put it back. */
  function detach(path: string): void {
    attachRefusal.value = null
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
