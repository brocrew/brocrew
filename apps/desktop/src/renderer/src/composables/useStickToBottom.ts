import { nextTick, onBeforeUnmount, onMounted, readonly, ref, watch } from 'vue'

/**
 * Keep a scrolling panel pinned to its newest line while the reader is at its end.
 * The mount pins too, through the same stuck flag, so a reopened history starts at its newest line.
 * `restsAt` says where the box is kept when its end is not what the reader needs to see.
 */
export function useStickToBottom(
  signal: () => unknown,
  thresholdPx = 40,
  restsAt = (node: HTMLElement): number => node.scrollHeight - node.clientHeight,
) {
  const el = ref<HTMLElement | null>(null)
  let stuck = true

  /**
   * Whether the end is on screen, unlike stuck, which release() clears with no scroll.
   * Measured on scroll and after toNewest, since content growing below fires no scroll.
   */
  const endInView = ref(true)

  /**
   * After a gesture released the follow, or the end came into the view of a reader who had left it
   * without their scroll, as when the window grows: whether the end has left the view since, or
   * `null` when neither happened. While the end has not left, no scroll re-arms the follow: a jump's
   * first frames still sit near the end, a scroll event the follow's own pin queued can arrive after
   * the release, and the browser can move the box along with the text. Once it has left, arriving at
   * the end again re-arms it, wherever the end now is.
   */
  let leftTheEnd: boolean | null = null

  /**
   * The box's size when the follow last looked at it. A scroll event seen at another size comes from
   * the resize, not from the reader: the text has wrapped again and the end has moved, and the
   * ResizeObserver is about to bring the box back to it.
   */
  let lookedAt = ''
  /** Where the last scroll event found the box. */
  let was = 0
  /** Where the follow last put the box, and whether its reader has left it there since. */
  let put = 0
  let leftThere = true
  const sizeOf = (node: HTMLElement): string => `${node.clientWidth}x${node.clientHeight}`
  const resizing = (node: HTMLElement): boolean => stuck && sizeOf(node) !== lookedAt

  function measure(node: HTMLElement): boolean {
    endInView.value = restsAt(node) - node.scrollTop <= thresholdPx
    if (!endInView.value && leftTheEnd === false) leftTheEnd = true
    return endInView.value
  }

  function onScroll(): void {
    const node = el.value
    if (!node) return
    const down = node.scrollTop > was
    was = node.scrollTop
    // A new size can only move the box up, so further down it was the reader.
    if (node.scrollTop - put >= 1) leftThere = false
    if (resizing(node)) return
    leftThere = Math.abs(node.scrollTop - put) < 1
    const atEnd = measure(node)
    // A font on its way can have moved the end before it says so. While the box is no further up than
    // the follow put it, that is what this scroll is about, and `onFont` goes after the end.
    if (stuck && !atEnd && put - node.scrollTop < 1 && document.fonts.status === 'loading') return
    // A reader arrives at the end on the way down. A box that grew, or whose text got shorter, is
    // moved up by the browser until its end is in view.
    if (atEnd && !stuck && !down) leftTheEnd = false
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
   * The follow's one write of scrollTop and one read of stuck, so a release before the write wins.
   */
  function toNewest(): void {
    const node = el.value
    if (!node) return
    // No write when already at the end: a same-value write cancels a smooth scroll in flight.
    if (stuck && restsAt(node) - node.scrollTop >= 1) node.scrollTop = restsAt(node)
    if (stuck && Math.abs(restsAt(node) - node.scrollTop) < 1) {
      put = node.scrollTop
      leftThere = true
    }
    lookedAt = sizeOf(node)
    const away = !endInView.value
    // A box further down than its last scroll event said has a move down still to be told, so that
    // event decides whether the reader arrived.
    if (measure(node) && away && !stuck && node.scrollTop <= was) leftTheEnd = false
  }

  /** Goes to where the box rests, up as well as down; the follow by itself only goes down. */
  function resume(): void {
    stuck = true
    leftTheEnd = null
    const node = el.value
    if (node && node.scrollTop - restsAt(node) >= 1) node.scrollTop = restsAt(node)
    toNewest()
  }

  watch(signal, async () => {
    await nextTick() // after the new content is in the DOM
    toNewest()
  })

  // Pin on mount for content already there (in setup the template ref is still null).
  onMounted(toNewest)

  /**
   * A taller box may rest higher up than it stands, as when a phone's keyboard closes over a waiting
   * question. A reader who has scrolled on from there stays.
   */
  function onResize(): void {
    if (stuck && leftThere) resume()
    else toNewest()
  }

  // Pin again whenever the box changes size: a window made narrower, or a panel mounted hidden,
  // which has no height at first.
  const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize)
  onBeforeUnmount(() => resized?.disconnect())

  // The app's font can arrive after the text is drawn, as on a phone with a slow connection. The
  // text then wraps again and its end moves, though neither the box nor its items changed. A box
  // further up than the follow put it was moved by a reader whose scroll event is still to come.
  function onFont(): void {
    if (stuck && el.value && put - el.value.scrollTop >= 1) return
    toNewest()
  }
  onMounted(() => document.fonts.addEventListener('loadingdone', onFont))
  onBeforeUnmount(() => document.fonts.removeEventListener('loadingdone', onFont))

  // A box drawn again, such as a folded card opened, has not been left yet: it starts at its end.
  // The first box is anchored by the mount and the signal, so only a later one is.
  let drawn = false
  watch(
    el,
    (box) => {
      resized?.disconnect()
      if (!box) return
      resized?.observe(box)
      if (drawn) resume()
      drawn = true
    },
    { flush: 'post' },
  )

  // A picture's height is known only once its file has loaded, and nothing else says it grew.
  return {
    el,
    onScroll,
    release,
    resume,
    /** For a reader who follows, when the place the box rests at is another one now. */
    restElsewhere: () => {
      if (stuck) resume()
    },
    /** What stands in the box has fitted itself to its size: as for the size itself. */
    fitted: onResize,
    /** Whether a scroll seen now comes from the box's new size, not from the reader. */
    movedByItsSize: () => el.value !== null && resizing(el.value),
    grew: toNewest,
    endInView: readonly(endInView),
  }
}
