<script setup lang="ts">
import type { AgentState as OneState } from '../../../shared/agent-state-contracts'

import type { ProviderLimitDisplay } from '../lib/provider-limit-status'
import { computed } from 'vue'

import { plateWord, priorityDotToken, standingOf, type AgentFacets } from '../lib/agent-state'
import AgentState from './AgentState.vue'
import ProviderLimitHistory from './ProviderLimitHistory.vue'

/**
 * Drawn at one fixed size whatever the panel holds, so the plate does not resize as items arrive.
 */
const props = defineProps<{
  facets: AgentFacets
  providerLimit?: ProviderLimitDisplay | null
  who?: string
  /** The profile slug the conversation ran under; `who` is the display name derived from it. */
  profile?: string | null
  state?: OneState
  /** A typed wait its holder is in, said in place of an idle word. */
  wait?: string
}>()

/** Off the SIZES scale on purpose: a size for this block alone, about 20% under `hero`. */
const PLATE = 77

const name = computed(() => props.who ?? 'agent')

const subtitle = computed(() => {
  const word = plateWord(props.facets, props.state)
  return (
    props.providerLimit?.word ?? (standingOf(props.facets) === 'idle' ? (props.wait ?? word) : word)
  )
})

const dot = computed(() => priorityDotToken(props.facets))
</script>

<template>
  <!-- Place the plate left of the name, profile, state, place and optional slotted content such as latest words. `AgentState` draws only the plate; this block owns the adjacent text. -->
  <!-- ⚑ **The whole name on the block's own title** — the name clips at its width, and an agent
       card draws a spawned agent's longer name here too. -->
  <div class="session-bot" data-cy="session-bot" :title="name">
    <!-- ⚑ the plate, and whatever the card puts under it (v3's workspace dock). -->
    <!-- ⚠️ A span, never a div: the plate block holds no div (`session-panel.render.test.ts`). -->
    <span class="bot-rail">
      <AgentState v-bind="props.facets" :size="PLATE" :label="name" :state="props.state" />
      <slot name="rail" />
    </span>
    <div class="bot-copy">
      <div class="bot-head">
        <span class="bot-name" data-cy="session-bot-name">{{ name }}</span>
        <span
          v-if="props.profile"
          class="bot-profile"
          :title="props.profile"
          data-cy="session-bot-profile"
          >{{ props.profile }}</span
        >
        <!-- Whatever the card puts at the row's end: the agent panel's approval mode. -->
        <slot name="head" />
      </div>
      <p class="bot-state">
        <span class="bot-dot" :style="{ '--_c': `var(${dot})` }" aria-hidden="true"></span>
        <span
          class="bot-word"
          data-cy="session-bot-word"
          :title="props.providerLimit?.detail"
          :aria-description="props.providerLimit?.detail"
          :tabindex="props.providerLimit ? 0 : undefined"
          >{{ subtitle }}</span
        >
      </p>
      <ProviderLimitHistory :history="props.providerLimit?.history" />
      <slot />
    </div>
  </div>
</template>

<style scoped>
/*
 * Keep the plate beside a column of words in a fixed header. `flex: 0 0 auto` prevents growth and shrinkage; the list scrolls below because the header is outside `.panel-body`.
 */
.session-bot {
  display: grid;
  flex: 0 0 auto;
  align-items: start;
  padding: var(--space-7) var(--space-6) var(--space-5);
  column-gap: var(--space-6);
  grid-template-columns: auto minmax(0, 1fr);
}

.bot-rail {
  display: grid;
  justify-items: center;
  gap: var(--space-3);
}

.bot-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding-top: var(--space-3);
  gap: var(--space-2);
}

.bot-head {
  display: flex;
  min-width: 0;
  align-items: center;
  margin: 0;
  gap: var(--space-4);
}

.bot-name {
  overflow: hidden;
  min-width: 0;
  flex: 0 1 auto;
  color: var(--text);
  font-size: var(--type-title);
  font-weight: var(--fw-bold);
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ⚑ **The profile, in a pill beside the name** — the app's accent pill, as every other pill.
   ⚑ **The name gives way LAST**: the profile shrinks so much faster that the name's own share
   rounds to nothing. At a thousand times it was 0.06px, and that alone cut "BroBot" to "BroB…". */
.bot-profile {
  overflow: hidden;
  min-width: 0;
  flex: 0 100000 auto;
  padding: 1px var(--space-4);
  border: var(--border-width) solid var(--accent-pill-border);
  border-radius: var(--radius-pill);
  background: var(--accent-pill-bg);
  color: var(--accent-text-soft);
  font-size: var(--type-caption);
  font-weight: var(--fw-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bot-state {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  margin: 0;
  font-size: var(--type-small);
  gap: var(--space-1) var(--space-3);
}

.bot-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--_c);
}

.bot-word {
  color: var(--text-soft);
  font-weight: var(--fw-medium);
}
</style>
