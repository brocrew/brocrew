<script setup lang="ts">
import { useId } from 'vue'
import { useUsageCells } from '../composables/useUsageCells'
import { useClientProviders } from '../client-provider/injection'
import { useProviderConnections } from '../composables/useProviderConnections'
import { useProviderNames } from '../composables/useProviderNames'
import { providerNamesIn } from '../lib/front-door-words'
import UsageCards from './UsageCards.vue'

const client = useClientProviders()
const nameOfProvider = useProviderNames(client)
const connections = useProviderConnections()
const { cells, line, description } = useUsageCells(
  () => providerNamesIn(nameOfProvider),
  () => connections.value,
)
const cardsId = `title-usage-${useId()}`
</script>

<template>
  <button
    type="button"
    class="title-usage"
    data-cy="app-usage"
    :popovertarget="cardsId"
    aria-haspopup="dialog"
    :aria-label="description"
    :title="description"
    :style="{ anchorName: `--${cardsId}` }"
  >
    <span class="title-usage-key">
      Usage
      <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
    </span>
    <span class="title-usage-words" data-cy="app-usage-line">{{ line }}</span>
  </button>
  <div
    :id="cardsId"
    class="title-usage-cards"
    popover="auto"
    role="dialog"
    aria-label="Usage and agents"
    data-cy="app-usage-cards"
    data-chat-theme="light"
    :style="{ positionAnchor: `--${cardsId}` }"
  >
    <UsageCards :cells="cells" />
  </div>
</template>

<style scoped>
.title-usage {
  display: flex;
  overflow: hidden;
  min-width: 0;
  max-width: 100%;
  height: 22px;
  align-items: center;
  gap: var(--space-4);
  padding: 0 var(--space-1);
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--titlebar-ink, var(--chrome-text));
  font: var(--fw-medium) var(--type-caption) / 1 var(--font-sans);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  -webkit-app-region: no-drag;
}

.title-usage-key {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
}

.title-usage-key .icon {
  width: var(--icon-sm);
  height: var(--icon-sm);
  transform: rotate(90deg);
}

.title-usage-words {
  overflow: hidden;
  text-overflow: ellipsis;
}

.title-usage:hover {
  border-color: var(--line-strong);
  background: var(--wash-4);
}

/* Under the line, as wide as the cards want and never wider than the window. */
.title-usage-cards {
  position: fixed;
  width: min(900px, calc(100vw - 2rem));
  padding: var(--space-6);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius);
  margin: 0;
  background: var(--panel);
  box-shadow: var(--shadow-menu);
  color: var(--text);
  inset: auto;
  position-area: block-end span-inline-end;
  position-try-fallbacks: flip-inline;
  -webkit-app-region: no-drag;
}
</style>
