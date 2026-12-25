<script setup lang="ts">
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import type { PathsInAMessage } from '../composables/useMessagePaths'
import PathsInText from './PathsInText.vue'

/**
 * A command or a long text as far as it has room, and below it how many lines are missing. Opened,
 * all of it stands there, and it is never shorter than before: a second press on the same place
 * meets the text, not what stands below it.
 */
const props = defineProps<{
  text: string
  found?: PathsInAMessage | null
  /** The most it may take while closed, as a CSS length. */
  room?: string
}>()

const emit = defineEmits<{ opened: [] }>()

const frame = useTemplateRef<HTMLElement>('frame')
const box = useTemplateRef<HTMLElement>('box')
const missing = ref(0)
const opened = ref<string | null>(null)

function measure(): void {
  const el = box.value
  if (el === null || opened.value !== null) return
  const line = parseFloat(getComputedStyle(el).lineHeight)
  // A line cut in half counts too; a pixel of rounding does not.
  missing.value = Math.max(0, Math.ceil((el.scrollHeight - el.clientHeight - 1) / line))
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
    stop = () => sized.disconnect()
  },
  { immediate: true, flush: 'post' },
)
onBeforeUnmount(() => stop())

defineExpose({ box })
</script>

<template>
  <div ref="frame" class="cut-text" :style="{ minHeight: opened ?? undefined }">
    <div
      ref="box"
      class="text"
      :style="{ maxHeight: opened === null ? props.room : 'none' }"
      data-cy="permission-detail"
    >
      <div><PathsInText :text="props.text" :found="props.found" /></div>
    </div>
    <button
      v-if="missing > 0 && opened === null"
      type="button"
      class="more"
      data-cy="cut-text-more"
      @click="open"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
      Show {{ missing.toLocaleString() }} more {{ missing === 1 ? 'line' : 'lines' }}
    </button>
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
