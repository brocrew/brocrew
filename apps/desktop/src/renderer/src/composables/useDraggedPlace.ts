import { computed, ref, type Ref } from 'vue'
import { usePersistentChoice } from './usePersistentToggle'

/** Less than this is a press with an unsteady hand. */
const A_DRAG = 4
const SHARES = /^(0|1|0\.\d+) (0|1|0\.\d+)$/

const share = (part: number, room: number): string =>
  String(Number(Math.min(1, Math.max(0, room > 0 ? part / room : 0)).toFixed(4)))

/**
 * The place in the window the person dragged something to, kept across a restart; `null` while it
 * was never dragged. It is a share of the room there is, across and down, so the whole thing stays
 * inside a window of any size, `gap` away from its edges and below its `top`.
 */
export function useDraggedPlace(
  thing: Ref<HTMLElement | null>,
  key: string,
  room: () => { top: number; gap: number },
) {
  const kept = usePersistentChoice<string>(
    key,
    '',
    (value): value is string => typeof value === 'string' && SHARES.test(value),
  )
  const moving = ref<string | null>(null)
  let held: { x: number; y: number; left: number; top: number } | null = null
  let dragged = false

  const place = computed(() => {
    const now = moving.value ?? kept.value
    if (now === '') return null
    const [across, down] = now.split(' ')
    return { '--across': across!, '--down': down! }
  })

  function onPointerdown(event: PointerEvent): void {
    dragged = false
    const on = event.currentTarget as HTMLElement
    const button = (event.target as Element).closest('button')
    if (event.button !== 0 || !thing.value || (button !== null && button !== on)) return
    const box = thing.value.getBoundingClientRect()
    // From the first pixel: a quick hand has left it before the drag counts as one.
    on.setPointerCapture(event.pointerId)
    held = { x: event.clientX, y: event.clientY, left: box.left, top: box.top }
  }

  function onPointermove(event: PointerEvent): void {
    if (held === null || !thing.value) return
    const [x, y] = [event.clientX - held.x, event.clientY - held.y]
    if (!dragged && Math.hypot(x, y) < A_DRAG) return
    dragged = true
    const { width, height } = thing.value.getBoundingClientRect()
    const { top, gap } = room()
    const across = share(held.left + x - gap, window.innerWidth - width - 2 * gap)
    const down = share(
      held.top + y - top - gap,
      window.innerHeight - top - height - 2 * gap,
    )
    moving.value = `${across} ${down}`
  }

  function onPointerup(): void {
    held = null
    if (moving.value === null) return
    kept.value = moving.value
    moving.value = null
  }

  return {
    place,
    /** For whatever it is dragged by. */
    grip: { onPointerdown, onPointermove, onPointerup, onPointercancel: onPointerup },
    /** What is held stays where it is from now on, wherever the hand goes. */
    letBe(): void {
      held = null
    },
    isMoving: computed(() => moving.value !== null),
    /** Whether this click ends a drag. One from the keyboard never does. */
    endsADrag: (click: MouseEvent): boolean => dragged && click.detail > 0,
  }
}
