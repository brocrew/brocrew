import { onMounted, onUnmounted } from 'vue'
import { useModalDepth } from '../components/OverlayHost.vue'

/** `/` puts the cursor in a list's search field, unless the person is typing somewhere. */
export function useSlashToSearch(
  active: () => boolean,
  field: () => HTMLInputElement | null | undefined,
): void {
  const modalDepth = useModalDepth()
  function onKey(event: KeyboardEvent): void {
    if (
      !active() ||
      event.key !== '/' ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      modalDepth.value > 0
    )
      return
    const target = event.target
    if (
      target instanceof Element &&
      target.closest('input, textarea, select, [contenteditable=true]')
    )
      return
    event.preventDefault()
    field()?.focus()
  }
  onMounted(() => window.addEventListener('keydown', onKey))
  onUnmounted(() => window.removeEventListener('keydown', onKey))
}
