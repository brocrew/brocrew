import { onBeforeUnmount, onMounted } from 'vue'

/**
 * A list whose rows go, or change, as they are answered. When that takes away what the keyboard was
 * on, the focus moves to the row itself if it still stands, else to the one now in its place, else
 * to the chosen tab. Never to a button: a held or a late key would press it. A row takes
 * `tabindex="-1"`.
 */
export function useFocusThatStays(root: () => HTMLElement | null, rows: string): void {
  let on: Element | null = null
  let row: Element | null = null
  let at = -1
  const shown = (el: HTMLElement): HTMLElement[] =>
    [...el.querySelectorAll<HTMLElement>(rows)].filter((one) => one.checkVisibility())

  function keyed(event: Event): void {
    const el = root()
    on = event.target as Element
    row = on.closest(rows)
    at = el && row ? shown(el).indexOf(row as HTMLElement) : -1
  }
  function pressed(): void {
    on = null
  }
  let taken: MutationObserver | null = null
  function onTaken(): void {
    const el = root()
    if (!el || on === null || row === null || on.isConnected) return
    on = null
    const now = document.activeElement
    if (now !== null && now !== document.body) return
    const left = shown(el)
    const stands = row.isConnected ? (row as HTMLElement) : left[Math.min(at, left.length - 1)]
    const stop = stands ?? el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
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
