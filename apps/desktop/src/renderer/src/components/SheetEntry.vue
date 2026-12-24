<!-- The one row every list in the agent sheet draws: a title, a date, and its text once opened. The
  end slot puts a control, such as Cancel, after the row; the line slot is a line with its own links. -->
<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string
    meta?: string
    line?: string
    open?: boolean
    badge?: string
    /** How many lines of its text a closed row shows. */
    clamp?: number
  }>(),
  { meta: '', line: '', open: false, badge: '', clamp: 1 },
)
defineEmits<{ toggle: [] }>()
</script>

<template>
  <li class="entry">
    <div class="row" :class="{ 'with-line': $slots.line && !open }">
      <button
        class="head"
        type="button"
        data-cy="entry-open"
        :aria-expanded="open"
        @click="$emit('toggle')"
      >
        <span class="title">{{ title }}</span>
        <span v-if="badge" class="badge">{{ badge }}</span>
        <span class="meta">{{ meta }}</span>
        <span v-if="line && !open" class="line" :style="{ '-webkit-line-clamp': clamp }">{{
          line
        }}</span>
      </button>
      <div v-if="$slots.end" class="end"><slot name="end" /></div>
      <div v-if="$slots.line && !open" class="line"><slot name="line" /></div>
    </div>
    <div v-if="$slots.below" class="below"><slot name="below" /></div>
    <div v-if="open" class="body">
      <slot />
      <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
    </div>
  </li>
</template>

<style scoped>
.entry {
  min-width: 0;
  border-bottom: var(--border-width) solid var(--line);
}
.entry:last-child {
  border-bottom: 0;
}
.row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--space-8);
}
.end {
  display: flex;
  flex: none;
  gap: var(--space-4);
}
/* The line sits under the open button, and the end control stays centred on both. */
.row.with-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: var(--space-8);
  row-gap: var(--space-1);
}
.row.with-line .head {
  padding-bottom: 0;
}
.row.with-line > .line {
  grid-column: 1;
}
.row.with-line .end {
  grid-row: 1 / span 2;
  grid-column: 2;
}
.below {
  padding-bottom: var(--space-5);
}
.row > .line {
  padding-bottom: var(--space-5);
}
.head {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-wrap: wrap;
  align-items: baseline;
  padding: var(--space-5) 0;
  border: 0;
  border-radius: 0;
  background: none;
  text-align: left;
  column-gap: var(--space-4);
  row-gap: var(--space-1);
}
.head .title {
  min-width: 0;
  color: var(--text);
  font-size: var(--type-body);
  font-weight: var(--fw-semibold);
  overflow-wrap: anywhere;
}
.badge {
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  color: var(--muted);
  font-size: var(--type-caption);
}
.meta {
  margin-left: auto;
  color: var(--muted);
  font-size: var(--type-caption);
  white-space: nowrap;
}
.line {
  display: -webkit-box;
  width: 100%;
  overflow: hidden;
  color: var(--muted);
  line-height: var(--leading-relaxed);
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
}
.body {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 0 0 var(--space-7);
  gap: var(--space-5);
}
.body :deep(textarea) {
  width: 100%;
  min-height: 12em;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-4);
}
</style>
