<script setup lang="ts">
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
        <button
          class="bb-button bb-button--icon"
          type="button"
          :aria-label="closeLabel"
          :data-cy="closeCy"
          @click="$emit('close')"
        >
          <svg class="icon"><use href="#i-x" /></svg>
        </button>
      </div>
    </header>
    <div v-if="$slots.search" class="list-body">
      <label class="list-search">
        <svg class="icon" aria-hidden="true"><use href="#i-search" /></svg>
        <slot name="search" />
      </label>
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
  min-height: 0;
  padding: var(--dialog-padding);
  overflow: auto;
  align-content: start;
  gap: var(--space-4);
  grid-auto-rows: max-content;
}

.list-search {
  display: flex;
  align-items: center;
  padding: 0 var(--space-4);
  border: var(--border-width) solid var(--control-border);
  border-radius: var(--radius-md);
  color: var(--muted);
  gap: var(--space-3);
}

.list-search:focus-within {
  outline: var(--focus-ring-width) solid var(--focus-ring-color);
  outline-offset: var(--focus-ring-offset);
}

.list-search .icon {
  width: 13px;
  height: 13px;
  flex: none;
}

.list-search :deep(input) {
  min-width: 0;
  flex: 1;
  padding: var(--space-3) 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: var(--type-small);
  outline: none;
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
