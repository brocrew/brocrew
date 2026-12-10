import type { Provider } from '@brobot2/shared'
import type { AgentIdentity } from '../../shared/agent-identity-contracts'
import type { AgentModelChoice, ModelAndEffort } from '../../shared/model-choice-contracts'

type SavedCatalogueModel =
  | { readonly kind: 'saved'; readonly choice: AgentModelChoice | null }
  | { readonly kind: 'no-such-agent' }
  | { readonly kind: 'not-its-provider'; readonly provider: Provider | null }

export interface CatalogueWrites {
  setAgentProvider(
    profileSlug: string,
    provider: Provider | null,
  ): Promise<{
    readonly identity: AgentIdentity | null
    readonly modelChoiceCleared: AgentModelChoice | null
  } | null>
  /** A saved choice is also the last pick on `pickedOn`; clearing one names no connection. */
  saveModelChoice(
    profileSlug: string,
    choice: AgentModelChoice | null,
    at: number,
    pickedOn: string | null,
  ): Promise<SavedCatalogueModel>
  recordLastPick(connectionId: string, pair: ModelAndEffort, at: number): Promise<void>
  addHandAddedModel(provider: Provider, model: string, at: number): Promise<readonly string[]>
  deleteHandAddedModel(provider: Provider, model: string, at: number): Promise<readonly string[]>
}
