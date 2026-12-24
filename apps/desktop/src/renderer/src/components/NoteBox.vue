<script setup lang="ts">
/** The box for a note a person may add beside an answer or a cancellation; they need not. */
const note = defineModel<string>({ required: true })
</script>

<template>
  <textarea
    v-model="note"
    class="note-box"
    rows="2"
    placeholder="Add a note (optional)"
    aria-label="Add a note (optional)"
  ></textarea>
</template>

<style scoped>
.note-box {
  width: 100%;
  padding: var(--space-3) var(--space-5);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: var(--type-reading);
  resize: vertical;
}
</style>
