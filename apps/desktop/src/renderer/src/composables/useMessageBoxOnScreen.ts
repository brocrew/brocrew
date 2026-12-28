import {
  inject,
  nextTick,
  onBeforeUnmount,
  shallowRef,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue'

/** The message box on screen that takes typing, for the window's first Tab stop to go to. */
export const messageBoxOnScreen = shallowRef<HTMLTextAreaElement | null>(null)

/** Closes the panel that floats over a box's column; false where none does. */
export const uncoverTheBox: InjectionKey<() => boolean> = Symbol('uncover the message box')
let uncover: (() => boolean) | null = null

/** Puts the keyboard in that box, uncovered. False where there is none. */
export function goToTheMessage(): boolean {
  const box = messageBoxOnScreen.value
  if (box === null) return false
  // A covered column takes the keyboard again once the panel's closing is drawn.
  if (uncover?.()) void nextTick(() => box.focus())
  else box.focus()
  return true
}

/** Says which box that is, as one comes on screen, stops taking typing or goes. */
export function useMessageBoxOnScreen(
  box: Ref<HTMLTextAreaElement | null>,
  takesTyping: () => boolean,
): void {
  const uncoverIt = inject(uncoverTheBox, null)
  let seen = false
  let watching: IntersectionObserver | null = null
  function drop(el: HTMLTextAreaElement | null): void {
    if (messageBoxOnScreen.value === el) messageBoxOnScreen.value = null
  }
  function say(): void {
    const el = box.value
    if (el && seen && takesTyping()) {
      messageBoxOnScreen.value = el
      uncover = uncoverIt
    } else drop(el)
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
