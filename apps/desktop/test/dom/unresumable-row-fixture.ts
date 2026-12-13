import type { UnresumableSessionInfo } from '../../src/shared/runtime-ipc'

/** One fictional idle Codex conversation the host lists as not resumable. */
export const unresumableRow = (id: string): UnresumableSessionInfo => ({
  sessionId: id,
  provider: 'codex',
  cwd: '/fictional',
  profileId: 'recipe-worker',
  status: 'idle',
  state: { is: 'idle' },
  named: null,
  running: 'not-running',
  updatedAt: 1,
  reason: 'no-provider-session',
  adoptedAt: null,
  hasTranscript: true,
  foundInUserHome: false,
  restoredFromBundle: false,
  lastEnding: null,
})
