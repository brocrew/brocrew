export type { WorkspaceCounts, WorkspaceFactsReader } from './contracts'
export type { CompactionFacts, WorkspaceMaintenance } from './lifecycle'
export { inspectCompaction, writeCompactedWorkspace } from './sqlite/lifecycle/workspace-compaction'
export { createHistoryReader, type RecoveryHistory } from './evidence'
