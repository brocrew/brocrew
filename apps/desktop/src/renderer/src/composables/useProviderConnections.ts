import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
import { useClientProviders } from '../client-provider/injection'
import { oneReadAtATime } from '../lib/one-read-at-a-time'

/** Metadata shared by connection labels; this does not prepare a provider. */
export function useProviderConnections() {
  const client = useClientProviders()
  const connections = shallowRef<readonly ProviderConnection[]>([])
  let open = true
  let asked = 0
  let stopListening: (() => void) | undefined
  const read = oneReadAtATime(async () => {
    if (!open) return
    const mine = asked
    try {
      const rows = await client.providerConnections()
      if (open && mine === asked) connections.value = rows
    } catch {
      // Recorded identity survives an unavailable metadata read.
    }
  })
  onMounted(() => {
    void read()
    try {
      stopListening = client.onProvidersChanged((message) => {
        if (message.what !== 'connections') return
        asked++
        void read()
      })
    } catch {
      // Clients without notices still show the first metadata read.
    }
  })
  onBeforeUnmount(() => {
    open = false
    asked++
    stopListening?.()
  })
  return connections
}
