import { onScopeDispose, shallowRef, type ShallowRef } from 'vue'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { useClientProviders } from '../client-provider/injection'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import type { ProvidersChangedMessage } from '../../../shared/runtime-ipc'

/**
 * One fact of the providers, each client's newest answer; the desktop client shares one holder
 * across the window.
 *
 * Read when the first surface needs it and again on each notice named: no timer. `null` until the
 * first read answers; a refused read keeps the last answer. The notices are listened to while at
 * least one surface is using it.
 */
function createReading<T>(
  api: ClientProviderApi,
  read: (api: ClientProviderApi) => Promise<T>,
  movedBy: readonly ProvidersChangedMessage['what'][],
) {
  const held = shallowRef<T | null>(null)
  let users = 0
  let stopListening: (() => void) | undefined
  let reading = 0
  let lifecycle = 0

  async function readIt(): Promise<void> {
    const ours = ++reading
    try {
      const next = await read(api)
      if (ours === reading) held.value = next
    } catch {
      // The last good answer stays; the next notice asks again.
    }
  }

  return function useReading(): Readonly<ShallowRef<T | null>> {
    users += 1
    if (users === 1) {
      const lifetime = ++lifecycle
      const refresh = oneReadAtATime(async () => {
        if (lifetime === lifecycle) await readIt()
      })
      void refresh()
      stopListening = api.onProvidersChanged((message) => {
        if (movedBy.includes(message.what)) void refresh()
      })
    }
    onScopeDispose(() => {
      users -= 1
      if (users === 0) {
        reading++
        lifecycle++
        stopListening?.()
        stopListening = undefined
      }
    })
    return held
  }
}

/** The composable for one fact: call it once in its module, and what it returns in each surface. */
export function sharedProviderReading<T>(
  read: (api: ClientProviderApi) => Promise<T>,
  movedBy: readonly ProvidersChangedMessage['what'][],
): () => Readonly<ShallowRef<T | null>> {
  const shared = new WeakMap<ClientProviderApi, ReturnType<typeof createReading<T>>>()
  return () => {
    const api = useClientProviders()
    let useReading = shared.get(api)
    if (!useReading) {
      useReading = createReading(api, read, movedBy)
      shared.set(api, useReading)
    }
    return useReading()
  }
}
