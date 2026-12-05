<script setup lang="ts">
/** What is said about the provider's usage limit: a warning or an unread reading, and a stop. */
defineProps<{
  /** The warning or reading line, `null` when there is nothing to say. */
  usage: { readonly text: string; readonly title: string | null; readonly warn: boolean } | null
  atItsLimit: string | null
  limitTitle?: string
}>()
</script>

<template>
  <p
    v-if="usage"
    class="line"
    :class="{ warn: usage.warn }"
    :title="usage.title ?? undefined"
    data-cy="provider-usage-overview"
  >
    {{ usage.text }}
  </p>
  <p
    v-if="atItsLimit"
    class="at-limit"
    role="status"
    :title="limitTitle"
    data-cy="provider-at-limit"
  >
    <svg class="icon" aria-hidden="true"><use href="#i-clock" /></svg>
    {{ atItsLimit }}
  </p>
</template>

<style scoped src="./ProviderCard.css"></style>
