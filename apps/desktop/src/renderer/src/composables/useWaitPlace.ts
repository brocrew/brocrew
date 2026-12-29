import { computed, onScopeDispose, onUpdated, ref, watch, type Ref } from 'vue'

/**
 * Whether what a line holds has no room there and wrapped out of sight, for a line that clips to its
 * first row. While it is `moved`, the line gives its room away; it is asked for without that, so the
 * answer is the same whichever way the room changed.
 */
function useWrappedAway(line: Ref<HTMLElement | null>, moved: string): Readonly<Ref<boolean>> {
  const away = ref(false)
  let sizes: ResizeObserver | null = null
  const measure = (): void => {
    const el = line.value
    const last = el?.lastElementChild
    if (el == null || last == null) {
      away.value = false
      return
    }
    const had = el.classList.contains(moved)
    el.classList.remove(moved)
    away.value = last.getBoundingClientRect().top >= el.getBoundingClientRect().bottom - 1
    el.classList.toggle(moved, had)
  }
  watch(
    line,
    (el) => {
      sizes?.disconnect()
      sizes = null
      if (el?.parentElement == null || typeof ResizeObserver === 'undefined') return
      sizes = new ResizeObserver(measure)
      sizes.observe(el.parentElement)
    },
    { flush: 'post', immediate: true },
  )
  onUpdated(measure)
  onScopeDispose(() => sizes?.disconnect())
  return away
}

/**
 * Where a wait stands in the header: beside the title, or on the second line where the first has no
 * room for it. Only one said by a number moves, since that is never cut in the middle.
 */
export function useWaitPlace(saysANumber: Readonly<Ref<boolean>>) {
  const standingLine = ref<HTMLElement | null>(null)
  const secondLine = ref<HTMLElement | null>(null)
  const noRoomBeside = useWrappedAway(standingLine, 'below')
  const waitsBelow = computed(() => saysANumber.value && noRoomBeside.value)
  const noRoomBelow = useWrappedAway(secondLine, 'gone')
  return { standingLine, secondLine, waitsBelow, noRoomBelow }
}
