import { onMounted, onUnmounted } from 'vue'

/**
 * Escape stops the turn whenever the Stop button would. It belongs to an open viewer first,
 * including one raised outside the conversation.
 */
export function useEscapeStopsTheTurn(
  mayStop: () => boolean,
  viewerOpen: () => boolean,
  stop: () => void,
  closePreview: () => boolean,
): void {
  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || viewerOpen()) return
    if (closePreview()) {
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
