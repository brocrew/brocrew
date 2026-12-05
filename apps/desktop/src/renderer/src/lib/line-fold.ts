import { ref } from 'vue'

/** A one-line card that opens in place. Its own controls and a text selection keep their click. */
export function useLineFold() {
  const open = ref(false)
  function toggle(): void {
    open.value = !open.value
  }
  function linePressed(event: MouseEvent): void {
    const target = event.target
    if (target instanceof Element && target.closest('a, button, details')) return
    if (window.getSelection()?.isCollapsed === false) return
    toggle()
  }
  return { open, toggle, linePressed }
}
