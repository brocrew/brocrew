<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { copyText } from '../lib/copy-text'

/**
 * The one Copy control: copies `text` and says so beside it in the place's own words. As an icon
 * it shows a check for a moment instead, and its label is its tooltip.
 */
const props = defineProps<{
  text: string
  label?: string
  copied?: string
  refused: string
  icon?: boolean
}>()
defineOptions({ inheritAttrs: false })

const said = ref<string | null>(null)
const done = ref(false)
let settle: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(settle))
async function copy(): Promise<void> {
  const ok = await copyText(props.text)
  said.value = ok ? (props.copied ?? null) : props.refused
  done.value = ok
  clearTimeout(settle)
  if (ok) settle = setTimeout(() => (done.value = false), 1600)
}
</script>

<template>
  <button
    v-if="icon"
    type="button"
    v-bind="$attrs"
    :title="done ? 'Copied' : label"
    :aria-label="done ? 'Copied' : label"
    @click="copy"
  >
    <svg class="icon" aria-hidden="true"><use :href="done ? '#i-check' : '#i-copy'" /></svg>
  </button>
  <button v-else type="button" v-bind="$attrs" @click="copy">{{ label ?? 'Copy link' }}</button>
  <span v-if="said" role="status">{{ said }}</span>
</template>
