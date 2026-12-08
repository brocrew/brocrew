<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useDrawerOpen } from '../composables/useDrawerOpen'
import type { CapabilityStatus, Provider } from '../../../shared/runtime-ipc'
import { modelsStartOn } from '../lib/provider-card-says'
import type { ModelLists } from '../lib/model-lists'
import ProviderDrawer from './ProviderDrawer.vue'
import ProviderModelsPart from './ProviderModelsPart.vue'

/** A connection's models in one line, with the whole list over the page. */
const props = defineProps<{
  provider: Provider
  connectionId: string
  connectionName: string
  ready: boolean
  name: string
  lists: ModelLists
  signIn: CapabilityStatus
  reprovision: CapabilityStatus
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
const startsOn = computed(() =>
  modelsStartOn(props.lists, props.provider, props.connectionId, props.name),
)
onMounted(() => {
  void props.lists.read(props.provider, undefined, {
    once: true,
    connectionId: props.connectionId,
  })
})
</script>

<template>
  <section v-if="rows.length > 0" class="fold" data-cy="provider-models-fold">
    <h3>Models and efforts</h3>
    <p>{{ rows.length }} {{ rows.length === 1 ? 'model' : 'models' }} · starts on {{ startsOn }}</p>
    <button type="button" class="see-all" data-cy="provider-models-all" @click="open = true">
      See all {{ rows.length }} models
    </button>
  </section>
  <ProviderModelsPart v-else-if="!open" v-bind="props" />
  <!-- Outside the line above, so reading the list again leaves it open with what was typed. -->
  <ProviderDrawer
    v-if="open"
    glyph="M"
    data-cy="provider-models-sheet"
    :title="props.connectionName"
    :subtitle="`${props.name} · models and efforts`"
    @close="open = false"
  >
    <ProviderModelsPart v-bind="props" />
  </ProviderDrawer>
</template>

<style scoped>
.fold {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
h3 {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}
p {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}
.see-all {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-text);
  font: inherit;
  font-size: var(--type-small);
}
</style>
