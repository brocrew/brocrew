<script setup lang="ts">
import { computed } from 'vue'
import type { ProviderResources } from '../../../shared/runtime-ipc'
import { fullTime } from '../lib/clock'
import { resourcesSays as resourcesSaid } from '../lib/provider-card-says'
import ProviderPartHead from './ProviderPartHead.vue'

/** A provider card's Running now part: its running agents, their memory and CPU, on one line. */
const props = defineProps<{
  open: boolean
  bodyId: string
  /** What its agents use right now, `null` before the first sample. */
  resources: ProviderResources | null
  /** The screen stopped sampling: the window is not in front. */
  resourcesPaused: boolean
  /** Why the last sample failed, or `null`. */
  resourcesError: string | null
}>()

const emit = defineEmits<{ toggle: [] }>()

const resourcesSays = computed(() =>
  resourcesSaid(props.resources, props.resourcesPaused, props.resourcesError),
)
const resourcesTitle = computed(() =>
  props.resources === null
    ? undefined
    : `Measured ${fullTime(props.resources.at)}. 100% CPU is one full core.`,
)
</script>

<template>
  <section class="part" data-cy="provider-resources" :data-open="open">
    <ProviderPartHead
      icon="#i-spark"
      title="Running now"
      :open="open"
      :controls="bodyId"
      @toggle="emit('toggle')"
    />
    <div v-show="open" :id="bodyId" class="part-body">
      <p
        class="line"
        :class="{ warn: resourcesSays.tone === 'warn' }"
        :title="resourcesTitle"
        data-cy="provider-resources-says"
      >
        {{ resourcesSays.text }}
        <span v-if="props.resourcesPaused && props.resources !== null" class="quiet">
          · paused while BroCrew isn’t in front</span
        >
      </p>
    </div>
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
