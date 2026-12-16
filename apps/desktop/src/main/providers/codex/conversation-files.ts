import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { ownsRecord, newestStateDatabase } from './native-record'
import { readCodexRolloutPaths } from './native-database'
import type { ProviderSessionOf } from '../../db/conversation-tree'
import {
  isOneSegment,
  providerFilesOf,
  type ProviderFile,
  type MemoryNote,
} from '../../conversation-file-io'
/** The rollout Codex's thread index names for each of `ids`, read from one copy of the index. */
function codexRolloutsOf(home: string, ids: readonly string[]): Map<string, string> {
  const state = ids.length === 0 ? null : newestStateDatabase(home)
  if (state === null) return new Map()
  return readCodexRolloutPaths(state, ids) ?? new Map()
}
export function filesOf(home: string, sessions: readonly ProviderSessionOf[]): ProviderFile[] {
  const ids = sessions.map(({ sessionId }) => sessionId).filter(isOneSegment)
  const rollouts = codexRolloutsOf(home, ids)
  return providerFilesOf(home, sessions, ({ sessionId }) => {
    const paths: string[] = []
    const rollout = rollouts.get(sessionId) ?? null
    if (rollout !== null && existsSync(rollout) && ownsRecord(home, rollout)) paths.push(rollout)
    paths.push(join(home, 'generated_images', sessionId))
    return paths
  })
}

export function memoryNotesOf(): MemoryNote[] {
  return []
}
