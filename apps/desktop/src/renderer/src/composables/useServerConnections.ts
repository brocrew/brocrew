import { effectScope, onBeforeUnmount, shallowReactive, watch, type EffectScope } from 'vue'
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
  const held = shallowReactive(new Map<string, { access: ProviderAccess; scope: EffectScope }>())

  function of(connectionId: string): ProviderAccess {
    let kept = held.get(connectionId)
    if (!kept) {
      const scope = effectScope()
      const access = scope.run(() => {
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
      kept = { access, scope }
      held.set(connectionId, kept)
    }
    return kept.access
  }
  /** A connection no longer listed keeps nothing, so added again it is checked afresh. */
  function keepOnly(listed: readonly { readonly id: string }[]): void {
    for (const [id, { access, scope }] of held) {
      if (listed.some((one) => one.id === id)) continue
      scope.stop()
      // Newer than a check still out, whose late answer is then not taken.
      access.auth.value = null
      held.delete(id)
    }
  }
  onBeforeUnmount(() => held.forEach(({ scope }) => scope.stop()))

  return { of, keepOnly }
}
