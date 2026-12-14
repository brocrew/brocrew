<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { PhoneAccessState } from '../../../shared/phone-access-setting'
import { useClientApi } from '../client-provider/injection'

const phone = useClientApi().desktop.phoneAccess
const state = ref<PhoneAccessState>({ on: false })
let stopHearing: (() => void) | undefined
onMounted(async () => {
  if (!phone) return
  stopHearing = phone.onChanged((next) => {
    trouble.value = ''
    state.value = next
  })
  state.value = await phone.read()
})
// Leaving Settings only stops listening: access stays on until Stop or quit.
onUnmounted(() => stopHearing?.())

const trouble = ref('')
async function copyLink(): Promise<void> {
  if (!state.value.on) return
  try {
    await navigator.clipboard.writeText(state.value.link)
    trouble.value = ''
  } catch {
    trouble.value = "Couldn't copy the link."
  }
}

async function press(): Promise<void> {
  trouble.value = ''
  if (!phone) return
  state.value = await (state.value.on ? phone.stop() : phone.start())
}
</script>

<template>
  <section
    v-if="phone"
    class="setting-card"
    :class="{ 'phone-access-on': state.on }"
    data-cy="phone-access"
  >
    <span class="setting-icon" aria-hidden="true"
      ><svg class="icon"><use href="#i-square" /></svg
    ></span>
    <div class="bb-setting-copy">
      <h2>Phone access</h2>
      <p v-if="state.on">Scan with your phone on the same Wi-Fi. Keep this Mac awake.</p>
      <p v-else>Use BroCrew from your phone on the same Wi-Fi.</p>
      <p v-if="trouble" role="status">{{ trouble }}</p>
      <img
        v-if="state.on"
        class="phone-access-qr"
        :src="state.qr"
        alt="Phone access QR code"
        data-cy="phone-access-qr"
      />
    </div>
    <div class="phone-access-buttons">
      <button
        v-if="state.on"
        class="bb-button"
        type="button"
        data-cy="phone-access-copy"
        @click="copyLink"
      >
        Copy link
      </button>
      <button class="bb-button" type="button" data-cy="phone-access-button" @click="press">
        {{ state.on ? 'Stop phone access' : 'Show QR code' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.setting-card.phone-access-on {
  align-items: flex-start;
}
.phone-access-buttons {
  display: flex;
  gap: var(--space-4);
}
.phone-access-qr {
  display: block;
  width: 180px;
  height: 180px;
  margin-top: var(--space-6);
  image-rendering: pixelated;
}
</style>
