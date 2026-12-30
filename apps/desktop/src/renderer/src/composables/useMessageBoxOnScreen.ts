import { onBeforeUnmount, shallowRef, watch, type Ref } from 'vue'

/** The message box on screen that takes typing, for the window's first Tab stop to go to. */
export const messageBoxOnScreen = shallowRef<HTMLTextAreaElement | null>(null)

/** Puts the keyboard in that box. False where there is none. */
export function goToTheMessage(): boolean {
  const box = messageBoxOnScreen.value
  // A panel floating over the conversation keeps Tab out of it; whoever comes here asks for the box.
  box?.closest('[inert]')?.removeAttribute('inert')
  box?.focus()
  return box !== null
}

/** Says which box that is, as one comes on screen, stops taking typing or goes. */
export function useMessageBoxOnScreen(
  box: Ref<HTMLTextAreaElement | null>,
  takesTyping: () => boolean,
): void {
  let seen = false
  let watching: IntersectionObserver | null = null
  function drop(el: HTMLTextAreaElement | null): void {
    if (messageBoxOnScreen.value === el) messageBoxOnScreen.value = null
  }
  function say(): void {
    const el = box.value
    if (el && seen && takesTyping()) messageBoxOnScreen.value = el
    else drop(el)
  }
  watch(box, (el, was) => {
    watching?.disconnect()
    drop(was ?? null)
    if (!el || typeof IntersectionObserver === 'undefined') return
    // The observer first answers some frames on; whoever opened the page is there before.
    seen = el.checkVisibility()
    say()
    watching = new IntersectionObserver((entries) => {
      seen = entries.at(-1)!.isIntersecting
      say()
    })
    watching.observe(el)
  })
  watch(takesTyping, say)
  onBeforeUnmount(() => {
    watching?.disconnect()
    drop(box.value)
  })
}
