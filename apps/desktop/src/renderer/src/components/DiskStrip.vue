<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useClientApi } from '../client-provider/injection'
import NoticeStrip from './NoticeStrip.vue'
import { oneReadAtATime } from '../lib/one-read-at-a-time'

const LOOK_AGAIN_MS = 60_000

const emit = defineEmits<{ open: [] }>()
const storage = useClientApi().storage
const nearlyFull = ref(false)
const look = oneReadAtATime(async () => {
  try {
    const reading = await storage.nearlyFull()
    if (reading !== null) nearlyFull.value = reading
  } catch {
    // Where the room cannot be read, what was last known stays.
  }
})

function refresh(): void {
  void look()
}

let again: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  refresh()
  again = setInterval(refresh, LOOK_AGAIN_MS)
  // Somebody who just made room comes back to the window.
  window.addEventListener('focus', refresh)
})
onBeforeUnmount(() => {
  clearInterval(again)
  window.removeEventListener('focus', refresh)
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
