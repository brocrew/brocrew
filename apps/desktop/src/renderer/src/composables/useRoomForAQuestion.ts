import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'

/** Space kept free above and below the question. */
const AROUND = 48
/** The line that says how much of the text is missing. */
const SHOW_MORE = 24
/** The fewest lines of a text worth showing. */
const FEWEST = 2
/** How much of the window's height one question of a list may take. */
const A_LISTS_SHARE = 0.6

/**
 * Fits a waiting question into the conversation's page. Where the whole doesn't fit, `short` lets
 * the wider answers wait behind one press; where even that is too much, `room` limits the text to
 * the lines there is place for. `fitted` hears each time it is done. In a list, where questions
 * stand below each other, it starts short.
 */
export function useRoomForAQuestion(
  card: Readonly<Ref<HTMLElement | null>>,
  text: () => HTMLElement | null | undefined,
  inAList: () => boolean,
  fitted: () => void,
): { short: Ref<boolean>; room: Ref<string | undefined> } {
  const short = ref(inAList())
  const room = ref<string>()
  let stop = (): void => {}

  /** The height that holds as many whole lines of the text as `px` has place for. */
  function wholeLines(box: HTMLElement, px: number): string {
    const line = parseFloat(getComputedStyle(box).lineHeight)
    return `${String(Math.max(FEWEST, Math.floor(px / line)) * line)}px`
  }

  async function fit(el: HTMLElement, page: HTMLElement | null): Promise<void> {
    const over = () =>
      el.offsetHeight + AROUND - (page?.clientHeight ?? window.innerHeight * A_LISTS_SHARE)
    const reads = page?.scrollTop
    short.value = page === null
    room.value = undefined
    await nextTick()
    if (over() > 0) {
      short.value = true
      await nextTick()
      const box = text()
      if (over() > 0 && box) room.value = wholeLines(box, box.offsetHeight - over() - SHOW_MORE)
      await nextTick()
    }
    // Measured whole, the question can be shorter for a moment, which moves a reader below it up.
    if (page && reads !== undefined && page.scrollTop < reads) page.scrollTop = reads
    fitted()
  }

  watch(
    card,
    (el) => {
      stop()
      if (el === null || typeof ResizeObserver === 'undefined') return
      const page = inAList() ? null : el.closest<HTMLElement>('[data-cy="transcript"]')
      if (page === null && !inAList()) return
      const refit = (): void => void fit(el, page)
      const sized = new ResizeObserver(refit)
      sized.observe(page ?? document.documentElement)
      // More words or larger letters need the room measured anew, in a frame of its own: here the
      // browser is still measuring. The first call only says how large the text is to begin with.
      let height: number | undefined
      const grown = new ResizeObserver(([words]) => {
        const now = words!.contentRect.height
        if (height !== undefined && height !== now) requestAnimationFrame(refit)
        height = now
      })
      const words = text()?.firstElementChild
      if (words) grown.observe(words)
      if (page === null) window.addEventListener('resize', refit)
      stop = () => {
        sized.disconnect()
        grown.disconnect()
        window.removeEventListener('resize', refit)
      }
    },
    { immediate: true, flush: 'post' },
  )
  onBeforeUnmount(() => stop())
  return { short, room }
}
