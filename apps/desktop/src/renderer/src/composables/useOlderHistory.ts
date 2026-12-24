import { nextTick, ref, type Ref } from 'vue'
import { readableError } from '../lib/session-record'
import { anchorAfterPrepend, anchorAfterShift, shouldLoadOlder } from '../lib/transcript-window'

/**
 * Prepends the page before the one on screen and keeps the reader on the same row. The scroll is
 * restored by how far the first row they see moved, not by the height difference: a page added at one
 * end can release rows at the other in the same patch, and the two can cancel. The row is found by its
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
    const top = node.getBoundingClientRect().top
    for (const row of node.querySelectorAll<HTMLElement>('.entry[data-ordinal]')) {
      const ordinal = row.dataset['ordinal']
      if (ordinal && row.getBoundingClientRect().bottom > top)
        return { ordinal, top: contentTop(node, row) }
    }
    return null
  }

  /** Lets `change` add and release rows with the reader's own row left where it is. */
  async function keepPlace(change: () => Promise<void> | void): Promise<void> {
    const node = options.el.value
    if (!node) return
    // First: the follow also writes scrollTop, and nothing else orders the two.
    options.releaseFollow?.()
    // Measured before the load, so both numbers describe the same layout.
    const before = { scrollTop: node.scrollTop, scrollHeight: node.scrollHeight }
    const anchor = anchorRow(node)
    const revision = anchorRevision
    await change()
    await nextTick() // after the rows are in the DOM
    const after = options.el.value
    if (!after || revision !== anchorRevision) return
    const moved =
      anchor === null
        ? null
        : after.querySelector<HTMLElement>(`.entry[data-ordinal="${CSS.escape(anchor.ordinal)}"]`)
    // Falls back to the height difference when no row had an ordinal or the anchor was released.
    const top =
      anchor !== null && moved !== null
        ? anchorAfterShift(before.scrollTop, contentTop(after, moved) - anchor.top)
        : anchorAfterPrepend(before, after.scrollHeight)
    // No write where nothing moved: it would stop a scroll that is still running.
    if (Math.abs(after.scrollTop - top) >= 1) after.scrollTop = top
  }

  async function loadOlder(): Promise<void> {
    if (loading.value || !options.hasOlder() || !options.el.value) return
    loading.value = true
    error.value = null
    const revision = anchorRevision
    try {
      await keepPlace(options.load)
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
    keepPlace,
    onScroll,
    abandonAnchor: () => {
      anchorRevision++
    },
  }
}
