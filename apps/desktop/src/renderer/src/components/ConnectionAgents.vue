<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import { useDrawerOpen } from '../composables/useDrawerOpen'
import { useRowsThatFit } from '../composables/useRowsThatFit'
import { useWhoCalledWhom, type RunningConversation } from '../composables/useWhoCalledWhom'
import AgentRows from './AgentRows.vue'
import TitledSheet from './TitledSheet.vue'

/** A connection's running agents: those there is room for here, and all of them in a drawer. */
const props = defineProps<{
  /** Absent until the running list is read: the room is held, and nothing is said. */
  agents?: readonly RunningConversation[] | undefined
  connectionName: string
  providerName: string
  onThePreviousAccount?: ReadonlySet<string> | undefined
}>()

const emit = defineEmits<{ drawer: [open: boolean] }>()
const beyond = useRowsThatFit(useTemplateRef<HTMLElement>('box'), 'button.row')
const all = ref(false)
useDrawerOpen(all, (open) => emit('drawer', open))
const cast = useWhoCalledWhom()
const open = (conversation: string): void => void cast.goTo.value?.(conversation)
</script>

<template>
  <!-- A height set by the window alone, so what follows stays put as agents come and go. -->
  <div ref="box" class="shown">
    <AgentRows
      v-if="props.agents"
      :agents="props.agents"
      :on-the-previous-account="props.onThePreviousAccount"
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
  <TitledSheet
    v-if="all && props.agents"
    drawer
    glyph="A"
    data-cy="connection-agents-drawer"
    :title="props.connectionName"
    :subtitle="`${props.providerName} · agents`"
    @close="all = false"
  >
    <AgentRows
      :agents="props.agents"
      :on-the-previous-account="props.onThePreviousAccount"
      heading="Agent"
      none="No agents running"
      @open="open"
    />
  </TitledSheet>
</template>

<style scoped>
/* Taller windows give it their extra height; a row it cannot hold whole is behind "N more". */
.shown {
  display: flow-root;
  flex: 1 1 0;
  min-height: 0;
  font-size: var(--type-caption);
}
/* One column: each row makes its own below, and theirs would widen these to the longest row. */
:deep(.working) {
  position: relative;
  grid-template-columns: minmax(0, 1fr);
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
