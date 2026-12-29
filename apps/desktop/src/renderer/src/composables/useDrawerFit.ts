import { computed, onMounted, onUnmounted, ref } from 'vue'
import { usePersistentChoice } from './usePersistentToggle'
import { DRAWER_W_MIN, TRANSCRIPT_MIN, drawerSize } from '../lib/drawer'

/**
 * Measure the shared pane, whose width is independent of whether its drawer is open. Only the part
 * of it inside the window counts: the app's frame keeps its smallest width in a narrower window.
 */
export function useDrawerFit(away: () => boolean) {
  const paneBody = ref<HTMLElement | null>(null)
  const available = ref(TRANSCRIPT_MIN + DRAWER_W_MIN)
  const preferred = usePersistentChoice<string>(
    'brobot2.drawerWidth',
    '',
    (value): value is string =>
      typeof value === 'string' && /^\d{3,4}$/.test(value) && Number(value) >= DRAWER_W_MIN,
  )
  /** The panel has the whole room, until the person goes back to the conversation. */
  const whole = ref(false)
  const size = computed(() =>
    drawerSize(available.value, Number(preferred.value) || undefined, away(), whole.value),
  )
  // Only the divider changes the preference. A smaller pane can constrain it temporarily.
  function remember(width: number) {
    whole.value = false
    preferred.value = String(width)
  }
  let sizes: ResizeObserver | null = null

  function measure(): void {
    const pane = paneBody.value
    const width = pane?.getBoundingClientRect().width
    if (!pane || !width) return
    const frame = pane.closest<HTMLElement>('.app')
    const pastWindow = frame ? Math.max(0, frame.offsetWidth - window.innerWidth) : 0
    // Less than the narrowest panel can't be read, so there the panel does reach past the window.
    available.value = Math.max(Math.min(width, DRAWER_W_MIN), width - pastWindow)
  }

  onMounted(() => {
    if (typeof ResizeObserver === 'undefined' || !paneBody.value) return
    // Size the first frame synchronously, before the observer's first notification.
    measure()
    sizes = new ResizeObserver(measure)
    sizes.observe(paneBody.value)
    // Below the frame's smallest width only the window still changes, not the pane.
    sizes.observe(document.documentElement)
  })

  onUnmounted(() => sizes?.disconnect())

  return { paneBody, size, whole, remember }
}
