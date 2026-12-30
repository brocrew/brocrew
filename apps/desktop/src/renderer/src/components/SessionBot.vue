<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  who?: string
  /** The profile slug the conversation ran under; `who` is the display name derived from it. */
  profile?: string | null
}>()

const name = computed(() => props.who ?? 'agent')
</script>

<template>
  <!-- ⚑ **The whole name on the block's own title** — the name clips at its width, and an agent
       card draws a spawned agent's longer name here too. -->
  <div class="session-bot" data-cy="session-bot" :title="name">
    <div class="bot-head">
      <span class="bot-name" data-cy="session-bot-name">{{ name }}</span>
      <span
        v-if="props.profile"
        class="bot-profile"
        :title="props.profile"
        data-cy="session-bot-profile"
        >{{ props.profile }}</span
      >
      <!-- Whatever the card puts at the row's end: the agent panel's approval mode. -->
      <slot name="head" />
    </div>
    <slot />
  </div>
</template>

<style scoped>
.session-bot {
  display: flex;
  min-width: 0;
  flex: none;
  flex-direction: column;
  padding: var(--space-7) var(--space-6) var(--space-5);
  gap: var(--space-2);
}

.bot-head {
  display: flex;
  min-width: 0;
  align-items: center;
  margin: 0;
  gap: var(--space-4);
}

.bot-name {
  overflow: hidden;
  min-width: 0;
  flex: 0 1 auto;
  color: var(--text);
  font-size: var(--type-title);
  font-weight: var(--fw-bold);
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ⚑ **The profile, in a pill beside the name** — the app's accent pill, as every other pill.
   ⚑ **The name gives way LAST**: the profile shrinks so much faster that the name's own share
   rounds to nothing. At a thousand times it was 0.06px, and that alone cut "BroBot" to "BroB…". */
.bot-profile {
  overflow: hidden;
  min-width: 0;
  flex: 0 100000 auto;
  padding: 1px var(--space-4);
  border: var(--border-width) solid var(--accent-pill-border);
  border-radius: var(--radius-pill);
  background: var(--accent-pill-bg);
  color: var(--accent-text-soft);
  font-size: var(--type-caption);
  font-weight: var(--fw-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
