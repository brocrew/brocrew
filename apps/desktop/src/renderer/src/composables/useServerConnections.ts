import { effectScope, onBeforeUnmount, shallowReactive, watch } from 'vue'
import type { Provider } from '@brobot2/shared'
import type { useClientProviders } from '../client-provider/injection'
import { createProviderAccess, type ProviderAccess } from '../lib/provider-access'
import { signInFact } from './useProfileSignIn'

/** The own reading of each connection checked on its own, such as a server, asked when listed. */
export function useServerConnections(
  client: ReturnType<typeof useClientProviders>,
  provider: () => Provider,
  /** A server became ready, or stopped being ready. */
  readinessMoved: () => void,
) {
  const held = shallowReactive(new Map<string, ProviderAccess>())
  const scope = effectScope()

  function of(connectionId: string): ProviderAccess {
    let access = held.get(connectionId)
    if (!access) {
      access = scope.run(() => {
        const own = createProviderAccess(
          provider,
          () => {},
          () => client,
          (pair) => signInFact(pair, client),
          () => connectionId,
        )
        // Immediate: a check can answer after Providers was left, with no one watching.
        watch(
          () => own.auth.value?.state === 'usable',
          (ready, was) => {
            if (ready || was) readinessMoved()
          },
          { immediate: true },
        )
        return own
      })!
      void access.check()
      held.set(connectionId, access)
    }
    return access
  }
  onBeforeUnmount(() => scope.stop())

  return { of }
}
