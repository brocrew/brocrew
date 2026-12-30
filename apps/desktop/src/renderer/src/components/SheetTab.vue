<!-- One tab of the agent sheet: what it holds scrolls, and its actions stay at the bottom. -->
<template>
  <div class="sheet-tab">
    <div class="sheet-tab-scroll"><slot /></div>
    <div v-if="$slots.actions" class="sheet-tab-actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.sheet-tab {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}
.sheet-tab-scroll {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  padding: var(--space-8) var(--space-9);
  padding-bottom: calc(var(--space-8) + var(--assistant-room, 0px));
  overflow-y: auto;
  gap: var(--space-7);
}
.sheet-tab-scroll > :deep(*) {
  flex: 0 0 auto;
}
.sheet-tab-scroll > :deep(textarea) {
  min-height: 12em;
  flex: 1 0 auto;
  resize: none;
  line-height: var(--leading-relaxed);
}
.sheet-tab-actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  padding: var(--space-5) var(--space-9);
  border-top: var(--border-width) solid var(--line);
  gap: var(--space-4);
}
.sheet-tab :deep(button) {
  font-size: var(--type-small);
}
.sheet-tab-actions :deep(.start) {
  margin-right: auto;
}
.sheet-tab :deep(p:not(.md-chat p)) {
  margin: 0;
  line-height: var(--leading-relaxed);
  overflow-wrap: anywhere;
}
.sheet-tab :deep(ul.rows) {
  margin: 0;
  padding: 0;
  list-style: none;
}
.sheet-tab :deep(h3:not(.md-chat h3)),
.sheet-tab :deep(.label) {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: var(--fw-normal);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.sheet-tab :deep(.hint) {
  color: var(--muted);
  font-size: var(--type-caption);
}
.sheet-tab :deep(.split) {
  display: flex;
  justify-content: space-between;
  gap: var(--space-5);
}
.sheet-tab :deep([role='alert']) {
  color: var(--danger);
}
.sheet-tab :deep(.notice) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-md);
  gap: var(--space-4);
}
.sheet-tab :deep(pre:not(.md-chat pre)) {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  line-height: var(--leading-relaxed);
}
</style>
