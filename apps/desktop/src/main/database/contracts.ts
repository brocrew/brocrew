export interface WorkspaceCounts {
  readonly migrationsApplied: number | null
  readonly providerSessionCount: number
}

export interface WorkspaceFactsReader {
  migrationCount(): Promise<number | null>
  counts(): Promise<WorkspaceCounts>
}
