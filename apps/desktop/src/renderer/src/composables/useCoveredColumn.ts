import { watchPostEffect } from 'vue'

/**
 * A column the floating panel covers takes no Tab, as it takes no press. The caret stays in it
 * where it already is, and the app can still put it there.
 */
export function useCoveredColumn(column: () => HTMLElement | undefined, covered: () => boolean) {
  /**
   * Called with a `focusout`, it looks at where the focus is going. One with no target can be the
   * whole window losing the focus, and then the page's caret is still where it was.
   */
  function keepOut(leaving?: FocusEvent): void {
    const el = column()
    if (!el) return
    const to = leaving?.relatedTarget ?? document.activeElement
    el.inert = covered() && !(to instanceof Node && el.contains(to))
  }
  watchPostEffect(() => keepOut())

  function reach(place: () => void): void {
    const el = column()
    if (el) el.inert = false
    place()
    keepOut()
  }

  return { keepOut, reach }
}
