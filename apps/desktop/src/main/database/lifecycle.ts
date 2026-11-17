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
