import { nextTick, ref, type Ref } from 'vue'
import { readableError } from '../lib/session-record'
import {
  anchorAfterPrepend,
  anchorAfterShift,
  shouldLoadNewer,
  shouldLoadOlder,
} from '../lib/transcript-window'

interface Place {
  scrollTop: number
  scrollHeight: number
  /** The first row the reader sees, by its ordinal, and where it sits in the scroll content. */
  anchor: { ordinal: string; top: number } | null
}

/**
 * Adds a page before the rows on screen, or after them, and keeps the reader on the same row. The
 * scroll is restored by how far a row they see moved, not by the height difference: one page in can
 * let go of rows at the other end in the same patch, and the two can cancel. The row is found by its
 * ledger ordinal, which survives a re-fold. One page at a time, so a flick to an end launches no
 * overlapping fetches.
 */
export function useOlderHistory(options: {
  el: Ref<HTMLElement | null>
  hasOlder: () => boolean
  /** Fetch and prepend one page. Resolves when the store has been updated. */
  load: () => Promise<void>
  /** Whether rows follow the last one that this window does not hold. */
  hasNewer?: () => boolean
  /** Fetch and append one page. */
  loadNewer?: () => Promise<void>
  /** Optional: a caller with no live tail has no follow to release. */
  releaseFollow?: () => void
}) {
  const loading = ref(false)
  const error = ref<string | null>(null)
  /** Where the reader is while a page is on its way: noted again as they scroll. */
  let reading: Place | null = null
  let anchorRevision = 0

  /**
   * Where a row sits inside the scroll CONTENT — not `offsetTop`, which is measured from whichever
   * ancestor happens to be positioned and would silently change meaning if the layout around this
   * container did.
   */
  function contentTop(node: HTMLElement, row: HTMLElement): number {
    return row.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop
  }

  /** The first row the reader sees: a row at either end can be the one that goes. */
  function anchorRow(node: HTMLElement): Place['anchor'] {
    const top = node.getBoundingClientRect().top
    for (const row of node.querySelectorAll<HTMLElement>('.entry[data-ordinal]')) {
      const ordinal = row.dataset['ordinal']
      if (ordinal && row.getBoundingClientRect().bottom > top)
        return { ordinal, top: contentTop(node, row) }
    }
    return null
  }

  /** Measured together, so the numbers describe one layout. */
  const placeIn = (node: HTMLElement): Place => ({
    scrollTop: node.scrollTop,
    scrollHeight: node.scrollHeight,
    anchor: anchorRow(node),
  })

  async function turnPage(load: () => Promise<void>): Promise<void> {
    const node = options.el.value
    if (reading || !node) return
    error.value = null
    // First: the follow also writes scrollTop, and nothing else orders the two.
    options.releaseFollow?.()
    reading = placeIn(node)
    const revision = anchorRevision
    try {
      await load()
      await nextTick() // after the page is in the DOM
      const after = options.el.value
      if (!after || revision !== anchorRevision) return
      const { anchor, ...before } = reading
      const moved =
        anchor === null
          ? null
          : after.querySelector<HTMLElement>(`.entry[data-ordinal="${CSS.escape(anchor.ordinal)}"]`)
      // Falls back to the height difference when no row had an ordinal or the anchor was released.
      after.scrollTop =
        anchor !== null && moved !== null
          ? anchorAfterShift(before.scrollTop, contentTop(after, moved) - anchor.top)
          : anchorAfterPrepend(before, after.scrollHeight)
    } catch (cause) {
      if (revision === anchorRevision) error.value = readableError(cause)
    } finally {
      reading = null
    }
  }

  async function loadOlder(): Promise<void> {
    if (reading || !options.hasOlder()) return
    loading.value = true
    try {
      await turnPage(options.load)
    } finally {
      loading.value = false
    }
  }

  /** Bind alongside the panel's own `scroll` handler. */
  function onScroll(): void {
    const node = options.el.value
    if (!node || !shouldLoadOlder(node)) return
    void loadOlder()
  }

  /** The same for the last row. Whether a page was added below. */
  async function onScrollDown(): Promise<boolean> {
    const node = options.el.value
    if (!node) return false
    if (reading) reading = placeIn(node)
    if (reading || !options.loadNewer || !options.hasNewer?.()) return false
    if (!shouldLoadNewer(node)) return false
    await turnPage(options.loadNewer)
    return true
  }

  return {
    loading,
    error,
    loadOlder,
    onScroll,
    onScrollDown,
    abandonAnchor: () => {
      anchorRevision++
    },
  }
}
