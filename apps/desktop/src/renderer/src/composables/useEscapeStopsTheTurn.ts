import { onMounted, onUnmounted } from 'vue'

/**
 * Whether a menu is open in front. The browser closes it on Escape, as long as the key is left
 * alone. One left open on a page out of sight is not in front.
 */
export const aMenuIsOpen = (): boolean =>
  [...document.querySelectorAll('[popover="auto"]:popover-open')].some((one) =>
    one.checkVisibility(),
  )

/**
 * Escape stops the turn whenever the Stop button would. It belongs to what is open in front first:
 * a menu, a viewer (also one raised outside the conversation), a file in the panel, then the panel
 * where it lies over the conversation. Held down, the key does what its first press did and
 * nothing more.
 */
export function useEscapeStopsTheTurn(
  mayStop: () => boolean,
  viewerOpen: () => boolean,
  stop: () => void,
  closeInFront: () => boolean,
): void {
  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) return
    if (aMenuIsOpen() || viewerOpen()) return
    if (closeInFront()) {
      event.preventDefault()
      return
    }
    if (!mayStop()) return
    event.preventDefault()
    stop()
  }
  onMounted(() => window.addEventListener('keydown', onKey))
  onUnmounted(() => window.removeEventListener('keydown', onKey))
}
