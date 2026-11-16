import type { HistoryReader } from '../../shared/recovery'

/** Reads a restored copy and owns its connection until close completes. */
export interface RecoveryHistory extends HistoryReader {
  workingFolder(id: string): Promise<string | null>
  close(): Promise<void>
}

export interface WorkspaceCounts {
  readonly migrationsApplied: number | null
  readonly providerSessionCount: number
}

export interface WorkspaceFactsReader {
  migrationCount(): Promise<number | null>
  counts(): Promise<WorkspaceCounts>
}
