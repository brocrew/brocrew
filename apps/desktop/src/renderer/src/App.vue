<script lang="ts">
import type { ClientApi } from '../../shared/client-api'
import type { AfterTheUpdate } from '../../shared/updates'
import { desktopProviderApi } from './client-provider/window'

/**
 * Subscribe to the main process's closing announcement. Exported from the plain script block so
 * it can be tested with a client of its own; setup owns only the ref and lifecycle hooks.
 *
 * @returns the unsubscribe.
 */
export function watchClosing(
  onClosing: (toUpdate: AfterTheUpdate | false) => void,
  client: ClientApi = desktopProviderApi,
): () => void {
  return client.desktop.onClosing(onClosing)
}
</script>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import RuntimeScreen from './components/RuntimeScreen.vue'
import ClosingShade from './components/ClosingShade.vue'
import GoToTheMessage from './components/GoToTheMessage.vue'
import { useClientApi } from './client-provider/injection'
import { appClosing, beginClosing, closingToUpdate } from './lib/app-closing'

/**
 * Mount the screen's own title bar, rail and surface, with {@link ClosingShade} outside
 * that frame so application shutdown covers all of it. The shared closing flag lives in
 * `lib/app-closing.ts`: list readers also need it to avoid queries after the database
 * closes. This component owns the one subscription to the main-process announcement.
 */
const client = useClientApi()
let stopWatching: (() => void) | undefined
onMounted(() => {
  stopWatching = watchClosing(beginClosing, client)
})
onBeforeUnmount(() => stopWatching?.())
</script>

<template>
  <GoToTheMessage />
  <RuntimeScreen />
  <ClosingShade v-if="appClosing" :updating="closingToUpdate" />
</template>
