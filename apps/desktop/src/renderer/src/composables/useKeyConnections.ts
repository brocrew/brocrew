import { effectScope, onBeforeUnmount, watch, type Ref } from 'vue'
import { compatibilityConnectionId, type Provider } from '@brobot2/shared'
import type { useClientProviders } from '../client-provider/injection'
import type { AuthState } from '../../../shared/runtime-ipc'
import { createProviderAccess } from '../lib/provider-access'
import { signInFact } from './useProfileSignIn'
import { useProviderKey } from './useProviderKey'

export interface KeyConnection {
  readonly auth: () => AuthState | null
  readonly apiKey: ReturnType<typeof useProviderKey>
}

/**
 * Each key connection's own readings and key actions. The provider's built-in one is the card's,
 * which its setup reads too; an added one gets its own, read when first listed.
 */
export function useKeyConnections(
  client: ReturnType<typeof useClientProviders>,
  facts: {
    readonly provider: () => Provider
    readonly name: () => string
    readonly signInAuth: Readonly<Ref<AuthState | null>>
    readonly builtIn: () => KeyConnection
    readonly loginMoved: () => number
  },
) {
  const added = new Map<string, KeyConnection & { readonly read: () => Promise<void> }>()
  const scope = effectScope()

  function of(connectionId: string): KeyConnection {
    if (connectionId === compatibilityConnectionId(facts.provider(), 'api-key'))
      return facts.builtIn()
    let held = added.get(connectionId)
    if (!held) {
      held = scope.run(() => {
        const access = createProviderAccess(
          facts.provider,
          () => {},
          () => client,
          (pair) => signInFact(pair, client),
          () => connectionId,
        )
        const apiKey = useProviderKey(
          access,
          facts.signInAuth,
          client,
          facts.provider,
          facts.name,
          () => connectionId,
        )
        const read = async (): Promise<void> => {
          await apiKey.readKey()
          await access.check()
        }
        void read()
        return { auth: () => access.auth.value, apiKey, read }
      })!
      added.set(connectionId, held)
    }
    return held
  }

  watch(facts.loginMoved, (_moved, before) => {
    // The first move is the page's own first reading, which a new row already makes for itself.
    if (before === 0) return
    for (const held of added.values()) void held.read()
  })
  onBeforeUnmount(() => scope.stop())

  return { of }
}
