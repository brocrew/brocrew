import { onBeforeUnmount, ref, watch } from 'vue'

/**
 * Words a style cuts after a few lines. `cut` says that some are missing, so "Show more" stands only
 * where it shows more; it stays while they are open, as "Show less".
 */
export function useCutWords() {
  const open = ref(false)
  const cut = ref(false)
  let watching: ResizeObserver | undefined
  let watched: unknown

  function measure(): void {
    if (watched instanceof HTMLElement && !open.value)
      cut.value = watched.scrollHeight > watched.clientHeight + 1
  }

  /**
   * The words' `ref`, asked at every drawing. Watching the same words anew while they are measured
   * is told a frame late. New words need a new element (a `key`), so they are measured even where
   * the box stays as high.
   */
  function words(el: unknown): void {
    if (el === watched) return
    watched = el
    watching?.disconnect()
    watching = undefined
    if (!(el instanceof HTMLElement) || typeof ResizeObserver === 'undefined') return
    watching = new ResizeObserver(measure)
    watching.observe(el)
  }

  watch(open, measure, { flush: 'post' })
  onBeforeUnmount(() => watching?.disconnect())
  return { open, cut, words }
}
