<script setup lang="ts">
import { agentName, type AgentIdentities } from '../../../shared/runtime-ipc'
import type { providersNotChosenIn } from '../lib/agent-store'
import { aProviderNotChosenSays } from '../lib/front-door-words'

defineProps<{
  agent: ReturnType<typeof providersNotChosenIn>[number]
  identities: AgentIdentities | null
}>()
const emit = defineEmits<{ open: [slug: string] }>()
</script>

<template>
  <div class="provider-not-chosen" :data-cy="`waiting-provider-not-chosen-${agent.slug}`">
    <p class="usage-says">
      {{
        aProviderNotChosenSays(
          agentName(agent.slug, identities?.identities ?? null),
          agent.startedOn,
        )
      }}
    </p>
    <button
      type="button"
      class="bb-button usage-door"
      :data-cy="`waiting-provider-choose-${agent.slug}`"
      @click="emit('open', agent.slug)"
    >
      Choose its provider
    </button>
  </div>
</template>

<style scoped>
.provider-not-chosen {
  min-width: 0;
  padding: var(--card-padding) var(--space-9);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
  box-shadow: var(--shadow-card);
  display: flex;
  align-items: center;
  gap: var(--space-6);
}

.usage-says {
  flex: 1;
  margin: 0;
  color: var(--text);
  font-size: var(--type-reading);
  font-weight: var(--fw-semibold);
}

.usage-door.bb-button {
  padding: 0 var(--space-7);
  color: var(--text);
  font-size: var(--type-body);
  font-weight: var(--fw-medium);
  line-height: inherit;
  box-shadow: none;
}

.usage-door:hover {
  border-color: var(--accent-border);
}
</style>
