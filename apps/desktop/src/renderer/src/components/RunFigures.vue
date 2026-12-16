<script setup lang="ts">
import { computed } from 'vue'
import { NOT_MEASURED, NOT_RUNNING_NOW, type Fact } from '../lib/agent-panel'

/**
 * A conversation's run figures: its model, effort and process memory. The model and effort open
 * the conversation's model picker where it can be changed. A figure that is not known says so.
 */
const props = defineProps<{
  model: Fact<string>
  effort: Fact<string>
  memory: Fact<string>
  /** Where the model and effort came from, added to their titles. */
  from?: { readonly model?: string; readonly effort?: string }
  /** The picker to open, or none where the run cannot be looked at here. A picker that
   * cannot change the run (`canChange: false`) only shows the model, and leaves the effort plain. */
  pick?: {
    readonly panelId: string | undefined
    readonly open: boolean
    readonly canChange?: boolean
    choose(event: MouseEvent, at: 'model' | 'effort'): void
  } | null
  /** The card's words: a missing figure is left out, except a model that can be picked, which
   * offers "Choose model"; memory keeps the card's title; plain figures carry only a title. */
  cardWords?: boolean
  /** The test hook for a figure, by its key. */
  cy?: (key: 'model' | 'effort' | 'memory') => string | undefined
  /** The figures to draw, where a place has room for fewer than all three. */
  only?: readonly ('model' | 'effort' | 'memory')[]
}>()

const FIGURES = [
  ['model', 'Model', '#i-cube'],
  ['effort', 'Reasoning effort', '#i-gauge'],
  ['memory', 'Memory (RAM)', '#i-ram'],
] as const

const figures = computed(() =>
  FIGURES.filter(([key]) => !props.only || props.only.includes(key)).map(([key, label, icon]) => {
    const canChange = props.pick?.canChange !== false
    const fact = props[key]
    const from = key === 'memory' ? undefined : props.from?.[key]
    const choose = key === 'model' && fact.value === null && !!props.pick && props.cardWords
    const hidden = !!props.cardWords && fact.value === null && !choose
    const shown = choose
      ? 'Choose model'
      : (fact.value ??
        (key !== 'memory'
          ? 'not recorded'
          : fact.why === NOT_RUNNING_NOW
            ? 'not running'
            : NOT_MEASURED))
    const title = choose
      ? 'No model named yet'
      : props.cardWords && key === 'memory'
        ? 'Agent process memory; commands excluded'
        : `${label}: ${fact.value === null ? fact.why : `${fact.value}${from ? ` (${from})` : ''}`}`
    return {
      key,
      hidden,
      icon,
      shown,
      missing: fact.value === null && !choose,
      title,
      named: props.cardWords ? undefined : title,
      pickable: key === 'model' ? !!props.pick : key === 'effort' && !!props.pick && canChange,
      ask: choose
        ? canChange
          ? 'Choose a model'
          : 'View models'
        : `${canChange ? 'Change' : 'View'} ${key}, now ${shown}`,
    }
  }),
)
</script>

<template>
  <template v-for="figure in figures" :key="figure.key">
    <button
      v-if="!figure.hidden && figure.pickable"
      type="button"
      class="run-figure"
      :class="[figure.key, { missing: figure.missing }]"
      :popovertarget="pick!.panelId"
      aria-haspopup="dialog"
      :aria-expanded="pick!.open"
      :title="figure.title"
      :aria-label="figure.ask"
      :data-cy="cy?.(figure.key)"
      @click="(event: MouseEvent) => pick!.choose(event, figure.key as 'model' | 'effort')"
    >
      <svg class="icon" aria-hidden="true"><use :href="figure.icon" /></svg
      ><span class="run-figure-value">{{ figure.shown }}</span>
    </button>
    <span
      v-else-if="!figure.hidden"
      class="run-figure"
      :class="[figure.key, { missing: figure.missing }]"
      :title="figure.title"
      :aria-label="figure.named"
      :data-cy="cy?.(figure.key)"
      ><svg class="icon" aria-hidden="true"><use :href="figure.icon" /></svg
      ><span class="run-figure-value">{{ figure.shown }}</span></span
    >
    <slot v-if="figure.key === 'effort'" name="after-effort" />
  </template>
  <slot />
</template>

<style scoped src="../styles/run-figure.css"></style>
