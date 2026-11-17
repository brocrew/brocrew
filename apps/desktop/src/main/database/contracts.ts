import type { HistoryReader } from '../../shared/recovery'
import type { Migration } from '../recovery/contract'
import type { PlainDatabaseFacts } from '../recovery/checkpoint-compression'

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

export type MigrationsOnDisk =
  | { readonly kind: 'absent' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'unreadable'; readonly detail: string }
  | { readonly kind: 'recorded'; readonly migrations: readonly Migration[] }

export type MigrationsRead =
  | MigrationsOnDisk
  | { readonly kind: 'no-room'; readonly needed: number; readonly free: number }

export interface BuildMigration extends Migration {
  readonly recordedAs: readonly string[]
}

export type LineageFit = 'fits' | 'newer' | 'foreign'

export type CopyCheck =
  | { readonly kind: 'ok'; readonly sha256?: string }
  | { readonly kind: 'damaged'; readonly check: string }
  | { readonly kind: 'failed'; readonly message: string }

export type VerifyCopy = (copy: string, readonly?: boolean) => Promise<CopyCheck>

export interface CopyVerifier {
  readonly verify: VerifyCopy
  stop(): Promise<void>
}

export interface DatabaseSnapshotPlan {
  readonly bytes: number
  copyTo(copy: string): Promise<PlainDatabaseFacts & { migrations: readonly Migration[] }>
}

export interface RecoverySnapshotOptions {
  readonly userData: string
  readonly verifySource: boolean
  readonly expectedMigrations?: readonly Migration[]
  readonly signal?: AbortSignal
}

export interface RecoveryDatabaseEvidence {
  migrationsOf(file: string, options?: { readonly userData?: string }): Promise<MigrationsRead>
  buildLineage(migrationsFolder: string): Promise<readonly BuildMigration[]>
  inRollbackMode(file: string): Promise<boolean>
  prepareDatabaseSnapshot(
    file: string,
    options: RecoverySnapshotOptions,
  ): Promise<DatabaseSnapshotPlan>
}

/** Fields read from Codex's own thread index, before provider decoding. */
export interface CodexThreadRow {
  id: string
  cwd: string
  rollout_path: string
  archived: number
  created_at: number
  created_at_ms: number | null
  updated_at: number
  updated_at_ms: number | null
  title?: unknown
  first_user_message?: unknown
  thread_source?: unknown
  source?: unknown
  agent_nickname?: unknown
  agent_role?: unknown
  agent_path?: unknown
}

export interface CodexDiscoveryRecords {
  rows: CodexThreadRow[]
  edges: { child_thread_id: string; parent_thread_id: string }[]
}
