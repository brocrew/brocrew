<script setup lang="ts">
import { computed } from 'vue'
import type { ProviderVersion } from '../../../shared/runtime-ipc'
import { programFrom } from '../lib/program-from'
import ProgramStandingBadge from './ProgramStandingBadge.vue'

/** A provider's program at a glance, in one line of its card's top band. */
const props = defineProps<{
  /** `null` before the read lands. */
  version: ProviderVersion | null
  /** What its agents use right now. */
  running: string
}>()

const program = computed(() => props.version?.program ?? null)
</script>

<template>
  <div class="band-facts" data-cy="provider-band-facts">
    <span class="version">
      <span>{{ program?.version ?? props.version?.version ?? 'Reading…' }}</span>
      <ProgramStandingBadge v-if="program" :standing="program.standing" />
    </span>
    <span v-if="program && programFrom(program)" class="from">{{ programFrom(program) }}</span>
    <span class="running" :title="props.running">{{ props.running }}</span>
  </div>
</template>

<style scoped>
.band-facts {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--space-8);
  font-size: var(--type-small);
  white-space: nowrap;
}
.version {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-3);
}
.from {
  overflow: hidden;
  color: var(--muted);
  text-overflow: ellipsis;
}
.running {
  overflow: hidden;
  margin-left: auto;
  color: var(--muted);
  text-overflow: ellipsis;
}
@container (max-width: 780px) {
  .from {
    display: none;
  }
}
</style>
