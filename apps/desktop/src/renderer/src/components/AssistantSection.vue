<script setup lang="ts">
import { ref } from 'vue'
import { ASSISTANT_NOT_CHANGED, useAssistantSwitch } from '../composables/useAssistantConversation'

/** The blue button on every page. Off, it is gone, and what was said to it stays. */
const assistant = useAssistantSwitch()
const failed = ref(false)
async function turn(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  failed.value = false
  try {
    await assistant!.turn(input.checked)
  } catch {
    failed.value = true
  }
  input.checked = assistant!.isOn.value === true
}
</script>

<template>
  <section v-if="assistant" class="setting-card" data-cy="assistant-setting">
    <span class="setting-icon" aria-hidden="true"
      ><svg class="icon"><use href="#i-mic" /></svg
    ></span>
    <div class="bb-setting-copy">
      <h2 id="settings-assistant-label">Assistant</h2>
      <p id="settings-assistant-help">Hold the blue button and speak, or press it and type.</p>
      <p v-if="failed" role="alert">{{ ASSISTANT_NOT_CHANGED }}</p>
    </div>
    <input
      type="checkbox"
      class="bb-switch"
      role="switch"
      :checked="assistant.isOn.value === true"
      :disabled="assistant.isOn.value === null"
      aria-labelledby="settings-assistant-label"
      aria-describedby="settings-assistant-help"
      data-cy="assistant-switch"
      @change="turn"
    />
  </section>
</template>
