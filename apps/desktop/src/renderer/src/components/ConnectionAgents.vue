<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import { useDrawerOpen } from '../composables/useDrawerOpen'
import { useRowsThatFit } from '../composables/useRowsThatFit'
import { useWhoCalledWhom, type RunningConversation } from '../composables/useWhoCalledWhom'
import AgentRows from './AgentRows.vue'
import ProviderDrawer from './ProviderDrawer.vue'

/** A connection's running agents: those there is room for here, and all of them in a drawer. */
const props = defineProps<{
  /** Absent until the running list is read: the room is held, and nothing is said. */
  agents?: readonly RunningConversation[] | undefined
  connectionName: string
  providerName: string
}>()

const emit = defineEmits<{ drawer: [open: boolean] }>()
const beyond = useRowsThatFit(useTemplateRef<HTMLElement>('box'), 'button.row')
const all = ref(false)
useDrawerOpen(all, (open) => emit('drawer', open))
const cast = useWhoCalledWhom()
const open = (conversation: string): void => cast.goTo.value?.(conversation)
</script>

<template>
  <!-- A height set by the window alone, so what follows stays put as agents come and go. -->
  <div ref="box" class="shown">
    <AgentRows
      v-if="props.agents"
      :agents="props.agents"
      heading="Agent"
      none="No agents running"
      @open="open"
    />
    <button
      v-if="beyond > 0"
      type="button"
      class="more"
      data-cy="connection-more-agents"
      @click="all = true"
    >
      {{ beyond }} more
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
/* Taller windows give it their extra height; a row it cannot hold whole is behind "N more". */
.shown {
  display: flow-root;
  height: max(22em, 100vh - 53em);
  font-size: var(--type-caption);
}
:deep(.working) {
  position: relative;
}
:deep(.row.beyond) {
  position: absolute;
  inset: 0 0 auto;
  visibility: hidden;
}
:deep(.none) {
  margin: 0;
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
/* Stacked, more stands above the agents, so less of a tall window is left for them. */
@container (max-width: 940px) {
  .shown {
    height: max(22em, 100vh - 70em);
  }
}
.more {
  margin-top: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border: 0;
  background: none;
  color: var(--accent-text);
  font: inherit;
  font-size: var(--type-caption);
}
</style>
