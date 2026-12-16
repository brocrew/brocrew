<script setup lang="ts">
/** While launch choices are read: the wait, or why it failed and a retry. */
defineProps<{ loading: boolean; error: string | null; loadingParagraph?: boolean }>()
defineEmits<{ retry: [] }>()

const READING = 'Reading launch choices…'
</script>

<template>
  <component
    :is="loading && loadingParagraph ? 'p' : 'div'"
    v-if="loading || error"
    role="status"
    data-cy="overlay-provider-status"
  >
    <template v-if="loading && loadingParagraph">{{ READING }}</template>
    <p v-else-if="loading">{{ READING }}</p>
    <template v-else>
      <p>{{ error }}</p>
      <button type="button" data-cy="overlay-provider-retry" @click="$emit('retry')">
        Try again
      </button>
    </template>
    <slot />
  </component>
</template>
