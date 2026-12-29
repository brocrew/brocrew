<script setup lang="ts">
import { limitDrawerWidth, type drawerSize } from '../lib/drawer'

const props = defineProps<{ size: ReturnType<typeof drawerSize> }>()
const emit = defineEmits<{ resize: [width: number]; whole: [] }>()

let drag: { pointer: number; x: number; width: number } | undefined

function start(event: PointerEvent): void {
  if (!event.isPrimary || event.button !== 0 || drag) return
  const divider = event.currentTarget as HTMLElement
  divider.setPointerCapture(event.pointerId)
  drag = { pointer: event.pointerId, x: event.clientX, width: props.size.width }
}

function move(event: PointerEvent): void {
  if (drag?.pointer === event.pointerId) resize(drag.width + drag.x - event.clientX)
}

function stop(event: PointerEvent): void {
  if (drag?.pointer === event.pointerId) drag = undefined
}

/** Dragged this far past its widest, the panel takes the whole room. */
const PAST = 80

function resize(width: number): void {
  if (width > props.size.max + PAST) return emit('whole')
  const next = limitDrawerWidth(width, props.size)
  if (next !== props.size.width) emit('resize', next)
}

function keydown(event: KeyboardEvent): void {
  const { min, max, width } = props.size
  if (event.key === 'ArrowLeft') resize(width + 10)
  else if (event.key === 'ArrowRight') resize(Math.min(max, width) - 10)
  else if (event.key === 'Home') resize(min)
  else if (event.key === 'End') resize(max)
  else return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <div
    class="drawer-divider"
    data-cy="drawer-divider"
    role="separator"
    aria-label="Right panel width"
    aria-orientation="vertical"
    :aria-valuemin="size.min"
    :aria-valuemax="Math.max(size.max, size.width)"
    :aria-valuenow="size.width"
    :aria-valuetext="size.width + ' pixels'"
    tabindex="0"
    @pointerdown="start"
    @pointermove="move"
    @pointerup="stop"
    @pointercancel="stop"
    @lostpointercapture="stop"
    @keydown="keydown"
  ></div>
</template>

<style scoped>
.drawer-divider {
  position: absolute;
  z-index: 7;
  top: 0;
  right: calc(var(--drawer-width) + var(--panel-right, 0px));
  bottom: 0;
  display: grid;
  width: 12px;
  cursor: ew-resize;
  touch-action: none;
  user-select: none;
  place-items: center;
  translate: 50% 0;
}

.drawer-divider::before,
.drawer-divider::after {
  width: 4px;
  background: var(--accent);
  content: '';
  grid-area: 1 / 1;
}

.drawer-divider::before {
  height: 100%;
  opacity: 0.2;
}

.drawer-divider::after {
  height: 48px;
  border-radius: var(--radius-pill);
}

.drawer-divider:is(:hover, :focus-visible, :active)::before {
  opacity: 0.65;
}
</style>
