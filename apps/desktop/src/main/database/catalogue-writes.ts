import type { Provider } from '@brobot2/shared'
import type { AgentIdentity } from '../../shared/agent-identity-contracts'
import type { AgentModelChoice, ModelAndEffort } from '../../shared/model-choice-contracts'

export type SavedCatalogueModel =
  | { readonly kind: 'saved'; readonly choice: AgentModelChoice | null }
  | { readonly kind: 'superseded'; readonly choice: AgentModelChoice | null }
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
  saveModelChoice(
    profileSlug: string,
    choice: AgentModelChoice | null,
    at: number,
    signal: AbortSignal,
  ): Promise<SavedCatalogueModel>
  recordLastPick(provider: Provider, pair: ModelAndEffort, at: number): Promise<void>
  addHandAddedModel(provider: Provider, model: string, at: number): Promise<readonly string[]>
  deleteHandAddedModel(provider: Provider, model: string, at: number): Promise<readonly string[]>
}
