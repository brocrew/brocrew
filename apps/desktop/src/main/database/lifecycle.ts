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
