<script setup lang="ts">
import CopyButton from './CopyButton.vue'

defineProps<{ detail: string }>()
</script>

<template>
  <details :key="detail" class="error-details" data-cy="error-details">
    <summary data-cy="error-details-toggle">Details</summary>
    <pre data-cy="error-details-text">{{ detail }}</pre>
    <CopyButton
      :text="detail"
      label="Copy details"
      copied="Copied"
      refused="Couldn't copy. Select the details."
      class="bb-button"
      data-cy="error-details-copy"
    />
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
