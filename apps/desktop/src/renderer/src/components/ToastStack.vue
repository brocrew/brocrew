<script setup lang="ts">
import { computed } from 'vue'
import { useOverlays } from '../lib/overlay-store'

/**
 * What just happened, bottom-right, briefly.
 *
 * In Slice 2 almost everything it says is what did NOT happen — a confirm that is not wired says
 * so here. That is the point: the alternative to an honest toast is a button that looks like it
 * worked.
 */
const props = defineProps<{ notice?: string | null }>()
const overlays = useOverlays()
const toasts = computed(() =>
  props.notice
    ? [...overlays.toasts.value, { id: null, text: props.notice, title: undefined }]
    : overlays.toasts.value,
)
</script>

<template>
  <!-- Notices use paper colors even when the frame uses chrome colors. -->
  <div class="toast-stack" data-cy="toast-stack" data-chat-theme="light">
    <component
      v-for="toast in toasts"
      :is="toast.id === null ? 'div' : 'button'"
      :key="toast.id ?? 'frame-notice'"
      class="toast"
      :type="toast.id === null ? undefined : 'button'"
      :title="toast.title"
      data-cy="toast"
      @click="toast.id !== null && overlays.dismiss(toast.id)"
    >
      <!-- `#i-info`, not the `i-help` that was never in the sprite and painted nothing (089). A
           toast states what just happened — or, here, what deliberately did not — which is the `i`
           rather than a question mark. (Written without its `#` on purpose: the sprite test reads
           prose and markup alike, and it is right to.) -->
      <svg class="icon"><use href="#i-info" /></svg>
      <span>{{ toast.text }}</span>
    </component>
  </div>
</template>

<style scoped>
.toast-stack {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  /* Same as the two carriers above (346). The chip below declares `--text-soft` for itself, so this
     changes no pixel today — it is here so a toast that adds an element cannot inherit the chrome's
     near-white onto paper. */
  color: var(--text);
  gap: var(--space-4);
}

.toast {
  flex-shrink: 0;
  display: grid;
  min-height: 46px;
  align-items: center;
  padding: var(--space-5) var(--space-6);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-toast);
  background: var(--toast-bg);
  box-shadow: var(--toast-shadow);
  color: var(--text-soft);
  font-size: var(--type-caption);
  gap: var(--space-4);
  grid-template-columns: 18px minmax(0, 1fr);
  overflow-wrap: anywhere;
  line-height: 1.4;
  text-align: left;
}

button.toast {
  pointer-events: auto;
}

.icon {
  width: 15px;
  height: 15px;
  color: var(--faint);
}
</style>
