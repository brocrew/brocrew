<script setup lang="ts">
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import type { PathsInAMessage } from '../composables/useMessagePaths'
import PathsInText from './PathsInText.vue'

/**
 * A command or a long text as far as it has room: its start, how many lines are missing, and its
 * end, since what a command does last can be what matters. Opened, all of it stands there, and it
 * is never shorter than before: a second press on the same place meets the text, not what stands
 * below it.
 */
const props = defineProps<{
  /** Absent where the slot draws it. */
  text?: string
  found?: PathsInAMessage | null
  /** How many lines it may show while closed. */
  lines?: number
}>()

/** Saying that lines are missing takes more room than two lines do. */
const WORTH_HIDING = 3

const emit = defineEmits<{ opened: [] }>()

const frame = useTemplateRef<HTMLElement>('frame')
const box = useTemplateRef<HTMLElement>('box')
/** How many of its lines stand at the start and at the end, and how many are missing between. */
const cut = ref<{ start: number; end: number; missing: number } | null>(null)
/** Measured, and all of it may stand there. */
const whole = ref(false)
const opened = ref<string | null>(null)
const tall = (lines: number): string => `calc(${String(lines)} * 1.45em)`

function measure(): void {
  const el = box.value
  if (el === null || opened.value !== null) return
  const line = parseFloat(getComputedStyle(el).lineHeight)
  // A line cut in half counts too; a pixel of rounding does not.
  const all = Math.ceil((el.scrollHeight - 1) / line)
  const shown = props.lines ?? Math.floor((window.innerHeight * 0.4) / line)
  const end = Math.min(3, shown >> 1)
  const missing = all - shown
  whole.value = missing < WORTH_HIDING
  cut.value = whole.value ? null : { start: shown - end, end, missing }
}

function open(): void {
  if (frame.value === null) return
  opened.value = `${String(frame.value.clientHeight)}px`
  emit('opened')
}

let stop = (): void => {}
watch(
  box,
  (el) => {
    stop()
    if (el === null || typeof ResizeObserver === 'undefined') return
    // The text itself too: it can grow, by more words or larger letters, in a box that stays.
    const sized = new ResizeObserver(measure)
    sized.observe(el)
    sized.observe(el.firstElementChild!)
    // And the window: how much may show is a share of its height, which the box doesn't notice.
    window.addEventListener('resize', measure)
    stop = () => {
      sized.disconnect()
      window.removeEventListener('resize', measure)
    }
  },
  { immediate: true, flush: 'post' },
)
watch(() => props.lines, measure, { flush: 'post' })
onBeforeUnmount(() => stop())

defineExpose({ box })
</script>

<template>
  <div ref="frame" class="cut-text" :style="{ minHeight: opened ?? undefined }">
    <div
      ref="box"
      class="text"
      :style="{ maxHeight: opened !== null || whole ? 'none' : cut ? tall(cut.start) : undefined }"
      data-cy="permission-detail"
    >
      <div>
        <slot><PathsInText :text="props.text ?? ''" :found="props.found" /></slot>
      </div>
    </div>
    <button
      v-if="cut && opened === null"
      type="button"
      class="more"
      data-cy="cut-text-more"
      @click="open"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
      Show {{ cut.missing.toLocaleString() }} more lines
    </button>
    <!-- The same text at the same width, seen from its end. -->
    <div
      v-if="cut && opened === null"
      class="text end"
      :style="{ height: tall(cut.end) }"
      data-cy="cut-text-end"
    >
      <div>
        <slot><PathsInText :text="props.text ?? ''" :found="props.found" /></slot>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cut-text {
  overflow: hidden;
  margin: var(--space-4) 0;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--code-bg);
}

.text {
  overflow: hidden;
  /* Whole lines only: every line shown can be read. */
  max-height: round(down, 40vh, 1.45em);
  margin: var(--space-4) var(--space-5);
  color: var(--code-text);
  font: var(--type-caption) / 1.45 var(--font-mono);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* Its last lines at the bottom, and what stands above them out of view. */
.text.end {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.more {
  display: flex;
  width: 100%;
  align-items: center;
  padding: var(--space-3) var(--space-5);
  border: 0;
  border-top: var(--border-width) solid var(--line);
  background: none;
  color: var(--accent-text);
  font-size: var(--type-caption);
  gap: var(--space-2);
}

.more .icon {
  width: 12px;
  height: 12px;
  transform: rotate(90deg);
}
</style>
