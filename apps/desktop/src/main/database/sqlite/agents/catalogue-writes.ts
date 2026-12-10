import { theProviderOfAnAgent } from '../../../../shared/agent-roster'
import { aChoiceIsInForce } from '../../../../shared/model-choice'
import { foldProfileName } from '../../../../shared/identity'
import type { SessionStore } from '../../../db/session-store'
import type { CatalogueWrites } from '../../catalogue-writes'

export function createCatalogueWrites(
  store: Pick<
    SessionStore,
    | 'agentIdentities'
    | 'atomically'
    | 'modelChoiceOf'
    | 'providerOf'
    | 'startedOnOf'
    | 'setAgentProvider'
    | 'setModelChoice'
    | 'aPersonPicked'
    | 'addHandAddedModel'
    | 'deleteHandAddedModel'
  >,
): CatalogueWrites {
  return {
    async setAgentProvider(profileSlug, provider) {
      const before = store.modelChoiceOf(profileSlug)
      if (!store.setAgentProvider(profileSlug, provider)) return null
      const modelChoiceCleared = store.modelChoiceOf(profileSlug) === null ? before : null
      const folded = foldProfileName(profileSlug)
      const identity = store.agentIdentities().find(({ slug }) => slug === folded) ?? null
      return { identity, modelChoiceCleared }
    },

    async saveModelChoice(profileSlug, choice, at, pickedOn) {
      if (choice !== null) {
        const { provider } = theProviderOfAnAgent(
          store.providerOf(profileSlug),
          store.startedOnOf(profileSlug),
        )
        if (!aChoiceIsInForce(choice, provider)) return { kind: 'not-its-provider', provider }
      }

      // The default and the last pick are one write: a failure of either leaves both as they were.
      const saved = store.atomically(() => {
        if (!store.setModelChoice(profileSlug, choice)) return false
        if (choice !== null && pickedOn !== null) {
          const { model, effort } = choice
          store.aPersonPicked(pickedOn, { model, effort }, at)
        }
        return true
      })
      if (!saved) return { kind: 'no-such-agent' }
      return { kind: 'saved', choice: store.modelChoiceOf(profileSlug) }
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
