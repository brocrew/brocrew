import { effectScope, onBeforeUnmount, shallowReactive, watch, type EffectScope } from 'vue'
import type { Provider } from '@brobot2/shared'
import type { useClientProviders } from '../client-provider/injection'
import type { AuthState } from '../../../shared/runtime-ipc'
import { createProviderAccess, type ProviderAccess } from '../lib/provider-access'
import { signInFact } from './useProfileSignIn'

/** Removed here: a read of one since then has said it is gone, which is not so once added again. */
const removed = new Set<string>()
export const serverRemoved = (id: string): void => void removed.add(id)

/** The reading of the one connection, and its check; every screen shows what it learns. */
const accessOfOne = (
  client: ReturnType<typeof useClientProviders>,
  provider: () => Provider,
  connectionId: string,
): ProviderAccess =>
  createProviderAccess(
    provider,
    () => {},
    () => client,
    (pair) => signInFact(pair, client),
    () => connectionId,
  )

/** What a server just added answers. Its first check also sets it up. */
export async function firstCheckOf(
  client: ReturnType<typeof useClientProviders>,
  provider: Provider,
  connectionId: string,
): Promise<AuthState | null> {
  const access = accessOfOne(client, () => provider, connectionId)
  // An address added again brings its server back, with what was last known of it. Forgotten here
  // for the open page too, which would otherwise forget the answer to this check.
  removed.delete(connectionId)
  access.auth.value = null
  await access.check()
  return access.auth.value
}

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
        const own = accessOfOne(client, provider, connectionId)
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
      serverRemoved(id)
    }
  }
  onBeforeUnmount(() => held.forEach(({ scope }) => scope.stop()))

  return { of, keepOnly }
}
