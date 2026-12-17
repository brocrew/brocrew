<script setup lang="ts">
import type { ProviderVersion } from '../../../shared/runtime-ipc'
import CardSection from './CardSection.vue'
import ProgramNotice from './ProgramNotice.vue'
import ProgramStandingBadge from './ProgramStandingBadge.vue'
import { programFrom } from '../lib/program-from'

/** A provider card's Version part: which program runs, from where, and how it stands. */
const props = defineProps<{
  open: boolean
  bodyId: string
  /** The program's version, `null` before the read lands. */
  version: ProviderVersion | null
  /** The provider is ready or at its limit, so a tested program still shows its word. */
  configured: boolean
}>()

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <CardSection
    class="provider-part"
    data-cy="provider-version"
    :data-open="open"
    heading
    accent
    icon="#i-folder"
    :open="open"
    :body-id="bodyId"
    @toggle="emit('toggle')"
  >
    <template #title>Version</template>
    <template
      v-if="props.version?.program && (props.version.program.standing !== 'tested' || configured)"
      #action
    >
      <ProgramStandingBadge :standing="props.version.program.standing" />
    </template>
    <p v-if="props.version === null" class="line quiet">Reading…</p>
    <template v-else-if="props.version.program">
      <dl v-if="props.version.program.version || props.version.program.from" class="program-facts">
        <div v-if="props.version.program.version">
          <dt>Version</dt>
          <dd>{{ props.version.program.version }}</dd>
        </div>
        <div v-if="props.version.program.from">
          <dt>From</dt>
          <dd>{{ programFrom(props.version.program) }}</dd>
        </div>
      </dl>
      <details v-if="props.version.program.path" class="program-location">
        <summary :title="props.version.program.path">
          Location <code>{{ props.version.program.path }}</code>
        </summary>
        <div class="program-full-path">
          <span>Full path</span>
          <code>{{ props.version.program.path }}</code>
        </div>
      </details>
      <p v-if="props.version.program.tested" class="line quiet program-range">
        Tested with {{ props.version.program.tested.oldest }}–{{
          props.version.program.tested.newest
        }}
      </p>
      <ProgramNotice :program="props.version.program" />
      <!-- The other copies on this computer, which a launch does not run: why updating one of
         them can change nothing here. -->
      <details v-if="props.version.program.others.length > 0" data-cy="provider-version-others">
        <summary>
          {{ props.version.program.others.length }} other
          {{ props.version.program.others.length === 1 ? 'copy' : 'copies' }} found
        </summary>
        <ul class="others">
          <li
            v-for="copy in props.version.program.others"
            :key="copy.path"
            class="line quiet"
            data-cy="provider-version-other"
          >
            {{ copy.said }}
          </li>
        </ul>
      </details>
    </template>
    <p v-else-if="props.version.version === null" class="line warn" data-cy="provider-version-said">
      {{ props.version.reason }}
    </p>
  </CardSection>
</template>

<style scoped src="./ProviderCard.css"></style>
