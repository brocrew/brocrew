import { nextTick, ref, type Ref } from 'vue'
import { readableError } from '../lib/session-record'
import { anchorAfterPrepend, anchorAfterShift, shouldLoadOlder } from '../lib/transcript-window'

/**
 * Prepends the page before the one on screen and keeps the reader on the same row. The scroll is
 * restored by how far the topmost rendered row moved, not by the height difference: prependPage can
 * release rows at the bottom in the same patch, and the two can cancel. The row is found by its
 * ledger ordinal, which survives a re-fold. `loading` stops a flick to the top launching
 * overlapping fetches.
 */
export function useOlderHistory(options: {
  el: Ref<HTMLElement | null>
  hasOlder: () => boolean
  /** Fetch and prepend one page. Resolves when the store has been updated. */
  load: () => Promise<void>
  /** Optional: a caller with no live tail has no follow to release. */
  releaseFollow?: () => void
}) {
  const loading = ref(false)
  const error = ref<string | null>(null)
  let anchorRevision = 0

  /**
   * Where a row sits inside the scroll CONTENT — not `offsetTop`, which is measured from whichever
   * ancestor happens to be positioned and would silently change meaning if the layout around this
   * container did.
   */
  function contentTop(node: HTMLElement, row: HTMLElement): number {
    return row.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop
  }

  function anchorRow(node: HTMLElement): { ordinal: string; top: number } | null {
    const row = node.querySelector<HTMLElement>('.entry[data-ordinal]')
    const ordinal = row?.dataset['ordinal']
    return row && ordinal ? { ordinal, top: contentTop(node, row) } : null
  }

  async function loadOlder(): Promise<void> {
    const node = options.el.value
    if (loading.value || !options.hasOlder() || !node) return
    loading.value = true
    error.value = null
    // First: the follow also writes scrollTop, and nothing else orders the two.
    options.releaseFollow?.()
    // Measured before the load, so both numbers describe the same layout.
    const before = { scrollTop: node.scrollTop, scrollHeight: node.scrollHeight }
    const anchor = anchorRow(node)
    const revision = anchorRevision
    try {
      await options.load()
      await nextTick() // after the older page is in the DOM
      const after = options.el.value
      if (!after || revision !== anchorRevision) return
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
      loading.value = false
    }
  }

  /** Bind alongside the panel's own `scroll` handler. */
  function onScroll(): void {
    const node = options.el.value
    if (!node || !shouldLoadOlder(node)) return
    void loadOlder()
  }

  return {
    loading,
    error,
    loadOlder,
    onScroll,
    abandonAnchor: () => {
      anchorRevision++
    },
  }
}
