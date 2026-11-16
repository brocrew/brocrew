import type { StartedOn } from '../../../../shared/agent-roster'
import type { Provider } from '@brobot2/shared'
import type { AgentModelChoice, ModelAndEffort } from '../../../../shared/model-choice-contracts'
import type { ExternalMcpServerReach, ExternalMcpServerRow } from '../../../../shared/external-mcp'

export interface ProviderSettingsStore {
  handAddedModels(provider: Provider): readonly string[]
  addHandAddedModel(provider: Provider, model: string, at: number): readonly string[]
  deleteHandAddedModel(provider: Provider, model: string, at: number): readonly string[]
  lastPicked(provider: Provider): ModelAndEffort | null
  hasSealedApiKey(provider: Provider): boolean
  forgetSealedApiKey(provider: Provider): void
  aPersonPicked(provider: Provider, pair: ModelAndEffort, at: number): void
}

export interface SessionModelsStore {
  setModel(sessionId: string, model: string | null): void
  setReasoningEffort(sessionId: string, effort: string | null): void
  aPersonSetItsModelOrEffort(sessionId: string, at: number): void
  setReportedModel(sessionId: string, model: string | null, effort: string | null): void
  whatItRunsOn(sessionId: string): {
    readonly model: string | null
    readonly reasoningEffort: string | null
    /** When a person last changed its model or effort, or null — `R31c`'s stamp. */
    readonly aPersonChoseItAt: number | null
    readonly reportedModel: string | null
    readonly reportedEffort: string | null
  } | null
}

export interface ExternalMcpStore {
  grantExternalMcpServer(
    serverName: string,
    profileSlugs: readonly string[],
  ): { readonly granted: readonly string[]; readonly missing: readonly string[] } | null
  externalMcpServers(): readonly ExternalMcpServerRow[]
  registerExternalMcpServer(said: {
    name: string
    url: string
    reach: ExternalMcpServerReach
  }): ExternalMcpServerRow | null
  removeExternalMcpServer(serverId: string): boolean
  externalMcpServersFor(profileSlug: string): readonly ExternalMcpServerRow[]
}

export interface IdentityPreferencesStore {
  providerOf(profileSlug: string): Provider | null
  startedOnOf(profileSlug: string): StartedOn
  saveProviderIfNoneIsSaved(profileSlug: string, provider: Provider): boolean
  setAgentProvider(profileSlug: string, provider: Provider | null): boolean
  setAgentDisplayName(profileSlug: string, displayName: string | null): boolean
  modelChoiceOf(profileSlug: string): AgentModelChoice | null
  setModelChoice(profileSlug: string, choice: AgentModelChoice | null): boolean
}
