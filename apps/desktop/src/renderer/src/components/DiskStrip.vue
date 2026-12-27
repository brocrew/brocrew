<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useClientApi } from '../client-provider/injection'
import NoticeStrip from './NoticeStrip.vue'

const LOOK_AGAIN_MS = 60_000

const emit = defineEmits<{ open: [] }>()
const storage = useClientApi().storage
const nearlyFull = ref(false)
let latestLook = 0

async function look(): Promise<void> {
  const lookId = ++latestLook
  try {
    const reading = await storage.nearlyFull()
    if (lookId === latestLook && reading !== null) nearlyFull.value = reading
  } catch {
    // Where the room cannot be read, what was last known stays.
  }
}

let again: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void look()
  again = setInterval(() => void look(), LOOK_AGAIN_MS)
  // Somebody who just made room comes back to the window.
  window.addEventListener('focus', look)
})
onBeforeUnmount(() => {
  clearInterval(again)
  window.removeEventListener('focus', look)
})
</script>

<template>
  <NoticeStrip
    v-if="nearlyFull"
    words="Less than 5 GiB free on this disk. If it fills up, agents’ work can’t be saved."
    action="Open Storage"
    action-cy="disk-open"
    data-cy="disk-strip"
    @act="emit('open')"
  />
</template>
