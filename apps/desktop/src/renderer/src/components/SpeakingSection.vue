<script setup lang="ts">
import { computed, useId } from 'vue'
import { useClientApi } from '../client-provider/injection'
import { useSpeakingChoice } from '../composables/useSpeechChoice'
import { platformHere } from '../lib/this-computer'

/** Who speaks, for reading aloud and for agents. A plugin says itself what happens to texts. */
const { state, choose } = useSpeakingChoice(useClientApi().desktop.speaking)
const onAMac = /mac/i.test(platformHere())
const own = {
  id: null,
  name: onAMac ? 'This Mac' : 'This PC',
  note: `${onAMac ? 'Your Mac’s' : 'Windows’'} own voice, for Read aloud only. Agents can’t speak.`,
}
const choices = computed(() => {
  const { chosen, plugins } = state.value
  return [own, ...(plugins ?? (chosen ? [chosen] : []))]
})
const inUse = (id: string | null): boolean =>
  state.value.decided && id === (state.value.chosen?.id ?? null)
const group = useId()
</script>

<template>
  <!-- Without a plugin that speaks there is nothing to choose. -->
  <p v-if="choices.length === 1" class="alone" data-cy="speaking-alone">In use: {{ own.name }}.</p>
  <section v-else data-cy="speaking">
    <div class="bb-setting-copy" role="radiogroup" :aria-labelledby="`${group}-title`">
      <h2 :id="`${group}-title`">Who reads aloud</h2>
      <p>
        For Read aloud, and for agents that speak to you.
        <template v-if="!state.decided">Nothing chosen yet.</template>
      </p>
      <label v-for="one in choices" :key="one.id ?? ''" class="who">
        <input
          type="radio"
          :name="group"
          :checked="inUse(one.id)"
          :data-cy="`speaking-choose-${one.id ?? 'own'}`"
          @change="choose(one.id)"
        />
        <span>{{ one.name }}</span>
        <small>{{ one.note }}</small>
      </label>
    </div>
  </section>
</template>

<style scoped>
.alone {
  margin: 0;
}
.who {
  display: grid;
  margin-top: var(--space-4);
  gap: 0 var(--space-4);
  grid-template-columns: auto 1fr;
}
.who small {
  color: var(--muted);
  font-size: var(--type-small);
  grid-column: 2;
}
</style>
