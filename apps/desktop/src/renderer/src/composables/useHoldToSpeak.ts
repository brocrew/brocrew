import { onBeforeUnmount, onMounted, ref } from 'vue'

/** Held still this long, a press speaks; before that it can still become a drag or a click. */
const HELD_STILL = 333

/**
 * A button that is held to speak: `press` as it goes down, then `begin` once it was held still for
 * a moment, or `noHold` where it became a click or a drag. `end` at letting go, `drop` where it was
 * lost.
 */
export function useHoldToSpeak(options: {
  press: () => void
  noHold: () => void
  begin: () => void
  end: () => void
  drop: () => void
}) {
  const isHeld = ref(false)
  /** Pressed, and not known yet whether to speak. */
  let isOpen = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The click that comes with letting go. */
  let endsAHold = false

  function listen(on: boolean): void {
    const act = on ? window.addEventListener : window.removeEventListener
    act('pointerup', letGo)
    act('pointercancel', lost)
  }
  /** It became a drag. */
  function release(): void {
    clearTimeout(timer)
    listen(false)
    if (!isOpen) return
    isOpen = false
    options.noHold()
  }
  function over(ending: () => void): void {
    release()
    if (!isHeld.value) return
    isHeld.value = false
    endsAHold = true
    ending()
  }
  const letGo = (): void => over(options.end)
  const lost = (): void => over(options.drop)
  /** Letting go beside the button brings no click, so every new press starts afresh. */
  const afresh = (): void => void (endsAHold = false)
  onMounted(() => window.addEventListener('pointerdown', afresh, true))
  onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', afresh, true)
    lost()
  })

  return {
    isHeld,
    press(event: PointerEvent): void {
      if (event.button !== 0) return
      release()
      listen(true)
      isOpen = true
      options.press()
      timer = setTimeout(() => {
        isOpen = false
        isHeld.value = true
        options.begin()
      }, HELD_STILL)
    },
    release,
    /** Whether this click only ends a hold. One from the keyboard never does. */
    endsAHold: (click: MouseEvent): boolean => endsAHold && click.detail > 0,
  }
}
