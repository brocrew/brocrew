<script setup lang="ts">
/** While a profile's provider is read for a sheet: the wait, or why it failed and a retry. */
defineProps<{ loading: boolean; error: string | null }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="loading || error" role="status" data-cy="overlay-provider-status">
    <p v-if="loading">Reading launch choices…</p>
    <template v-else>
      <p>{{ error }}</p>
      <button type="button" data-cy="overlay-provider-retry" @click="$emit('retry')">
        Try again
      </button>
    </template>
    <slot />
  </div>
</template>
