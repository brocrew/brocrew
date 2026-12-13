import { listedConversationRow } from '../../src/renderer/src/lib/conversation-row-view'
import type { RailRow } from '../../src/renderer/src/composables/useRailRows'
import type { LibraryEntry } from '../../src/shared/runtime-ipc'

export function phoneConversationRows(count: number): RailRow[] {
  return Array.from({ length: count }, (_, i) => ({
    sessionId: `conversation-${i + 1}`,
    section: 'agents',
    brobot: false,
    facets: { doing: 'working' },
    standing: 'working',
    label: `Conversation ${i + 1}`,
    named: null,
    word: 'working',
    provider: null,
    place: null,
    opening: null,
    elsewhere: false,
  }))
}

export function phoneWorkerRows(): RailRow[] {
  return [1, 2].map((number) =>
    listedConversationRow(
      {
        sessionId: `worker-${number}`,
        label: 'Worker',
        identity: 'worker',
        provider: 'claude',
        state: { is: 'active' },
        named: number === 1 ? { label: 'W6', title: 'Worker notes' } : null,
        place: null,
        inAnotherWindow: false,
        updatedAt: 0,
        worker: { identity: 'worker', giver: 'parent', number, bornAs: 'worker' },
      },
      null,
      null,
    ),
  )
}

export function phoneStarredEntry(recordId: string | null, title: string): LibraryEntry {
  return {
    id: recordId ?? 'claude:provider-only',
    recordId,
    provider: 'claude',
    providerSessionId: recordId === null ? 'provider-only' : null,
    cwd: '/work/fictional',
    title,
    preview: '',
    createdAt: 0,
    updatedAt: 0,
    bytes: null,
    origin: recordId === null ? 'user-home' : 'ours',
    onDisk: true,
    readable: true,
    derived: null,
    lastEnding: null,
    unresumableReason: null,
    child: null,
  }
}
