import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { useClientProviders } from '../client-provider/injection'
import { oneReadAtATime } from '../lib/one-read-at-a-time'

const EMPTY: readonly ProviderConnection[] = []
const byClient = new WeakMap<ClientProviderApi, ReturnType<typeof connectionReading>>()

function connectionReading(client: ClientProviderApi) {
  const connections = shallowRef(EMPTY)
  let listeners = 0
  let asked = 0
  let answered = false
  let reading = false
  let stopListening: (() => void) | undefined

  const read = oneReadAtATime(async () => {
    if (listeners === 0) return
    const mine = asked
    reading = true
    try {
      const rows = await client.providerConnections()
      if (listeners > 0 && mine === asked) {
        connections.value = rows
        answered = true
      }
    } catch {
      // Recorded identity survives an unavailable metadata read.
    } finally {
      reading = false
    }
  })

  function listen(): () => void {
    if (++listeners === 1) {
      stopListening = client.onProvidersChanged((message) => {
        if (message.what !== 'connections') return
        asked++
        answered = false
        void read()
      })
      void read()
    } else if (!answered && !reading) {
      void read()
    }
    return () => {
      if (--listeners !== 0) return
      asked++
      answered = false
      connections.value = EMPTY
      stopListening?.()
      stopListening = undefined
    }
  }

  return { connections, listen }
}

/** One connection metadata reading per client, without preparing a provider for each consumer. */
export function useProviderConnections(enabled = () => true) {
  const client = useClientProviders()
  let shared = byClient.get(client)
  if (shared === undefined) {
    shared = connectionReading(client)
    byClient.set(client, shared)
  }
  const reading = shared
  const active = shallowRef(false)
  let stop: (() => void) | undefined
  onMounted(() => {
    if (!enabled()) return
    stop = reading.listen()
    active.value = true
  })
  onBeforeUnmount(() => stop?.())
  return computed(() => (active.value ? reading.connections.value : EMPTY))
}
