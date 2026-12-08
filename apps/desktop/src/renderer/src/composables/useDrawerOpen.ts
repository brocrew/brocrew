import { onBeforeUnmount, watch, type Ref } from 'vue'

/** Tells a list that one of its rows has a drawer open, and again once it is shut or gone. */
export function useDrawerOpen(open: Ref<boolean>, say: (open: boolean) => void): void {
  watch(open, say)
  onBeforeUnmount(() => {
    if (open.value) say(false)
  })
}
