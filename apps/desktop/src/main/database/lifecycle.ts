export interface CompactionFacts {
  readonly bytes: number
  readonly keptBytes: number
  readonly neededBytes: number
  readonly eligible: boolean
}

export interface WorkspaceMaintenance {
  inspectCompaction(file: string): Promise<CompactionFacts | null>
  writeCompactedWorkspace(file: string, output: string): Promise<void>
}

export interface WorkspaceLifecycle {
  applyMigrations(migrationsFolder: string): Promise<void>
  startEventRetention(): Promise<EventRetention>
  close(): Promise<void>
}

export interface EventRetention {
  firstListAccepted(at: number): Promise<void>
  stop(): Promise<void>
}

export interface PluginStateLocation {
  readonly root: string
  readonly workspaceRoots: readonly string[]
}

export interface PluginInstallationSnapshot {
  readonly installed: readonly string[]
  readonly pending: string | null
}

export interface InstalledPluginDescriptor {
  readonly version: string
  readonly archiveSha256: string
  readonly manifestSha256: string
}

export interface EventTrimResult {
  readonly removed: number
  readonly batches: number
  readonly longestBatchMs: number
  readonly longestSelectionMs: number
  readonly largestCandidateListRows: number
  readonly peakHeapBytes: number
  readonly longestCheckpointMs: number
  readonly incrementalSteps: number
  readonly reclaimedPages: number
  readonly longestIncrementalLockMs: number
  readonly budgetReached: boolean
  readonly interrupted: boolean
  readonly deferredConversations: number
}
