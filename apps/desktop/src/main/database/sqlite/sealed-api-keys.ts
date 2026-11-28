import type { SessionStore } from '../../db/session-store'
import type { SealedApiKeys } from '../sealed-api-keys'

/** Sealed keys over today's synchronous store. */
export function asyncSealedApiKeys(
  store: Pick<SessionStore, 'hasSealedApiKey' | 'forgetSealedApiKey'>,
): SealedApiKeys {
  return {
    hasSealedApiKey: (provider) => store.hasSealedApiKey(provider),
    async forgetSealedApiKey(provider) {
      store.forgetSealedApiKey(provider)
    },
  }
}
