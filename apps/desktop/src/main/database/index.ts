export type { WorkspaceFactsReader } from './contracts'
export type { CompactionFacts } from './lifecycle'
export { inspectCompaction, writeCompactedWorkspace } from './sqlite/lifecycle/workspace-compaction'
export { createHistoryReader, type RecoveryHistory } from './evidence'
