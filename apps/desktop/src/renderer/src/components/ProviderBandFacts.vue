<script setup lang="ts">
import { computed } from 'vue'
import type { ProviderVersion } from '../../../shared/runtime-ipc'
import { A_STANDING_IN_A_WORD, A_STANDING_WARNS } from '../../../shared/runtime-ipc'
import { programFrom } from '../lib/program-from'

/** A provider's program at a glance, in its card's top band. */
const props = defineProps<{
  /** `null` before the read lands. */
  version: ProviderVersion | null
  /** What its agents use right now, in one line. */
  running: string
}>()

const program = computed(() => props.version?.program ?? null)
</script>

<template>
  <dl class="band-facts" data-cy="provider-band-facts">
    <div>
      <dt>Version</dt>
      <dd>
        <span>{{ program?.version ?? props.version?.version ?? 'Reading…' }}</span>
        <span
          v-if="program"
          class="bb-chip bb-chip--pill"
          :class="A_STANDING_WARNS[program.standing] ? 'bb-chip--waiting' : 'bb-chip--success'"
        >
          {{ A_STANDING_IN_A_WORD[program.standing] }}
        </span>
      </dd>
    </div>
    <div v-if="program && programFrom(program)">
      <dt>Installed from</dt>
      <dd>{{ programFrom(program) }}</dd>
    </div>
    <div v-if="program?.path">
      <dt>Location</dt>
      <dd class="path" :title="program.path">{{ program.path }}</dd>
    </div>
    <div>
      <dt>Running now</dt>
      <dd>{{ props.running }}</dd>
    </div>
  </dl>
</template>

<style scoped>
.band-facts {
  display: grid;
  grid-template-columns: 1.35fr 1fr 1fr 1fr;
  gap: var(--space-4) var(--space-8);
  min-width: 0;
  margin: 0;
}
.band-facts div {
  min-width: 0;
}
dt {
  color: var(--faint);
  font-size: var(--type-caption);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}
dd {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  margin: var(--space-1) 0 0;
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}
.path {
  display: block;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}
@container (max-width: 780px) {
  .band-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
