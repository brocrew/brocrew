import { onBeforeUnmount, ref, watch, type Ref, type ShallowRef } from 'vue'

/** The room the button under the last row takes, in the box's own text size. */
const MORE_EM = 2.75

/**
 * Marks `beyond` every row the box cannot hold whole, and counts them. The box's height must not
 * come from its rows. `buttonStays` holds the button's room even when every row fits.
 */
export function useRowsThatFit(
  box: Readonly<ShallowRef<HTMLElement | null>>,
  selector: string,
  buttonStays = false,
): Ref<number> {
  const beyond = ref(0)
  let stop = (): void => {}
  function fit(): void {
    const el = box.value
    // A box that is not drawn is measured when it is.
    if (!el || el.clientHeight === 0) return
    const rows = [...el.querySelectorAll<HTMLElement>(selector)]
    for (const row of rows) row.classList.remove('beyond')
    const end = el.getBoundingClientRect().bottom + 0.5
    const above = (limit: number): number =>
      rows.filter((row) => row.getBoundingClientRect().bottom <= limit).length
    const underButton = end - MORE_EM * parseFloat(getComputedStyle(el).fontSize)
    let held = above(buttonStays ? underButton : end)
    if (held < rows.length) held = above(underButton)
    for (const row of rows.slice(held)) row.classList.add('beyond')
    beyond.value = rows.length - held
  }
  watch(
    box,
    (el) => {
      stop()
      if (!el) return
      const sized = new ResizeObserver(fit)
      sized.observe(el)
      // Rows come, go, change places and change their words; marking one is none of these.
      const changed = new MutationObserver(fit)
      changed.observe(el, { childList: true, characterData: true, subtree: true })
      void document.fonts.ready.then(fit)
      stop = () => {
        sized.disconnect()
        changed.disconnect()
      }
    },
    { flush: 'post' },
  )
  onBeforeUnmount(() => stop())
  return beyond
}
