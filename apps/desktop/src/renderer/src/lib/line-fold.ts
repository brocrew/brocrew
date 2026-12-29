import { ref } from 'vue'

/** Whether a click on a line is for the line: its own controls and a text selection keep theirs. */
export function pressesTheLine(event: MouseEvent): boolean {
  const target = event.target
  if (target instanceof Element && target.closest('a, button, details')) return false
  return window.getSelection()?.isCollapsed !== false
}

/** A one-line card that opens in place. */
export function useLineFold() {
  const open = ref(false)
  function toggle(): void {
    open.value = !open.value
  }
  function linePressed(event: MouseEvent): void {
    if (pressesTheLine(event)) toggle()
  }
  return { open, toggle, linePressed }
}
