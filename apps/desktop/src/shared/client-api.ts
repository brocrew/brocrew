import type { DesktopAttentionTarget } from './desktop-attention'
import type { WaitingCountBridge } from './attention-signals'
import type { ClientComposerApi } from './client-composer-api'
import type { ClientSessionApi } from './client-session-api'
import type { ClientProviderApi } from './client-provider-api'
import type { RecoveryRetentionClient } from './recovery-retention'
import type { PluginsClient } from './plugin-settings'
import type { LoggingClient } from './logging'
import type { DockLabelClient } from './dock-label'
import type { ClientAgentApi } from './client-agent-api'
import type { StorageBridge } from './storage'
import type { WorkspacesClient } from './workspaces'
import type { AfterTheUpdate } from './updates'
import type { ThemesBridge } from './theme-library'
import type { UpdatesBridge } from './updates'
import type { ChosenCwd } from './runtime-ipc'
import type { AppInfo } from '@brobot2/shared'
import type { SavedDrafts } from './saved-drafts'
import type { ClientScreenApi } from './client-screen-api'
import type { PhoneAccessClient } from './phone-access-setting'
import type { ScheduledOccurrence, ScheduledWorkClient } from './scheduled-work-contract'
import type { AsksWindow } from './asked-of-window'
import type { SpeakingClient } from './speaking'

export interface ClientDesktopApi {
  chooseBundle(): Promise<string | null>
  chooseCwd(): Promise<ChosenCwd>
  onClosing(listener: (toUpdate: AfterTheUpdate | false) => void): () => void
  readonly updates: UpdatesBridge
  getAppInfo(): Promise<AppInfo>
  onNavigate(listener: (direction: 'back' | 'forward') => void): () => void
  claimDesktopReminderToast?(occurrence: ScheduledOccurrence): Promise<boolean>
  onDesktopAttention?(listener: (targets: readonly DesktopAttentionTarget[]) => void): () => void
  onAskedOfWindow?(open: AsksWindow): () => void
  readonly waitingCount: WaitingCountBridge
  readonly attentionPreference: {
    read(): Promise<boolean>
    write(signals: boolean): Promise<boolean>
  }
  /** Only where phone access exists. */
  readonly phoneAccess?: PhoneAccessClient
  /** Only on the computer the sound comes from. */
  readonly speaking?: SpeakingClient
  savedDrafts?(): Promise<SavedDrafts | null>
  saveDrafts?(saved: SavedDrafts): Promise<void>
  onLastDraftSave?(listener: () => void): () => void
}

/** Client reads and intents composed at the existing injected application boundary. */
export interface ClientApi extends ClientProviderApi {
  readonly composer: ClientComposerApi
  readonly sessions: ClientSessionApi
  readonly recoveryCopies: RecoveryRetentionClient
  readonly plugins: PluginsClient
  readonly logging?: LoggingClient
  readonly dockLabel: DockLabelClient
  readonly agents: ClientAgentApi
  readonly storage: StorageBridge
  readonly workspaces: WorkspacesClient
  readonly themes: ThemesBridge
  readonly desktop: ClientDesktopApi
  readonly screen: ClientScreenApi
  readonly scheduledWork: ScheduledWorkClient
}
