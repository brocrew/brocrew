import { nextTick, watch } from 'vue'

/**
 * A button turned off while its own action runs drops focus. It gets focus back once the action is
 * over, unless focus has moved on. `meanwhile` names a control to hold focus until then, and
 * `afterwards` the one that takes it when the button is no longer in view by then.
 */
export function useFocusKept(
  busy: () => boolean,
  {
    meanwhile,
    afterwards = () => null,
  }: { meanwhile?: () => HTMLElement | null; afterwards?: () => HTMLElement | null } = {},
): void {
  let pressed: HTMLButtonElement | null = null
  // At once: any redraw, another component's too, may turn the pressed button off.
  watch(
    busy,
    (now) => {
      if (now && document.activeElement instanceof HTMLButtonElement)
        pressed = document.activeElement
    },
    { flush: 'sync' },
  )
  watch(
    busy,
    (now) => {
      if (pressed === null) return
      const dropped = () => document.activeElement === document.body
      if (now) {
        if (dropped()) meanwhile?.()?.focus()
        return
      }
      const last = pressed
      pressed = null
      // What `v-show` brings back can take focus only once the whole redraw is over.
      void nextTick(() => {
        if (dropped()) (last.checkVisibility() ? last : afterwards())?.focus()
      })
    },
    { flush: 'post' },
  )
}

/** A disappearing answer control leaves the keyboard on the result, never on a new decision. */
export function useFocusAfterAnswer(
  changes: () => boolean,
  card: () => HTMLElement | null,
  result: () => HTMLElement | null,
): void {
  watch(changes, async (changed) => {
    if (!changed) return
    const active = document.activeElement
    if (!active?.matches(':focus-visible') || !card()?.contains(active)) return
    await nextTick()
    if (document.activeElement === document.body) result()?.focus({ preventScroll: true })
  })
}
