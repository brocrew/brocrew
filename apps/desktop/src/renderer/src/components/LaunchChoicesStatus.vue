<script setup lang="ts">
/** While launch choices are read: the wait, or why it failed and a retry. */
defineProps<{ loading: boolean; error: string | null; loadingParagraph?: boolean }>()
defineEmits<{ retry: [] }>()

const READING = 'Reading launch choices…'
</script>

<template>
  <p v-if="loading && loadingParagraph" role="status" data-cy="overlay-provider-status">
    {{ READING }}
  </p>
  <div v-else-if="loading || error" role="status" data-cy="overlay-provider-status">
    <p v-if="loading">{{ READING }}</p>
    <template v-else>
      <p>{{ error }}</p>
      <button type="button" data-cy="overlay-provider-retry" @click="$emit('retry')">
        Try again
      </button>
    </template>
    <slot />
  </div>
</template>
