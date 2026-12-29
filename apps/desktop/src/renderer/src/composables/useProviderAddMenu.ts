import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

/** Keep the menu state with the list when its rows temporarily disappear. */
export function useProviderAddMenu() {
  const menuOpen = ref(false)
  const menuRoot = ref<HTMLElement | null>(null)
  const menuItems = (): HTMLButtonElement[] => [
    ...(menuRoot.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
      []),
  ]
  watch(
    menuOpen,
    (open) => {
      if (!open) return
      menuItems()[0]?.focus()
      // Focus brings only the first choice into view; low in a small window the rest stay hidden.
      menuRoot.value?.querySelector('[role="menu"]')?.scrollIntoView({ block: 'nearest' })
    },
    { flush: 'post' },
  )
  function menuLeft(event: FocusEvent): void {
    const to = event.relatedTarget
    if (to instanceof Node && !menuRoot.value?.contains(to)) menuOpen.value = false
  }

  function toggle(): void {
    menuOpen.value = !menuOpen.value
  }

  function beforePick(): void {
    // The sheet gives focus back to what had it: this button outlasts the menu.
    menuRoot.value?.querySelector('button')?.focus()
    menuOpen.value = false
  }

  function menuKey(event: KeyboardEvent): void {
    if (!menuOpen.value) return
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (by !== 0) {
      event.preventDefault()
      const items = menuItems()
      const at = items.indexOf(document.activeElement as HTMLButtonElement)
      // From Add connection itself, Down starts at the first item and Up at the last.
      const next =
        at < 0 ? (by > 0 ? 0 : items.length - 1) : (at + by + items.length) % items.length
      items[next]?.focus()
      return
    }
    if (event.key !== 'Escape') return
    event.stopPropagation()
    menuOpen.value = false
    menuRoot.value?.querySelector<HTMLButtonElement>('button')?.focus()
  }
  function outside(event: Event): void {
    if (event.target instanceof Node && !menuRoot.value?.contains(event.target))
      menuOpen.value = false
  }
  onMounted(() => document.addEventListener('pointerdown', outside))
  onBeforeUnmount(() => document.removeEventListener('pointerdown', outside))

  return { open: menuOpen, root: menuRoot, key: menuKey, left: menuLeft, toggle, beforePick }
}
