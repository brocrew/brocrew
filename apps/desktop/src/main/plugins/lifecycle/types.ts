import type { VerifiedPluginPackage } from '../package-verifier'
import type { PluginStartupDiagnostic } from '../../../shared/plugin-settings'
import type { PluginRelease, PluginTarget } from '../package-schema'
import type { GlobalPluginState } from '../state/store'
import type { ProjectionReceipt, Installation } from '../state/format'
import type { PluginNodeReady, PluginNodeStart } from '../node-host'
import type { PluginReviewProgress } from '../../../shared/plugin-settings'
export interface PluginArchiveTransfer {
  signal: AbortSignal
  onProgress(progress: Pick<PluginReviewProgress, 'phase' | 'receivedBytes' | 'totalBytes'>): void
}

export interface LifecycleRun {
  readonly runId: string
  startupDiagnostic?(): PluginStartupDiagnostic | undefined
  ready(): Promise<PluginNodeReady>
  readonly exited: Promise<void>
  /** Rejects when exit can't be proven (timeout included). */
  stop(): Promise<void>
}
export interface LifecycleRuntime {
  start(spec: PluginNodeStart): Promise<LifecycleRun>
  removeCode(pluginId: string, releaseDigest: string): Promise<void>
  /**
   * Removal calls it when the manifest declares removal.data 'delete'; without it removal stays
   * pending.
   */
  removeData?(pluginId: string): Promise<void>
  /** While false, unfinished operations stay pending instead of being recovered. */
  previousOwnerClean(): Promise<boolean>
}
export interface WorkspaceProjection {
  readonly workspaceId: string
  /** An answer other than true, or a rejection, is only logged. */
  revoke(pluginId: string, installId: string): Promise<boolean>
}
/** This owner sends only revoke; applied and reconcile are kept for older owners. */
export interface PersonProjection extends WorkspaceProjection {
  applied(pluginId: string, receipt: ProjectionReceipt | null): Promise<void>
  reconcile(change: {
    pluginId: string
    before: ProjectionReceipt | null
    receipt: ProjectionReceipt | null
  }): Promise<void>
}
export interface LifecycleOptions {
  root: string
  state: GlobalPluginState
  /** The repo list's parsed digest must match it too. */
  repoCatalogueSha256?: string
  /**
   * Older catalogue views are retained, so a client with an older digest still resolves its plugin
   * ids.
   */
  repoList?: { bytes: Uint8Array; sha256: string; appVersion: string }
  legacyRepoList?: { bytes: Uint8Array; sha256: string; appVersion: string }
  target: PluginTarget
  catalogue: { bytes: Uint8Array }
  names: Readonly<Record<string, string>>
  refreshCatalogue?: () => Promise<{
    catalogue: { bytes: Uint8Array }
    repoCatalogueSha256?: string
    repoList?: { bytes: Uint8Array; sha256: string; appVersion: string }
    legacyRepoList?: { bytes: Uint8Array; sha256: string; appVersion: string }
    names: Readonly<Record<string, string>>
  }>
  hasAppLease?: () => boolean
  runtime: LifecycleRuntime
  /** Called synchronously when the plugin is blocked. */
  deny(pluginId: string): void
  /** Called only after a run's exit is proven, not for a drain's own stops; a throw is ignored. */
  onHostExit?(pluginId: string, runId: string): void
  download?: (
    release: Readonly<PluginRelease>,
    signal: AbortSignal,
    onProgress?: (received: number) => void,
  ) => Promise<Uint8Array>
  now?: () => number
  /** Separate from whether the process runs. */
  toolsUnavailable?: (pluginId: string) => boolean
  toolsCause?: (pluginId: string) => string | undefined
  toolsPending?: (pluginId: string) => string | undefined
  /** Test hook; production does not set it. */
  fault?: (point: 'prepared' | 'staged' | 'ready' | 'activated') => void
}
declare const workspaceBrand: unique symbol
export interface LifecycleWorkspace {
  readonly [workspaceBrand]: true
}
export type { Installation }

export interface ControllerWorkspace {
  sink: WorkspaceProjection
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
  completionReceipts?: boolean
  broker?: { keepWhenIdle(): boolean; confirmExit(): void }
  onStopProof?: () => void
  exitProven?: boolean
  revocation?: Promise<void>
  priorityClamped?: boolean | null
}

export interface PreparedPluginMutation {
  action: 'install' | 'update'
  pluginId: string
  releaseDigest: string
  catalogueDigest: string
  sequence: number
  catalogueRevision: number
  installId: string | null
}

export type WorkspaceAdmissionCheck = (
  workspaceId: string,
  read: ReturnType<LifecycleOptions['state']['readWorkspaceAdmission']>,
) => boolean
export type WorkspaceAdmission = ReturnType<LifecycleOptions['state']['readWorkspaceAdmission']>
