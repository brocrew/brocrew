import { nextTick, watch, type Ref } from 'vue'

/** The rows a document is read by. */
const ROWS = '.md-doc :is(h1, h2, h3, h4, h5, h6, p, li, tr, pre)'

/**
 * Keeps the row somebody reads where it is while the document around it is renewed: found again by
 * its words, or by its place where the words are what changed.
 */
export function useReadingPlace(
  text: () => string | null,
  scroller: Ref<HTMLElement | null>,
): void {
  watch(
    text,
    () => {
      const box = scroller.value
      if (box === null || box.scrollTop === 0) return
      const top = box.getBoundingClientRect().top
      const rows = [...box.querySelectorAll(ROWS)]
      const at = rows.findIndex((row) => row.getBoundingClientRect().bottom > top)
      if (at === -1) return
      const words = rows[at]!.textContent
      const from = rows[at]!.getBoundingClientRect().top
      void nextTick(() => {
        const next = [...box.querySelectorAll(ROWS)]
        const [same] = next
          .map((row, index) => ({ row, off: Math.abs(index - at) }))
          .filter(({ row }) => row.textContent === words)
          .sort((one, other) => one.off - other.off)
        const row = same?.row ?? next[Math.min(at, next.length - 1)]
        if (row) box.scrollTop += row.getBoundingClientRect().top - from
      })
    },
    { flush: 'pre' },
  )
}
