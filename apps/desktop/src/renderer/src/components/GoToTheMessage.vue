<!-- The window's first Tab stop: to the message box, past the title bar, the menu and the header. -->
<script setup lang="ts">
import { messageBoxOnScreen } from '../composables/useMessageBoxOnScreen'

function go(): void {
  const box = messageBoxOnScreen.value
  // A panel floating over the conversation keeps Tab out of it; this press asks for the box.
  box?.closest('[inert]')?.removeAttribute('inert')
  box?.focus()
}
</script>

<template>
  <button
    v-if="messageBoxOnScreen"
    type="button"
    class="bb-button go-to-message"
    data-cy="go-to-message"
    @click="go"
  >
    Go to the message
  </button>
</template>

<style scoped>
.go-to-message {
  position: fixed;
  z-index: 100;
  top: var(--space-3);
  left: 50%;
  transform: translateX(-50%);
}

/* Nothing for the eye or the mouse until Tab reaches it. */
.go-to-message:not(:focus-visible) {
  overflow: hidden;
  width: 1px;
  height: 1px;
  padding: 0;
  border: 0;
  margin: -1px;
  clip-path: inset(50%);
}
</style>
