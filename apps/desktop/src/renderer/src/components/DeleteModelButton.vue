<!-- The × that deletes a model the person added by hand, in the model picker and on the provider card. -->
<script setup lang="ts">
defineProps<{ model: string; providerName: string }>()
</script>

<template>
  <button
    type="button"
    class="delete-model"
    :aria-label="`Delete ${model} from your ${providerName} models`"
  >
    <svg class="icon" aria-hidden="true"><use href="#i-x" /></svg>
  </button>
</template>

<style scoped>
.delete-model {
  display: grid;
  place-items: center;
  padding: var(--space-2);
  border: none;
  background: none;
  color: var(--muted);
  cursor: pointer;
}

.icon {
  width: var(--icon-sm);
  height: var(--icon-sm);
}
</style>
