import { effectScope, onBeforeUnmount, shallowReactive, watch, type EffectScope } from 'vue'
import type { Provider } from '@brobot2/shared'
import type { useClientProviders } from '../client-provider/injection'
import { createProviderAccess, type ProviderAccess } from '../lib/provider-access'
import { signInFact } from './useProfileSignIn'

/** Removed here: a read of one since then has said it is gone, which is not so once added again. */
const removed = new Set<string>()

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
      // Forgotten before the check, which is then the newer answer.
      if (removed.delete(connectionId)) access.auth.value = null
      void access.check()
      kept = { access, scope }
      held.set(connectionId, kept)
    }
    return kept.access
  }
  /** A connection no longer listed keeps nothing, so added again it is checked afresh. */
  function keepOnly(listed: readonly { readonly id: string }[]): void {
    for (const [id, { scope }] of held) {
      if (listed.some((one) => one.id === id)) continue
      scope.stop()
      held.delete(id)
      removed.add(id)
    }
  }
  onBeforeUnmount(() => held.forEach(({ scope }) => scope.stop()))

  return { of, keepOnly }
}
