import { watch } from 'vue'

/**
 * A button turned off while its own action runs drops focus. It gets focus back once the action is
 * over, unless focus has moved on. `meanwhile` names a control to hold focus until then.
 */
export function useFocusKept(busy: () => boolean, meanwhile?: () => HTMLElement | null): void {
  let pressed: HTMLButtonElement | null = null
  // Before the redraw, while the button that was pressed still has focus.
  watch(busy, (now) => {
    if (now && document.activeElement instanceof HTMLButtonElement) pressed = document.activeElement
  })
  watch(
    busy,
    (now) => {
      if (pressed === null) return
      const dropped = document.activeElement === document.body
      if (now) {
        if (dropped) meanwhile?.()?.focus()
        return
      }
      if (dropped && pressed.isConnected) pressed.focus()
      pressed = null
    },
    { flush: 'post' },
  )
}
