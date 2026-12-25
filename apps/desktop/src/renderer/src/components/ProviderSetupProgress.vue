<script setup lang="ts">
import type { ProviderSetupState } from '../../../shared/provider-setup'
import CopyButton from './CopyButton.vue'
import ErrorDetails from './ErrorDetails.vue'

defineProps<{
  state: ProviderSetupState | null
  error: string | null
  /** The button beside it that looks whether the person is signed in by now, where there is one. */
  check?: 'Check' | 'Check again'
}>()
</script>

<template>
  <div class="native-progress" data-cy="native-setup-progress">
    <div v-if="check && state?.withoutBrowser && !error" class="without-browser">
      <p class="line" role="status">
        Browser didn't open? Run this in {{ state.withoutBrowser.shell }}, then press {{ check }}.
      </p>
      <code data-cy="setup-command">{{ state.withoutBrowser.command }}</code>
      <CopyButton
        :text="state.withoutBrowser.command"
        label="Copy command"
        copied="Copied."
        refused="Could not copy. Select the command and copy it yourself."
        class="bb-button"
        data-cy="setup-copy"
      />
    </div>
    <p v-else-if="state?.progress && !error" class="line" role="status" aria-live="polite">
      {{ state.progress }}
    </p>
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
.without-browser {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-4);
}
.without-browser code {
  overflow-wrap: anywhere;
}
</style>
