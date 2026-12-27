<script setup lang="ts">
import type { RunningConversation } from '../composables/useWhoCalledWhom'

/** How many of a connection's agents are kept on the account it had before, and the press that moves them. */
const props = defineProps<{ agents: readonly RunningConversation[]; provider: string }>()
const emit = defineEmits<{ move: [] }>()
</script>

<template>
  <div
    v-if="props.agents.length > 0"
    class="previous-account"
    role="status"
    data-cy="previous-account"
  >
    <div class="said">
      <p>
        <strong
          >{{ props.agents.length }} {{ props.agents.length === 1 ? 'agent' : 'agents' }}</strong
        >
        still {{ props.agents.length === 1 ? 'uses' : 'use' }} the previous
        {{ props.provider }} account.
      </p>
      <p class="cost">Moving ends their background commands.</p>
    </div>
    <button type="button" class="bb-button" data-cy="previous-account-move" @click="emit('move')">
      Move them now
    </button>
  </div>
</template>

<style scoped>
.previous-account {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid var(--waiting);
  border-radius: var(--radius-sm);
  background: var(--waiting-bg);
}
.said {
  flex: 1 1 14rem;
  min-width: 0;
}
p {
  margin: 0;
}
.cost {
  color: var(--muted);
  font-size: var(--type-caption);
}
button {
  flex: none;
}
</style>
