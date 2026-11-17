import type { PluginStartupDiagnostic, PluginReviewProgress } from '../../../shared/plugin-settings'
import type { ProjectionReceipt, Installation } from '../state/format'
import type { PluginNodeReady, PluginNodeStart } from '../node-host'

export interface PluginArchiveTransfer {
  signal: AbortSignal
  onProgress(progress: Pick<PluginReviewProgress, 'phase' | 'receivedBytes' | 'totalBytes'>): void
}

export interface LifecycleRun {
  readonly runId: string
  startupDiagnostic?(): PluginStartupDiagnostic | undefined
  ready(): Promise<PluginNodeReady>
  readonly exited: Promise<void>
  /** Resolves only after positive exit proof for this exact run; unknown rejects. */
  stop(): Promise<void>
}

export interface LifecycleRuntime {
  start(spec: PluginNodeStart): Promise<LifecycleRun>
  removeCode(pluginId: string, releaseDigest: string): Promise<void>
  /** Deletes one plugin's private data folder, for a plugin whose adapter clears it on uninstall. */
  removeData?(pluginId: string): Promise<void>
  /** Only a newly fenced supervisor with a proven clean predecessor may return true. */
  previousOwnerClean(): Promise<boolean>
}

export interface WorkspaceProjection {
  readonly workspaceId: string
  /** Revoke running consumers/UI; false or rejection is not proof of quiescence. */
  revoke(pluginId: string, installId: string): Promise<boolean>
}

export interface PersonProjection extends WorkspaceProjection {
  applied(pluginId: string, receipt: ProjectionReceipt | null): Promise<void>
  reconcile(change: {
    pluginId: string
    before: ProjectionReceipt | null
    receipt: ProjectionReceipt | null
  }): Promise<void>
}

declare const workspaceBrand: unique symbol
export interface LifecycleWorkspace {
  readonly [workspaceBrand]: true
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

export type { Installation }
