<script setup lang="ts">
import type { ConnectionKindView } from '../../../shared/connection-views'
import type { useProviderAddMenu } from '../composables/useProviderAddMenu'
import { kindMark } from '../lib/connection-kinds'

const props = defineProps<{
  menu: ReturnType<typeof useProviderAddMenu>
  kinds: readonly ConnectionKindView[]
  needsProgram: (kind: ConnectionKindView) => boolean
  disabled?: boolean
  localLater: boolean
}>()
const emit = defineEmits<{ pick: [kind: ConnectionKindView] }>()

function pick(kind: ConnectionKindView): void {
  props.menu.beforePick()
  emit('pick', kind)
}
</script>

<template>
  <li :ref="menu.root" class="add-anchor" @keydown="menu.key" @focusout="menu.left">
    <button
      type="button"
      class="row add"
      data-cy="connection-add"
      aria-haspopup="menu"
      :aria-expanded="menu.open.value"
      :disabled="disabled"
      @click="menu.open.value = !menu.open.value"
    >
      + Add connection
    </button>
    <div v-if="menu.open.value" class="add-menu" role="menu">
      <button
        v-for="kind in kinds"
        :key="kind.id"
        type="button"
        role="menuitem"
        :data-cy="`connection-add-${kindMark(kind)}`"
        :disabled="needsProgram(kind)"
        @click="pick(kind)"
      >
        {{ kind.label }}
      </button>
      <button v-if="localLater" type="button" role="menuitem" disabled>
        Local address · later
      </button>
    </div>
  </li>
</template>

<style scoped>
.add-anchor {
  position: relative;
}
.add-menu {
  position: absolute;
  left: 0;
  top: calc(100% + var(--space-2));
  z-index: 3;
  display: grid;
  min-width: 13rem;
  padding: var(--space-3);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-card);
  background: var(--panel);
  box-shadow: var(--shadow);
}
.add-menu button {
  border: 0;
  background: transparent;
  color: var(--text);
  padding: var(--space-4) var(--space-6);
  text-align: left;
  white-space: nowrap;
}
.add-menu button:disabled {
  color: var(--faint);
}
</style>

<style scoped src="./ProviderConnectionRows.css"></style>
