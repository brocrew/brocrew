import type { ResumableSessionInfo, UnresumableSessionInfo } from '../../../shared/runtime-ipc'
import type { RunningConversation } from '../composables/useWhoCalledWhom'
import type { UsageTotals } from '../composables/useConnectionUsage'
import { totalMemoryWords } from './agent-panel'
import type { ListedConversation } from './conversation-list'
import { isWorking } from './who-is-idle'

/**
 * The agents open: each listed conversation whose provider process the host says is running, in
 * the list's order, with the list's state and what the host row says it runs on. The Mac's rail
 * and the phone's Status page both count and draw these.
 */
export function agentsOpen(
  listed: readonly ListedConversation[],
  host: readonly (ResumableSessionInfo | UnresumableSessionInfo)[],
): RunningConversation[] {
  const live = new Map(
    host
      .filter((row) => row.running !== 'not-running')
      .map(
        (row) =>
          [
            row.sessionId,
            {
              provider: row.provider,
              connectionId: row.connectionId ?? null,
              ...('model' in row ? { model: row.model, reasoningEffort: row.reasoningEffort } : {}),
            },
          ] as const,
      ),
  )
  return listed.flatMap(({ sessionId, state }) => {
    const life = live.get(sessionId)
    return life === undefined ? [] : [{ sessionId, ...life, state }]
  })
}

/** How many agents are open and working, and the memory their processes hold. */
export function agentTotals(
  rows: readonly RunningConversation[] | null,
  memory: ReadonlyMap<string, number>,
  unmeasured: string | null,
): UsageTotals {
  if (rows === null) return { open: null, working: null, memory: null, unmeasured: null }
  return {
    open: rows.length,
    working: rows.filter((row) => isWorking(row.state)).length,
    // Where main could measure no process, the memory says so as the agent cards do.
    memory: totalMemoryWords(rows, memory, unmeasured),
    unmeasured,
  }
}
