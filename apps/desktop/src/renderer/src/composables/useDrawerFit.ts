import { computed, onMounted, onUnmounted, ref } from 'vue'
import { DRAWER_W_MIN, drawerFit } from '../lib/drawer'

/** Measure the pane, including the space needed for the connection controls. */
export function useDrawerFit(away: () => boolean) {
  // Measure the shared pane, whose width is independent of whether its drawer is open.
  const paneBody = ref<HTMLElement | null>(null)
  const available = ref<number>()
  const fit = computed(() =>
    available.value === undefined ? 'docked' : drawerFit(available.value),
  )
  // Keep the title and its actions reachable when even a floating panel would cover them.
  const belowHeader = computed(
    () => available.value !== undefined && available.value < DRAWER_W_MIN + (away() ? 436 : 300),
  )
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

  return { paneBody, fit, belowHeader }
}
