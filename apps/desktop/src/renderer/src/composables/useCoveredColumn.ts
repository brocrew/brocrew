import { nextTick, watchPostEffect } from 'vue'

/**
 * A column the floating panel covers takes no Tab, as it takes no press. The caret stays in it
 * where it already is, and the app can still put it there.
 */
export function useCoveredColumn(
  column: () => HTMLElement | undefined,
  covered: () => boolean,
  closePanel: () => void,
) {
  const toggle = () =>
    column()?.parentElement?.querySelector<HTMLElement>('[data-cy="toggle-session-panel"]')
  const selectedTab = () =>
    column()?.parentElement?.querySelector<HTMLElement>('.drawer-tabs [aria-selected="true"]')

  // A resize can leave a caret in an editor. Only that editor can keep it, even if the
  // next control would also be in this column. Window blur leaves activeElement alone.
  function keepOut(leaving?: FocusEvent): void {
    const el = column()
    if (!el) return
    const active = document.activeElement
    const inside = active && el.contains(active)
    const keepCaret =
      !leaving?.relatedTarget && inside && active.matches('textarea, input[type="text"]')
    el.inert = covered() && !keepCaret
    if (el.inert && inside && !leaving) selectedTab()?.focus({ preventScroll: true })
  }

  function keyInColumn(event: KeyboardEvent): void {
    if (!covered()) return
    if (event.key === 'Tab') {
      event.preventDefault()
      const target = event.shiftKey ? (toggle() ?? selectedTab()) : selectedTab()
      target?.focus({ preventScroll: true })
    } else if (event.key === 'Enter' && !event.isComposing) {
      // A retained caret can still type a newline, but cannot submit a covered answer or message.
      if (event.metaKey || event.ctrlKey) event.preventDefault()
      event.stopPropagation()
    }
  }

  watchPostEffect(() => keepOut())

  function reach(place: () => void): void {
    const el = column()
    if (el) el.inert = false
    place()
    keepOut()
  }

  /** Closes the panel if it covers the column. A focus in the panel goes to the panel's button. */
  function uncover(): boolean {
    if (!covered()) return false
    const pane = column()?.parentElement
    const within = pane?.querySelector('.session-drawer')?.contains(document.activeElement)
    closePanel()
    if (within) void nextTick(() => toggle()?.focus({ preventScroll: true }))
    return true
  }

  return { keepOut, keyInColumn, reach, uncover }
}
