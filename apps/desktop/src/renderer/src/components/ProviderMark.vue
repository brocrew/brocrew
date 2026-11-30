<script setup lang="ts">
import type { Provider, ProviderCapabilities } from '../../../shared/runtime-ipc'

/** Draws the mark a provider supplies: the first letter of its name, or its own picture. */
defineProps<{
  provider: Provider | string
  name?: string
  mark?: ProviderCapabilities['mark'] | null
  size?: 'card' | 'setup'
}>()
</script>

<template>
  <span
    class="provider-mark"
    :class="{ 'provider-mark--setup': size === 'setup' }"
    :data-provider-mark="provider"
    aria-hidden="true"
  >
    <span v-if="mark?.kind === 'letter'" class="provider-mark__letter">{{
      (name ?? provider).slice(0, 1).toUpperCase()
    }}</span>
    <template v-else-if="mark?.kind === 'picture'">
      <img class="provider-mark__on-light" :src="mark.onLight" alt="" />
      <img class="provider-mark__on-dark" :src="mark.onDark" alt="" />
    </template>
  </span>
</template>

<style scoped>
.provider-mark {
  display: grid;
  width: var(--icon-display);
  height: var(--icon-display);
  flex: none;
  place-items: center;
}
.provider-mark--setup {
  width: var(--icon-lg);
  height: var(--icon-lg);
}
.provider-mark__letter {
  display: grid;
  width: 100%;
  height: 100%;
  place-items: center;
  border-radius: var(--radius-seg-tight);
  background: var(--accent);
  color: var(--accent-ink);
  font-size: var(--type-small);
  font-weight: var(--fw-bold);
  line-height: 1;
}
.provider-mark--setup .provider-mark__letter {
  font-size: var(--type-base);
}
.provider-mark img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.provider-mark__on-light {
  display: none;
}
.provider-mark__on-dark {
  display: block;
}
:global([data-chat-theme='light'] .provider-mark__on-light),
:global([data-on-white] .provider-mark__on-light) {
  display: block;
}
:global([data-chat-theme='light'] .provider-mark__on-dark),
:global([data-on-white] .provider-mark__on-dark) {
  display: none;
}
:global(:root[data-content-scheme='dark'] .provider-mark__on-light) {
  display: none;
}
:global(:root[data-content-scheme='dark'] .provider-mark__on-dark) {
  display: block;
}
</style>
