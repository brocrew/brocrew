import { computed, onBeforeUnmount, shallowReactive, shallowRef, type Ref } from 'vue'

/** Up to this many items are all drawn, as before: redrawing 60 Started here cards costs about 18 ms. */
const DRAW_ALL_UP_TO = 60
/** Drawn before the observer's first report, so an opened list is never blank. */
const DRAWN_FIRST = 12

/**
 * Card 610 · a long list draws only the items near the visible part of its scroller. Every item
 * keeps its cell; one far from view keeps its last drawn height, holds nothing and is hidden from
 * assistive technology, so opening the list and each re-read redraw a few items rather than all of
 * them (482 Started here cards cost 140–320 ms a re-read). A list of 60 or fewer draws everything.
 *
 * The first and last items stay drawn, and so does any item while it or a neighbour holds focus, so
 * Tab and Shift+Tab walk every item in order. `held(id)` keeps an item drawn for its caller's own
 * reason (an open model picker, which needs its anchor), and `hold(id, open)` while something it
 * opened inside itself is open (a Compact now question, whose state lives in the item). Items are named by their `conversation`.
 */
export function useDrawnNearView(
  items: Ref<readonly { readonly conversation: string }[]>,
  held: (id: string) => boolean,
) {
  const ids = computed(() => items.value.map((item) => item.conversation))
  const near = shallowReactive(new Set<string>())
  const reported = shallowReactive(new Set<string>())
  const focused = shallowReactive({ id: null as string | null })
  const holding = shallowReactive(new Set<string>())
  const heights = new Map<string, number>()
  // A cell never drawn is held at the first drawn card's height, taken once: a guess that changed
  // with every card would resize every held cell and move the list under a scroll.
  const typicalHeight = shallowRef<number | null>(null)
  const cells = new Map<string, Element>()
  const owners = new Map<Element, string>()
  const canObserve = typeof IntersectionObserver !== 'undefined'
  let watcher: IntersectionObserver | null = null
  let watcherRoot: Element | null = null

  /**
   * The box the list actually scrolls in (the panel's), so the look-ahead margin applies to it: the
   * nearest ancestor that scrolls and holds more than it shows. It can change after the list is
   * first drawn (a short list leaves the panel unscrolled), so every report checks it again.
   */
  function scroller(cell: Element): Element | null {
    for (let at = cell.parentElement; at; at = at.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight)
        return at
    }
    return null
  }
  function observeWithin(root: Element | null): IntersectionObserver {
    if (watcher !== null && watcherRoot === root) return watcher
    watcher?.disconnect()
    watcherRoot = root
    watcher = new IntersectionObserver(reports, { root, rootMargin: '800px 0px' })
    for (const cell of cells.values()) watcher.observe(cell)
    return watcher
  }
  function reports(entries: IntersectionObserverEntry[]): void {
    const first = entries[0]?.target
    // A new scroller: watch from it instead; its first reports replace these.
    if (first !== undefined && scroller(first) !== watcherRoot) {
      observeWithin(scroller(first))
      return
    }
    for (const entry of entries) {
      const id = owners.get(entry.target)
      if (id === undefined) continue
      const height = entry.boundingClientRect.height
      if (entry.target.getAttribute('data-drawn') !== 'false' && height > 0) {
        heights.set(id, height)
        typicalHeight.value ??= height
      }
      reported.add(id)
      if (entry.isIntersecting) near.add(id)
      else near.delete(id)
    }
  }
  onBeforeUnmount(() => watcher?.disconnect())

  const focusedIndex = computed(() => (focused.id === null ? -1 : ids.value.indexOf(focused.id)))
  function drawn(id: string, index: number): boolean {
    const count = ids.value.length
    return (
      !canObserve ||
      count <= DRAW_ALL_UP_TO ||
      index === 0 ||
      index === count - 1 ||
      near.has(id) ||
      (index < DRAWN_FIRST && !reported.has(id)) ||
      (focusedIndex.value >= 0 && Math.abs(index - focusedIndex.value) <= 1) ||
      held(id) ||
      holding.has(id)
    )
  }
  function watchCell(cell: unknown, id: string): void {
    if (!canObserve) return
    const before = cells.get(id)
    if (before === cell) return
    if (before !== undefined) {
      watcher?.unobserve(before)
      owners.delete(before)
    }
    if (cell instanceof Element) {
      cells.set(id, cell)
      owners.set(cell, id)
      ;(watcher ?? observeWithin(scroller(cell))).observe(cell)
    } else {
      // Gone from the list: an item shown again later starts from its first report.
      cells.delete(id)
      near.delete(id)
      reported.delete(id)
      heights.delete(id)
      holding.delete(id)
    }
  }
  function focusMoved(event: FocusEvent): void {
    // Focus leaving the window (no next element) keeps the focused item: it is still the one
    // focused when the window comes back, and its neighbours stay drawn for the next Tab.
    if (event.type === 'focusout' && event.relatedTarget === null) return
    const at = event.type === 'focusin' ? event.target : event.relatedTarget
    const cell = at instanceof Element ? at.closest<HTMLElement>('[data-near-view]') : null
    focused.id = cell?.dataset.nearView ?? null
  }
  /** What a cell carries: its id, its held height and its hiding when not drawn, and focus tracking. */
  function cellProps(id: string, index: number) {
    const isDrawn = drawn(id, index)
    return {
      'data-near-view': id,
      ...(isDrawn
        ? {}
        : {
            'data-drawn': 'false',
            'aria-hidden': true,
            style: { minHeight: `${String(heights.get(id) ?? typicalHeight.value ?? 300)}px` },
          }),
      onFocusin: focusMoved,
      onFocusout: focusMoved,
    }
  }
  /** Keep an item drawn while something it opened is open (a Compact now question). */
  function hold(id: string, open: boolean): void {
    if (open) holding.add(id)
    else holding.delete(id)
  }
  return { drawn, watchCell, cellProps, hold }
}
