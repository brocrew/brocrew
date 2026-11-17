import type { VerifiedPluginPackage } from '../../../../../plugins/package-verifier'
import type { PluginRelease, PluginTarget } from '../../../../../plugins/package-schema'
import type { GlobalPluginState } from '../state/store'
import type {
  LifecycleRun,
  LifecycleRuntime,
  WorkspaceProjection,
  Installation,
} from '../../../../../plugins/lifecycle/types'
export type {
  PluginArchiveTransfer,
  LifecycleRun,
  LifecycleRuntime,
  WorkspaceProjection,
  PersonProjection,
  LifecycleWorkspace,
  Installation,
  PreparedPluginMutation,
} from '../../../../../plugins/lifecycle/types'

export interface LifecycleOptions {
  root: string
  state: GlobalPluginState
  /** App-admitted repo-list source digest. */
  repoCatalogueSha256?: string
  /** Raw list bound by trusted app launch input, used to derive older minimum-version views. */
  repoList?: { bytes: Uint8Array; sha256: string; appVersion: string }
  legacyRepoList?: { bytes: Uint8Array; sha256: string; appVersion: string }
  target: PluginTarget
  catalogue: { bytes: Uint8Array }
  /** Reviewed host-owned display names, never remote unreviewed text. */
  names: Readonly<Record<string, string>>
  /** Re-read only the source fixed by trusted app launch code. */
  refreshCatalogue?: () => Promise<{
    catalogue: { bytes: Uint8Array }
    repoCatalogueSha256?: string
    repoList?: { bytes: Uint8Array; sha256: string; appVersion: string }
    legacyRepoList?: { bytes: Uint8Array; sha256: string; appVersion: string }
    names: Readonly<Record<string, string>>
  }>
  runtime: LifecycleRuntime
  /** Synchronous central broker/consumer admission revocation, before any await. */
  deny(pluginId: string): void
  /** Owner-only wakeup. Receivers must still await the retained run's positive exit proof. */
  onHostExit?(pluginId: string, runId: string): void
  download?: (
    release: Readonly<PluginRelease>,
    signal: AbortSignal,
    onProgress?: (received: number) => void,
  ) => Promise<Uint8Array>
  now?: () => number
  /** Live host-broker reachability, separate from the plugin process lifecycle. */
  toolsUnavailable?: (pluginId: string) => boolean
  /** Fixed-vocabulary `stage: cause` behind unavailable tools, when known. */
  toolsCause?: (pluginId: string) => string | undefined
  /** Current inventory stage while a binding is starting or retrying. */
  toolsPending?: (pluginId: string) => string | undefined
  /** Inert fault controls only; never a production launch option. */
  fault?: (point: 'prepared' | 'staged' | 'ready' | 'activated' | 'update-fenced') => void
}

export interface ControllerWorkspace {
  sink: WorkspaceProjection
  /** The installs this workspace was given, so its consumers hear of a detach, update or removal. */
  installs: Map<string, string>
  live: boolean
}

export interface Unfinished {
  install: Installation
  operationId: string
}

export interface Running {
  installId: string
  run: LifecycleRun
  package: VerifiedPluginPackage
  ended: boolean
  exitProven?: boolean
  revocation?: Promise<void>
  priorityClamped?: boolean | null
}

export type WorkspaceAdmissionCheck = (
  workspaceId: string,
  read: ReturnType<LifecycleOptions['state']['readWorkspaceAdmission']>,
) => boolean
