<script setup lang="ts">
import type { ProviderDescriptor } from '@brobot2/shared'
import type { Provider } from '../../../shared/runtime-ipc'
import ProviderMark from './ProviderMark.vue'

/** The providers in a row, one of which the page shows. */
const props = defineProps<{
  tiles: readonly {
    readonly provider: Provider
    readonly name: string
    readonly mark: ProviderDescriptor['capabilities']['mark']
    readonly says: string
    readonly warns: boolean
  }[]
  selected: Provider
}>()
const emit = defineEmits<{ select: [provider: Provider] }>()
</script>

<template>
  <nav class="tiles" aria-label="Providers" data-cy="provider-tiles">
    <button
      v-for="tile in props.tiles"
      :key="tile.provider"
      type="button"
      class="tile"
      :aria-current="tile.provider === props.selected"
      :data-cy="`provider-tile-${tile.provider}`"
      @click="emit('select', tile.provider)"
    >
      <span class="mark"
        ><ProviderMark :provider="tile.provider" :name="tile.name" :mark="tile.mark"
      /></span>
      <strong>{{ tile.name }}</strong>
      <span class="says" :class="{ warns: tile.warns }">{{ tile.says }}</span>
    </button>
  </nav>
</template>

<style scoped>
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: var(--space-4);
}
.tile {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  column-gap: var(--space-4);
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel);
  color: var(--text);
  font: inherit;
  text-align: left;
}
.tile[aria-current='true'] {
  border-color: var(--accent-border);
  background: var(--accent-fill);
}
.mark {
  grid-row: span 2;
  display: grid;
  place-items: center;
}
.mark :deep(.provider-mark) {
  width: var(--icon-lg);
  height: var(--icon-lg);
}
.mark :deep(.provider-mark__letter) {
  background: var(--accent-text);
  color: var(--accent-fill);
}
strong,
.says {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
strong {
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
}
/* Its line is held while the running list is read, so the page below does not move. */
.says {
  min-height: 1lh;
  color: var(--muted);
  font-size: var(--type-caption);
}
.says.warns {
  color: var(--waiting);
}
</style>
