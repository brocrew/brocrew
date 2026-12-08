<script setup lang="ts">
import { ref } from 'vue'
import { useDrawerOpen } from '../composables/useDrawerOpen'
import { useWhoCalledWhom, type RunningConversation } from '../composables/useWhoCalledWhom'
import AgentRows from './AgentRows.vue'
import ProviderDrawer from './ProviderDrawer.vue'

/** A connection's running agents: the first few here, and all of them in a drawer. */
const props = defineProps<{
  /** Absent until the running list is read: the room is held, and nothing is said. */
  agents?: readonly RunningConversation[] | undefined
  connectionName: string
  providerName: string
}>()

const emit = defineEmits<{ drawer: [open: boolean] }>()
const SHOWN = 3
const all = ref(false)
useDrawerOpen(all, (open) => emit('drawer', open))
const cast = useWhoCalledWhom()
const open = (conversation: string): void => cast.goTo.value?.(conversation)
</script>

<template>
  <!-- Room for three rows, so what follows stays put; nothing here scrolls or is cut. -->
  <div class="shown">
    <AgentRows
      v-if="props.agents"
      :agents="props.agents"
      :limit="SHOWN"
      heading="Agent"
      none="No agents running"
      @open="open"
    />
  </div>
  <div class="after">
    <button
      v-if="props.agents && props.agents.length > SHOWN"
      type="button"
      class="more"
      data-cy="connection-more-agents"
      @click="all = true"
    >
      {{ props.agents.length - SHOWN }} more
    </button>
  </div>
  <ProviderDrawer
    v-if="all && props.agents"
    glyph="A"
    data-cy="connection-agents-drawer"
    :title="props.connectionName"
    :subtitle="`${props.providerName} · agents`"
    @close="all = false"
  >
    <AgentRows :agents="props.agents" heading="Agent" none="No agents running" @open="open" />
  </ProviderDrawer>
</template>

<style scoped>
/* A heading and three rows of up to three lines; only longer words take more. */
.shown {
  display: flow-root;
  min-height: 19em;
  font-size: var(--type-caption);
}
:deep(.none) {
  margin: 0;
}
.after {
  height: 2.5em;
  margin-top: var(--space-3);
  font-size: var(--type-caption);
}
/* The page's column is narrower than its words in the panel's even shares. */
:deep(.row) {
  grid-template-columns: minmax(0, 5fr) minmax(0, 2fr) 4em 4.5em;
  white-space: nowrap;
  overflow: hidden;
}
:deep(.row > *) {
  overflow: hidden;
  text-overflow: ellipsis;
}
/* The name, its label and its state read as one line, and wrap where they must. */
:deep(.row > .who) {
  white-space: normal;
  overflow-wrap: anywhere;
}
.more {
  padding: var(--space-2) var(--space-3);
  border: 0;
  background: none;
  color: var(--accent-text);
  font: inherit;
  font-size: var(--type-caption);
}
</style>
