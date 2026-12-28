import { createModelLists, type ModelLists } from '../lib/model-lists'
import { connectionKindsOf } from '../lib/connection-kinds'
import type { SignInFacts } from '../lib/sign-in-gesture'
import type { ClientProviderApi } from '../../../shared/client-provider-api'

export type ModelListClient = Pick<
  ClientProviderApi,
  | 'providerLaunchChoices'
  | 'resolveProviderLaunch'
  | 'addHandAddedModel'
  | 'deleteHandAddedModel'
  | 'connectionKinds'
>

let shared = new WeakMap<ModelListClient, ModelLists>()

export function modelListsForClient(api: ModelListClient, signInOf: SignInFacts): ModelLists {
  let lists = shared.get(api)
  if (!lists) {
    const kinds = connectionKindsOf(api)
    lists = createModelLists(() => api, kinds.isBuiltIn, signInOf, kinds.signsIn)
    shared.set(api, lists)
  }
  return lists
}

export function forgetClientModelLists(): void {
  shared = new WeakMap<ClientProviderApi, ModelLists>()
}
