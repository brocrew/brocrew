<script setup lang="ts">
import CloseOverlayButton from './CloseOverlayButton.vue'
import SearchBox from './SearchBox.vue'

/**
 * A dialog's frame: its title, an optional line under it, optional actions beside Close, and
 * either a searchable list or its own body.
 */
withDefaults(defineProps<{ titleId: string; closeLabel?: string; closeCy?: string }>(), {
  closeLabel: 'Close',
  closeCy: 'close-overlay',
})
defineEmits<{ close: [] }>()
</script>

<template>
  <section class="list-dialog" :aria-labelledby="titleId">
    <header class="list-head">
      <div class="list-head-title" :class="{ 'with-subtitle': $slots.subtitle }">
        <h2 :id="titleId" class="bb-title"><slot name="title" /></h2>
        <slot name="subtitle" />
      </div>
      <div class="list-head-actions" :class="{ 'with-actions': $slots.actions }">
        <slot name="actions" />
        <CloseOverlayButton
          class="bb-button bb-button--icon"
          :aria-label="closeLabel"
          :data-cy="closeCy"
          @click="$emit('close')"
        />
      </div>
    </header>
    <div v-if="$slots.search" class="list-body">
      <SearchBox><slot name="search" /></SearchBox>
      <slot name="controls" />
      <slot name="results" />
    </div>
    <slot />
  </section>
</template>

<style scoped src="./dialog-presentation.css"></style>

<style scoped>
/* Without a subtitle or actions, the title and Close sit straight in the header row. */
.list-head-title,
.list-head-actions {
  display: contents;
}

.list-head-title.with-subtitle {
  display: block;
}

.list-head-actions.with-actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.list-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 0;
  padding: var(--dialog-padding);
  overflow: auto;
  align-content: start;
  gap: var(--space-4);
  grid-auto-rows: max-content;
}

:deep(.list-controls) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

:deep(.list-filters) {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

:deep(.list-filter) {
  display: inline-flex;
  align-items: center;
  padding: var(--space-1) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-soft);
  cursor: pointer;
  font-size: var(--type-small);
  gap: var(--space-2);
}

:deep(.list-filter[aria-pressed='true']) {
  border-color: var(--accent);
  background: var(--accent-mix-10);
  color: var(--accent-text);
}

:deep(.list-filter-count) {
  color: var(--muted);
}

:deep(.list-sort) {
  padding: var(--space-1) var(--space-3);
  border: var(--border-width) solid var(--control-border);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text-soft);
  font-size: var(--type-small);
}

:deep(.list-count),
:deep(.list-empty) {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
}
</style>
