import type { ClientComposerApi } from '../../../shared/client-composer-api'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { ClientApi, ClientDesktopApi } from '../../../shared/client-api'
import type { ClientAgentApi } from '../../../shared/client-agent-api'
import type { StorageBridge } from '../../../shared/storage'
import type { WorkspacesClient } from '../../../shared/workspaces'
import type { ThemesBridge } from '../../../shared/theme-library'
import type { RecoveryRetentionClient } from '../../../shared/recovery-retention'
import type { PluginsClient } from '../../../shared/plugin-settings'
import type { LoggingClient } from '../../../shared/logging'
import type { DockLabelClient } from '../../../shared/dock-label'
import type { ProviderSetupBridge } from '../../../shared/provider-setup'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import type { RuntimeBridge } from '../../../shared/runtime-ipc'

type ProviderTransport = Pick<
  RuntimeBridge,
  | 'providerCatalogue'
  | 'providerUsage'
  | 'keptOnThePreviousAccount'
  | 'moveToTheCurrentAccount'
  | 'providerSetup'
  | 'providerVersions'
  | 'providerResources'
  | 'providerConnections'
  | 'connectionKinds'
  | 'connectionViews'
  | 'updateProviderConnection'
  | 'addProviderConnection'
  | 'addServerConnection'
  | 'removeProviderConnection'
  | 'providerLaunchChoices'
  | 'resolveProviderLaunch'
  | 'addHandAddedModel'
  | 'deleteHandAddedModel'
  | 'checkProviderAuth'
  | 'apiKeyStatus'
  | 'setApiKey'
  | 'removeApiKey'
  | 'checkApiKey'
  | 'reprovisionProviderAuth'
  | 'reprovisionProviderHomes'
  | 'signInProvider'
  | 'cancelProviderSignIn'
  | 'onProvidersChanged'
  | 'onChanged'
  | 'readScheduledWork'
  | 'cancelScheduledWork'
  | 'dismissScheduledReminder'
  | 'claimScheduledReminderToast'
>

/** Resolve the transport on each call so construction performs no reads or subscriptions. */
export function createDesktopProviderApi(
  runtime: () => ProviderTransport,
  setup: () => ProviderSetupBridge,
  recoveryCopies: () => RecoveryRetentionClient,
  sessions: () => ClientSessionApi,
  composer: () => ClientComposerApi,
  plugins: () => PluginsClient,
  logging: () => LoggingClient | undefined,
  dockLabel: () => DockLabelClient,
  agents: () => ClientAgentApi,
  storage: () => StorageBridge,
  workspaces: () => WorkspacesClient,
  themes: () => ThemesBridge,
  desktop: () => ClientDesktopApi,
  screen: () => ClientScreenApi,
): ClientApi {
  return Object.freeze({
    providerCatalogue: () => runtime().providerCatalogue(),
    providerUsage: () => runtime().providerUsage(),
    keptOnThePreviousAccount: () => runtime().keptOnThePreviousAccount(),
    moveToTheCurrentAccount: (input) => runtime().moveToTheCurrentAccount(input),
    providerSetup: () => runtime().providerSetup(),
    providerVersions: (...tried) => runtime().providerVersions(...tried),
    providerResources: () => runtime().providerResources(),
    providerConnections: () => runtime().providerConnections(),
    connectionKinds: (provider) => runtime().connectionKinds(provider),
    connectionViews: (provider) => runtime().connectionViews(provider),
    updateProviderConnection: (input) => runtime().updateProviderConnection(input),
    addProviderConnection: (input) => runtime().addProviderConnection(input),
    addServerConnection: (input) => runtime().addServerConnection(input),
    removeProviderConnection: (input) => runtime().removeProviderConnection(input),
    providerLaunchChoices: (input) => runtime().providerLaunchChoices(input),
    resolveProviderLaunch: (input) => runtime().resolveProviderLaunch(input),
    addHandAddedModel: (input) => runtime().addHandAddedModel(input),
    deleteHandAddedModel: (input) => runtime().deleteHandAddedModel(input),
    checkProviderAuth: (input) => runtime().checkProviderAuth(input),
    apiKeyStatus: (input) => runtime().apiKeyStatus(input),
    setApiKey: (input) => runtime().setApiKey(input),
    removeApiKey: (input) => runtime().removeApiKey(input),
    checkApiKey: (input) => runtime().checkApiKey(input),
    reprovisionProviderAuth: (input) => runtime().reprovisionProviderAuth(input),
    reprovisionProviderHomes: (input) => runtime().reprovisionProviderHomes(input),
    signInProvider: (input) => runtime().signInProvider(input),
    cancelProviderSignIn: (input) => runtime().cancelProviderSignIn(input),
    onProvidersChanged: (listener) => runtime().onProvidersChanged(listener),
    scheduledWork: {
      readScheduledWork: () => runtime().readScheduledWork(),
      cancelScheduledWork: (input) => runtime().cancelScheduledWork(input),
      dismissScheduledReminder: (input) => runtime().dismissScheduledReminder(input),
      claimScheduledReminderToast: (input) => runtime().claimScheduledReminderToast(input),
      onScheduledWorkChanged: (listener) =>
        runtime().onChanged(({ what }) => {
          if (what === 'scheduled-work') listener()
        }),
    },
    get composer() {
      return composer()
    },
    get sessions() {
      return sessions()
    },
    get plugins() {
      return plugins()
    },
    get logging() {
      return logging()
    },
    get dockLabel() {
      return dockLabel()
    },
    get agents() {
      return agents()
    },
    get storage() {
      return storage()
    },
    get workspaces() {
      return workspaces()
    },
    get themes() {
      return themes()
    },
    get desktop() {
      return desktop()
    },
    get screen() {
      return screen()
    },
    get recoveryCopies() {
      return recoveryCopies()
    },
    get setup() {
      return setup()
    },
  } satisfies ClientApi)
}
