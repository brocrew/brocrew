import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import { createModelLists, type ModelLists } from '../lib/model-lists'
import { connectionKindsOf } from '../lib/connection-kinds'
import type { SignInFacts } from '../lib/sign-in-gesture'
import type { ClientProviderApi } from '../../../shared/client-provider-api'

let shared = new WeakMap<ClientProviderApi, ModelLists>()

export function modelListsForClient(api: ClientProviderApi, signInOf: SignInFacts): ModelLists {
  let lists = shared.get(api)
  if (!lists) {
    const kinds = connectionKindsOf(api)
    // Read now: which connections are built in is asked as soon as a list is.
    for (const provider of SUPPORTED_PROVIDERS) kinds.of(provider)
    lists = createModelLists(() => api, signInOf, kinds.isBuiltIn)
    shared.set(api, lists)
  }
  return lists
}

export function forgetClientModelLists(): void {
  shared = new WeakMap<ClientProviderApi, ModelLists>()
}
