import type { ClientApi } from '../../../shared/client-api'
import { createAgentStore, type AgentStore } from '../lib/agent-store'

let shared = new WeakMap<ClientApi, AgentStore>()

export function agentStoreForClient(api: ClientApi): AgentStore {
  let store = shared.get(api)
  if (!store) {
    store = createAgentStore(api.agents)
    shared.set(api, store)
  }
  return store
}

export function forgetClientAgentStores(): void {
  shared = new WeakMap<ClientApi, AgentStore>()
}
