<script setup lang="ts">
import { ref, watch } from 'vue'
import { copyText } from '../lib/copy-text'

const props = defineProps<{ detail: string }>()
const copied = ref(false)
const trouble = ref('')
watch(
  () => props.detail,
  () => {
    copied.value = false
    trouble.value = ''
  },
)
async function copy(): Promise<void> {
  if (await copyText(props.detail)) {
    copied.value = true
    trouble.value = ''
  } else {
    trouble.value = "Couldn't copy. Select the details."
  }
}
</script>

<template>
  <details :key="detail" class="error-details" data-cy="error-details">
    <summary data-cy="error-details-toggle">Details</summary>
    <pre data-cy="error-details-text">{{ detail }}</pre>
    <button type="button" class="bb-button" data-cy="error-details-copy" @click="copy">
      {{ copied ? 'Copied' : 'Copy details' }}
    </button>
    <span v-if="trouble" role="status">{{ trouble }}</span>
  </details>
</template>

<style scoped>
.error-details {
  color: var(--muted);
  font-size: var(--type-caption);
}
summary {
  cursor: pointer;
}
pre {
  margin: var(--space-3) 0;
  font-family: var(--font-mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}
</style>
