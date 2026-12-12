import { foldProfileName } from '../../../../shared/identity'
import type { SessionStore } from '../../../db/session-store'
import type { CatalogueWrites } from '../../catalogue-writes'

export function createCatalogueWrites(
  store: Pick<
    SessionStore,
    | 'agentIdentities'
    | 'setAgentProvider'
    | 'aPersonPicked'
    | 'addHandAddedModel'
    | 'deleteHandAddedModel'
  >,
): CatalogueWrites {
  return {
    async setAgentProvider(profileSlug, provider) {
      if (!store.setAgentProvider(profileSlug, provider)) return null
      const folded = foldProfileName(profileSlug)
      const identity = store.agentIdentities().find(({ slug }) => slug === folded) ?? null
      return { identity }
    },

    async recordLastPick(connectionId, pair, at) {
      store.aPersonPicked(connectionId, pair, at)
    },

    async addHandAddedModel(provider, model, at) {
      return store.addHandAddedModel(provider, model, at)
    },

    async deleteHandAddedModel(provider, model, at) {
      return store.deleteHandAddedModel(provider, model, at)
    },
  }
}
