import {
  readCodexDiscovery as discovery,
  readCodexRolloutPath as rolloutPath,
  readCodexRolloutPaths as rolloutPaths,
} from './sqlite/evidence/codex'
import type { CodexDiscoveryRecords } from './contracts'

export type { CodexDiscoveryRecords, CodexThreadRow } from './contracts'

export async function readCodexDiscovery(state: string): Promise<CodexDiscoveryRecords | null> {
  return discovery(state)
}

export async function codexRolloutPath(state: string, threadId: string): Promise<string | null> {
  return rolloutPath(state, threadId)
}

export async function codexRolloutsOf(
  state: string,
  ids: readonly string[],
): Promise<Map<string, string> | null> {
  if (ids.length === 0) return new Map()
  return rolloutPaths(state, ids)
}
