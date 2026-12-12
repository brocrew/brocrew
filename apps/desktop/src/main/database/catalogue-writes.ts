import type { Provider } from '@brobot2/shared'
import type { AgentIdentity } from '../../shared/agent-identity-contracts'
import type { ModelAndEffort } from '../../shared/model-choice-contracts'

export interface CatalogueWrites {
  setAgentProvider(
    profileSlug: string,
    provider: Provider | null,
  ): Promise<{ readonly identity: AgentIdentity | null } | null>
  recordLastPick(connectionId: string, pair: ModelAndEffort, at: number): Promise<void>
  addHandAddedModel(provider: Provider, model: string, at: number): Promise<readonly string[]>
  deleteHandAddedModel(provider: Provider, model: string, at: number): Promise<readonly string[]>
}
