import type { RecordedSession } from '../../src/main/db/session-store'

/** One recorded conversation of a fictional library: ours, idle, readable, named by its provider. */
export const aRecordedSession = (over: Partial<RecordedSession> = {}): RecordedSession => ({
  sessionId: 'sess_1',
  provider: 'claude',
  providerSessionId: 'th_1',
  cwd: '/work/alpha',
  status: 'idle',
  profileId: 'default',
  adoptedAt: null,
  hasTranscript: true,
  lastEnding: 'completed',
  foundInUserHome: false,
  restoredFromBundle: false,
  derived: 'current',
  createdAt: 1_000,
  updatedAt: 2_000,
  unresumableReason: null,
  // ⚑ D-017 · R10 — it has a provider id (`th_1`), so its provider named it.
  neverStarted: false,
  child: null,
  ...over,
})
