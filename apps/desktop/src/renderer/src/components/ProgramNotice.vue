<script setup lang="ts">
import type { ProviderProgram } from '../../../shared/runtime-ipc'
import { A_STANDING_WARNS } from '../../../shared/runtime-ipc'

/**
 * What a provider's program says about itself where it warns or needs something: its words, an
 * update a person made, and the way to the fix. The Providers card's Version part and the
 * New conversation form both show it.
 */
const props = defineProps<{ program: ProviderProgram }>()
</script>

<template>
  <div
    class="bb-notice program-next"
    :class="{ 'bb-notice--waiting': A_STANDING_WARNS[props.program.standing] }"
  >
    <p
      class="line"
      :class="{ warn: A_STANDING_WARNS[props.program.standing] }"
      data-cy="provider-version-said"
      :data-standing="props.program.standing"
    >
      {{ props.program.said }}
    </p>
    <!-- An update a person made, seen to land: said until the next one. -->
    <p
      v-if="props.program.updatedFrom !== null && props.program.version"
      class="line"
      data-cy="provider-version-updated"
      role="status"
    >
      Updated to {{ props.program.version }}, from
      {{ props.program.updatedFrom }}.
    </p>
    <a
      v-if="props.program.help"
      class="bb-button"
      :class="{ 'bb-button--primary': props.program.standing === 'missing' }"
      :href="props.program.help.url"
      target="_blank"
      rel="noopener"
      data-cy="provider-version-help"
    >
      {{ props.program.help.label }}
    </a>
  </div>
</template>

<style scoped src="./ProviderCard.css"></style>
