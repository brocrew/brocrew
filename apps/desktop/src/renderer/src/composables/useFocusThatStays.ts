import { onBeforeUnmount, onMounted } from 'vue'

/**
 * A list whose rows go as they are answered. When the keyboard's focus goes with its row, it moves
 * to the row that now stands there, else to the chosen tab.
 */
export function useFocusThatStays(root: () => HTMLElement | null, rows: string): void {
  let row: Element | null = null
  let at = -1
  const shown = (el: HTMLElement): HTMLElement[] =>
    [...el.querySelectorAll<HTMLElement>(rows)].filter((one) => one.checkVisibility())

  function keyed(event: Event): void {
    const el = root()
    row = (event.target as Element).closest(rows)
    at = el && row ? shown(el).indexOf(row as HTMLElement) : -1
  }
  function pressed(): void {
    row = null
  }
  let taken: MutationObserver | null = null
  function onTaken(): void {
    const el = root()
    if (!el || row === null || row.isConnected) return
    row = null
    const now = document.activeElement
    if (now !== null && now !== document.body) return
    const next = shown(el)[Math.min(at, shown(el).length - 1)]
    const stop =
      next?.querySelector<HTMLElement>('button:not([disabled]), a[href], [tabindex="0"]') ??
      el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    stop?.focus({ preventScroll: true })
  }

  onMounted(() => {
    const el = root()
    if (!el) return
    el.addEventListener('keydown', keyed, true)
    el.addEventListener('pointerdown', pressed, true)
    taken = new MutationObserver(onTaken)
    taken.observe(el, { childList: true, subtree: true })
  })
  onBeforeUnmount(() => {
    taken?.disconnect()
    root()?.removeEventListener('keydown', keyed, true)
    root()?.removeEventListener('pointerdown', pressed, true)
  })
}
