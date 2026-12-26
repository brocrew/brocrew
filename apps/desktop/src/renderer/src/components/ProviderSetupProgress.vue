<script setup lang="ts">
import ErrorDetails from './ErrorDetails.vue'

defineProps<{ progress: string; error: string | null }>()
</script>

<template>
  <div class="native-progress" data-cy="native-setup-progress">
    <p v-if="progress && !error" class="line" role="status" aria-live="polite">{{ progress }}</p>
    <p v-if="error" class="line warn" role="alert" data-cy="native-sign-in-error">
      Sign-in failed. Try again.
    </p>
    <ErrorDetails v-if="error" :detail="error" />
  </div>
</template>

<style scoped>
.native-progress {
  display: grid;
  min-width: 0;
  gap: var(--space-3);
}
.native-progress .line {
  margin: 0;
}
</style>
