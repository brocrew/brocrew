import type { LibraryEntry } from '../../src/shared/runtime-ipc'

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
