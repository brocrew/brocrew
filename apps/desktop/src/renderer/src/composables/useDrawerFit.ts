import { computed, onMounted, onUnmounted, ref } from 'vue'
import { usePersistentChoice } from './usePersistentToggle'
import { DRAWER_W_MAX, DRAWER_W_MIN, TRANSCRIPT_MIN, drawerSize } from '../lib/drawer'

/** Measure the shared pane, whose width is independent of whether its drawer is open. */
export function useDrawerFit(away: () => boolean) {
  const paneBody = ref<HTMLElement | null>(null)
  const available = ref(TRANSCRIPT_MIN + DRAWER_W_MIN)
  const preferred = usePersistentChoice<string>(
    'brobot2.drawerWidth',
    '',
    (value): value is string =>
      typeof value === 'string' &&
      /^\d{3}$/.test(value) &&
      Number(value) >= DRAWER_W_MIN &&
      Number(value) <= DRAWER_W_MAX,
  )
  const size = computed(() =>
    drawerSize(available.value, Number(preferred.value) || undefined, away()),
  )
  // Only the divider changes the preference. A smaller pane can constrain it temporarily.
  function remember(width: number) {
    preferred.value = String(width)
  }
  let sizes: ResizeObserver | null = null

  onMounted(() => {
    if (typeof ResizeObserver === 'undefined' || !paneBody.value) return
    // Size the first frame synchronously, before the observer's first notification.
    available.value = paneBody.value.getBoundingClientRect().width
    sizes = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) available.value = entry.contentRect.width
    })
    sizes.observe(paneBody.value)
  })

  onUnmounted(() => sizes?.disconnect())

  return { paneBody, size, remember }
}
