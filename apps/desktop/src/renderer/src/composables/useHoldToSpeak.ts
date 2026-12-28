import { onBeforeUnmount, onMounted, ref } from 'vue'

/** Held still this long, a press speaks; before that it can still become a drag or a click. */
const HELD_STILL = 333

/** A button that is held to speak: `begin` once it was held still for a moment, `end` at letting go. */
export function useHoldToSpeak(options: { begin: () => void; end: () => void; drop: () => void }) {
  const isHeld = ref(false)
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
      timer = setTimeout(() => {
        isHeld.value = true
        options.begin()
      }, HELD_STILL)
    },
    release,
    /** Whether this click only ends a hold. One from the keyboard never does. */
    endsAHold: (click: MouseEvent): boolean => endsAHold && click.detail > 0,
  }
}
