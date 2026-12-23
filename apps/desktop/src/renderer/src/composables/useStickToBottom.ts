import { nextTick, onBeforeUnmount, onMounted, readonly, ref, watch } from 'vue'

/**
 * Keep a scrolling panel pinned to its newest line while the reader is at its end.
 * The mount pins too, through the same stuck flag, so a reopened history starts at its newest line.
 */
export function useStickToBottom(signal: () => unknown, thresholdPx = 40) {
  const el = ref<HTMLElement | null>(null)
  let stuck = true

  /**
   * Whether the end is on screen, unlike stuck, which release() clears with no scroll.
   * Measured on scroll and after toNewest, since content growing below fires no scroll.
   */
  const endInView = ref(true)

  /**
   * After a gesture released the follow: whether the end has left the view since, or `null` when
   * nothing released it. While the end has not left, no scroll re-arms the follow: a jump's first
   * frames still sit near the end, and a scroll event the follow's own pin queued can arrive after
   * the release. Once it has left, arriving at the end again re-arms it, wherever the end now is.
   */
  let leftTheEnd: boolean | null = null

  function measure(node: HTMLElement): boolean {
    // Behind another tab the box has no height, which says nothing of where the reader is.
    if (node.clientHeight === 0) return endInView.value
    endInView.value = node.scrollHeight - node.scrollTop - node.clientHeight <= thresholdPx
    if (!endInView.value && leftTheEnd === false) leftTheEnd = true
    return endInView.value
  }

  function onScroll(): void {
    const node = el.value
    if (!node) return
    const atEnd = measure(node)
    if (leftTheEnd === false) return
    if (atEnd) leftTheEnd = null
    stuck = atEnd
  }

  /**
   * Stops following on a gesture with no scroll, such as Load earlier messages.
   * useOlderHistory calls it first so only its anchor writes scrollTop.
   */
  function release(): void {
    stuck = false
    leftTheEnd = false
    if (el.value) measure(el.value)
  }

  /**
   * This file's one write of scrollTop and one read of stuck, so a release before the write wins.
   */
  function toNewest(): void {
    const node = el.value
    if (!node) return
    // No write when already at the end: a same-value write cancels a smooth scroll in flight.
    if (stuck && node.scrollHeight - node.clientHeight - node.scrollTop >= 1)
      node.scrollTop = node.scrollHeight
    measure(node)
  }

  function resume(): void {
    stuck = true
    leftTheEnd = null
    toNewest()
  }

  watch(signal, async () => {
    await nextTick() // after the new content is in the DOM
    toNewest()
  })

  // Pin on mount for content already there (in setup the template ref is still null).
  // A panel mounted hidden has no height, so a ResizeObserver pins again when its box resizes.
  let resized: ResizeObserver | null = null
  onMounted(() => {
    toNewest()
    if (el.value && typeof ResizeObserver !== 'undefined') {
      resized = new ResizeObserver(toNewest)
      resized.observe(el.value)
    }
  })
  onBeforeUnmount(() => resized?.disconnect())

  // A box drawn again, such as a folded card opened, has not been left yet: it starts at its end.
  // The first box is anchored by the mount and the signal, so only a later one is.
  let drawn = false
  watch(
    el,
    (box) => {
      if (!box) return
      if (drawn) resume()
      drawn = true
    },
    { flush: 'post' },
  )

  // A picture's height is known only once its file has loaded, and nothing else says it grew.
  return { el, onScroll, release, resume, grew: toNewest, endInView: readonly(endInView) }
}
