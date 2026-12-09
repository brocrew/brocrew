import type { ConnectionKindView, ConnectionView } from './connection-views'
import type { AddedProviderConnection } from './provider-connection-edit'
import type { UpdateProviderConnectionInput } from './provider-connection-edit'
import type {
  ProviderLaunchChoices,
  ProviderModelReadInput,
  ResolveProviderLaunchInput,
  ResolvedProviderLaunch,
} from './provider-launch'
import type { ProviderConnection, ProviderDescriptor } from '@brobot2/shared'
import type { ProviderSetupBridge } from './provider-setup'
import type {
  ApiKeyStatus,
  ApiKeyChanged,
  ApiKeyCheck,
  ReprovisionOutcome,
  ProviderHomesReprovision,
  ProviderUsageReading,
  AuthState,
  CheckProviderAuthInput,
  Provider,
  ProviderProfileInput,
  ProviderSignInResult,
  ProviderVersion,
  ProviderResources,
  ProvidersChangedMessage,
  RuntimeBridge,
} from './runtime-ipc'

/** Provider facts and person intents, independent of the desktop transport. */
export interface ClientProviderApi {
  providerCatalogue(): Promise<readonly ProviderDescriptor[]>
  providerUsage(): Promise<Readonly<Record<Provider, readonly ProviderUsageReading[]>>>
  providerSetup: RuntimeBridge['providerSetup']
  providerVersions(): Promise<Readonly<Record<Provider, ProviderVersion>>>
  providerResources(): Promise<Readonly<Record<Provider, ProviderResources>>>
  providerConnections(): Promise<readonly ProviderConnection[]>
  /** The kinds a provider offers, as data. */
  connectionKinds(provider: Provider): Promise<readonly ConnectionKindView[]>
  /**
   * The set-up connections, and an added one that lost its key, each with its kind. Status is only
   * what the door itself learned.
   */
  connectionViews(provider?: Provider): Promise<readonly ConnectionView[]>
  updateProviderConnection(input: UpdateProviderConnectionInput): Promise<ProviderConnection>
  addProviderConnection(input: {
    provider: Provider
    name: string
    key: string
  }): Promise<AddedProviderConnection>
  addServerConnection(input: {
    provider: Provider
    name: string
    host: string
  }): Promise<ConnectionView>
  removeProviderConnection(input: { provider: Provider; connectionId: string }): Promise<void>
  providerLaunchChoices(input: ProviderModelReadInput): Promise<ProviderLaunchChoices>
  resolveProviderLaunch(input: ResolveProviderLaunchInput): Promise<ResolvedProviderLaunch>
  addHandAddedModel(input: { provider: Provider; model: string }): Promise<readonly string[]>
  deleteHandAddedModel(input: { provider: Provider; model: string }): Promise<readonly string[]>
  checkProviderAuth(input: CheckProviderAuthInput): Promise<AuthState>
  apiKeyStatus(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyStatus>
  setApiKey(input: {
    provider: Provider
    key: string
    connectionId?: string
  }): Promise<ApiKeyChanged>
  removeApiKey(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyChanged>
  checkApiKey(input: { provider: Provider; connectionId?: string }): Promise<ApiKeyCheck>
  reprovisionProviderAuth(input: ProviderProfileInput): Promise<ReprovisionOutcome>
  reprovisionProviderHomes(input: {
    provider: Provider
    statusOnly?: boolean
  }): Promise<ProviderHomesReprovision>
  signInProvider(input: ProviderProfileInput): Promise<ProviderSignInResult>
  cancelProviderSignIn(input: ProviderProfileInput): Promise<void>
  onProvidersChanged(listener: (message: ProvidersChangedMessage) => void): () => void
  readonly setup: ProviderSetupBridge | undefined
}
