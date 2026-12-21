<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { copyText } from '../lib/copy-text'

/**
 * The one Copy control: copies `text` and says so beside it in the place's own words. As an icon
 * it keeps its size: a check for a moment after copying, an alert when it couldn't, and its words
 * in its tooltip.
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
const result = ref<'copied' | 'refused' | null>(null)
let settle: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(settle))
async function copy(): Promise<void> {
  const ok = await copyText(props.text)
  said.value = ok ? (props.copied ?? null) : props.refused
  result.value = ok ? 'copied' : 'refused'
  clearTimeout(settle)
  if (ok) settle = setTimeout(() => (result.value = null), 1600)
}
const glyph = { copied: '#i-check', refused: '#i-alert' } as const
</script>

<template>
  <button
    v-if="icon"
    type="button"
    v-bind="$attrs"
    :title="result === 'copied' ? 'Copied' : result === 'refused' ? refused : label"
    :aria-label="result === 'copied' ? 'Copied' : result === 'refused' ? refused : label"
    @click="copy"
  >
    <svg class="icon" aria-hidden="true">
      <use :href="result === null ? '#i-copy' : glyph[result]" />
    </svg>
  </button>
  <button v-else type="button" v-bind="$attrs" @click="copy">{{ label ?? 'Copy link' }}</button>
  <span v-if="said && !icon" class="said" role="status">{{ said }}</span>
  <span v-else-if="said" class="bb-only-for-a-reader" role="status">{{ said }}</span>
</template>

<style scoped>
.said {
  margin-left: var(--space-4);
}
</style>
