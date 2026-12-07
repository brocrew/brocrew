import { type Ref, computed, effectScope, onBeforeUnmount, shallowReactive, watch } from 'vue'
import type { Provider } from '@brobot2/shared'
import type { useClientProviders } from '../client-provider/injection'
import type { AuthState } from '../../../shared/runtime-ipc'
import { createProviderAccess } from '../lib/provider-access'
import { useConnectionKinds } from './useConnectionKinds'
import { signInFact } from './useProfileSignIn'
import { useProviderKey } from './useProviderKey'

export interface KeyConnection {
  readonly auth: () => AuthState | null
  readonly apiKey: ReturnType<typeof useProviderKey>
}

/**
 * Each key connection's own readings and key actions, read when first listed. The key actions of
 * the provider's built-in one are the card's, which its setup uses too.
 */
export function useKeyConnections(
  client: ReturnType<typeof useClientProviders>,
  facts: {
    readonly provider: () => Provider
    readonly name: () => string
    readonly signInAuth: Readonly<Ref<AuthState | null>>
    readonly builtInKey: () => KeyConnection['apiKey']
    readonly loginMoved: () => number
  },
) {
  const added = shallowReactive(
    new Map<string, KeyConnection & { readonly read: () => Promise<void> }>(),
  )
  const scope = effectScope()

  const kinds = useConnectionKinds(client)

  function of(connectionId: string): KeyConnection {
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
        const builtIn = connectionId === kinds.builtIn(facts.provider(), 'api-key')
        const apiKey = builtIn
          ? facts.builtInKey()
          : useProviderKey(
              access,
              facts.signInAuth,
              client,
              facts.provider,
              facts.name,
              () => connectionId,
            )
        const read = async (): Promise<void> => {
          // The card reads its own key.
          if (!builtIn) await apiKey.readKey()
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

  /** Whether a key is being typed on one of these connections. */
  const typing = computed(() => [...added.values()].some((held) => held.apiKey.keyEditing.value))

  return { of, typing }
}
