<script setup lang="ts">
withDefaults(
  defineProps<{ label?: string; shortcut?: string; collapsed?: boolean; touch?: boolean }>(),
  { label: 'New conversation' },
)
</script>

<template>
  <button
    class="new-conversation-button"
    :data-touch="touch || undefined"
    :data-collapsed="collapsed || undefined"
    type="button"
  >
    <svg class="icon"><use href="#i-chat" /></svg>
    {{ label }}
    <span v-if="shortcut">{{ shortcut }}</span>
  </button>
</template>

<style scoped>
.new-conversation-button {
  display: flex;
  width: 100%;
  min-height: 36px;
  align-items: center;
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--accent-border);
  border-radius: var(--radius-md);
  background: var(--accent-fill-weak);
  color: var(--accent-text);
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  gap: var(--space-2);
  text-align: left;
}

.new-conversation-button:hover,
.new-conversation-button.active {
  border-color: var(--accent-border-hover);
  background: var(--accent-fill-strong);
}

.new-conversation-button .icon {
  width: 14px;
  height: 14px;
}

.new-conversation-button span:last-child {
  flex: none;
  margin-left: auto;
  white-space: nowrap;
  color: var(--accent-text-weak);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
}

.new-conversation-button[data-touch] {
  width: auto;
  min-height: 44px;
  flex: none;
  padding-inline: var(--space-5);
}

.new-conversation-button[data-collapsed] {
  justify-content: center;
  padding: 0;
  font-size: 0;
}

.new-conversation-button[data-collapsed] span {
  display: none;
}
</style>
