<script setup lang="ts">
import CloseOverlayButton from './CloseOverlayButton.vue'
defineProps<{ glyph: string }>()
defineEmits<{ close: [] }>()
</script>

<template>
  <section class="sheet-shell bb-knowledge-sheet">
    <div class="sheet-header bb-knowledge-header">
      <div class="sheet-glyph bb-knowledge-glyph">{{ glyph }}</div>
      <div class="sheet-header-copy"><slot name="header" /></div>
      <span class="spacer"></span>
      <CloseOverlayButton class="icon-button bb-knowledge-close" @click="$emit('close')" />
    </div>
    <slot name="state" />
    <div v-if="$slots.body" class="sheet-body"><slot name="body" /></div>
    <div v-if="$slots.actions" class="sheet-actions"><slot name="actions" /></div>
    <slot name="footer" />
  </section>
</template>

<style scoped>
.sheet-shell {
  --sheet-width: 560px;
  --sheet-max-height: 88vh;
  --sheet-body-min-height: 0;
  --sheet-body-padding: var(--space-8) var(--space-9);

  width: min(var(--sheet-width, 560px), 92vw);
}

/* Over the shared sheet's own maximum height. */
.sheet-shell.bb-knowledge-sheet {
  max-height: var(--sheet-max-height, 88vh);
}

.sheet-header.bb-knowledge-header {
  gap: var(--space-6);
}

.sheet-glyph.bb-knowledge-glyph {
  font: var(--fw-bold) var(--type-caption) / 1 var(--font-mono);
}

.sheet-header-copy :deep(strong) {
  display: block;
  color: var(--text);
  font-size: var(--type-body);
  font-weight: var(--fw-bold);
}

.sheet-header-copy :deep(small) {
  display: block;
  margin-top: var(--space-2);
  color: var(--muted);
  font-size: var(--type-caption);
}

.sheet-header .spacer,
.sheet-actions :deep(.spacer) {
  flex: 1;
}

.sheet-body {
  display: flex;
  min-height: var(--sheet-body-min-height, 0);
  flex-direction: column;
  padding: var(--sheet-body-padding, var(--space-8) var(--space-9));
  overflow-y: auto;
  gap: var(--space-7);
}

.sheet-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: flex-end;
  padding: var(--space-6) var(--space-9);
  border-top: var(--border-width) solid var(--line);
  gap: var(--space-4);
}

.sheet-actions :deep(button) {
  padding: var(--space-4) var(--space-7);
  font-size: var(--type-caption);
}

.bb-knowledge-close :deep(.icon) {
  width: 14px;
  height: 14px;
}
</style>
