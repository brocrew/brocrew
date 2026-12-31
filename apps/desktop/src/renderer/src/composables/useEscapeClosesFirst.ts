import { onBeforeUnmount, watch, type Ref } from 'vue'
import { useModalDepth } from '../components/OverlayHost.vue'
import { aMenuIsOpen } from './useEscapeStopsTheTurn'

/**
 * Escape closes a window that floats over the page, wherever the keyboard is, and the page doesn't
 * hear that press. A menu, or a sheet that opened later, stands in front of it and goes first.
 */
export function useEscapeClosesFirst(
  isOpen: Ref<boolean>,
  floating: Ref<HTMLElement | null>,
  close: () => void,
): void {
  const sheets = useModalDepth()
  /** The sheets that were open already as it opened. */
  let under = 0
  watch(sheets, (now) => (under = Math.min(under, now)))

  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    // Added for each press, so that it comes after every menu that listens on the document, and
    // before the page and its sheets, which listen on the window.
    const last = (now: KeyboardEvent): void => {
      if (now !== event || event.defaultPrevented || aMenuIsOpen()) return
      if (sheets.value > under && !floating.value?.contains(document.activeElement)) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) close()
    }
    document.addEventListener('keydown', last, { once: true })
  }
  const listens = { capture: true }
  watch(isOpen, (now) => {
    under = sheets.value
    if (now) window.addEventListener('keydown', onKey, listens)
    else window.removeEventListener('keydown', onKey, listens)
  })
  onBeforeUnmount(() => window.removeEventListener('keydown', onKey, listens))
}
