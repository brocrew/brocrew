<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import { useDrawerOpen } from '../composables/useDrawerOpen'
import { useRowsThatFit } from '../composables/useRowsThatFit'
import type { Provider } from '../../../shared/runtime-ipc'
import type { ModelLists } from '../lib/model-lists'
import ProviderModelsPart from './ProviderModelsPart.vue'
import TitledSheet from './TitledSheet.vue'

/** A connection's models: those there is room for here, and the whole list in a drawer. */
const props = defineProps<{
  provider: Provider
  connectionId: string
  connectionName: string
  ready: boolean
  name: string
  lists: ModelLists
  modelsRefreshing: boolean
}>()

const emit = defineEmits<{ drawer: [open: boolean] }>()
const open = ref(false)
useDrawerOpen(open, (is) => emit('drawer', is))
const held = computed(() => props.lists.held(props.provider, undefined, props.connectionId))
/** The rows to fold; none while there is something to say about the list instead. */
const rows = computed(() =>
  held.value?.state === 'answered' && !held.value.list.notAsked ? held.value.list.models : [],
)
const beyond = useRowsThatFit(useTemplateRef<HTMLElement>('box'), 'li.model', true)
onMounted(() => {
  void props.lists.read(props.provider, undefined, {
    once: true,
    connectionId: props.connectionId,
  })
})
</script>

<template>
  <div v-if="rows.length > 0" ref="box" class="fold" data-cy="provider-models-fold">
    <ProviderModelsPart v-bind="props" brief />
    <button type="button" class="more" data-cy="provider-models-all" @click="open = true">
      {{ beyond > 0 ? `${beyond} more` : '+ Add a model' }}
    </button>
  </div>
  <ProviderModelsPart v-else-if="!open" v-bind="props" class="holding" />
  <!-- Outside the line above, so reading the list again leaves it open with what was typed. -->
  <TitledSheet
    v-if="open"
    drawer
    glyph="M"
    data-cy="provider-models-sheet"
    :title="props.connectionName"
    :subtitle="`${props.name} · models and efforts`"
    @close="open = false"
  >
    <ProviderModelsPart v-bind="props" />
  </TitledSheet>
</template>

<style scoped>
/* No taller than the agents beside it; a row it cannot hold whole is behind "N more". */
.fold {
  display: flow-root;
  height: max(18em, 100vh - 60em);
  font-size: var(--type-caption);
}
/* Before the list is read, the room it will take is held, so reading it moves nothing. */
.holding {
  min-height: max(18em, 100vh - 60em);
  font-size: var(--type-caption);
}
.fold :deep(.models) {
  position: relative;
}
.fold :deep(.model.beyond) {
  position: absolute;
  inset: 0 0 auto;
  visibility: hidden;
}
.fold :deep(.model) {
  grid-template-columns: minmax(8em, 2fr) minmax(0, 3fr);
  padding: var(--space-2) 0;
}
.more {
  margin-top: var(--space-2);
  padding: var(--space-2) 0;
  border: 0;
  background: none;
  color: var(--accent-text);
  font: inherit;
  font-size: var(--type-caption);
}
/* Stacked, the page scrolls, and the list keeps to about three rows. */
@container (max-width: 940px) {
  .fold {
    height: 13em;
  }
  .holding {
    min-height: 13em;
  }
}
</style>
