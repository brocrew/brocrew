import type { RecordedSession } from '../../src/main/db/session-store'

/**
 * One recorded conversation of a fictional library, in the shape `recorded()` hands back: ours,
 * idle, readable, named by its provider.
 */
export const aRecordedSession = (over: Partial<RecordedSession> = {}): RecordedSession => ({
  sessionId: 'sess_1',
  provider: 'claude',
  providerSessionId: 'th_1',
  cwd: '/work/alpha',
  status: 'idle',
  profileId: 'default',
  adoptedAt: null,
  hasTranscript: true,
  // 222 — the same discipline: the store derives it from the turn table on the way out, so a
  // fixture states it rather than inferring it from `status`.
  lastEnding: 'completed',
  // ⚠️ **Set here rather than derived from the two fields above** (154). `session-store.ts`
  // computes it from `adopted_at` and `profile_id` on the way out; a test helper that worked it
  // out a second time would be the duplicate `032` just removed, wearing a fixture's clothes.
  foundInUserHome: false,
  // The same rule for 214 §1's second provenance: the store computes it from `restored_at`, and
  // a fixture that inferred it would be that duplicate again.
  restoredFromBundle: false,
  derived: 'current',
  createdAt: 1_000,
  updatedAt: 2_000,
  unresumableReason: null,
  // ⚑ D-017 · R10 — stated, not derived, for `foundInUserHome`'s reason above; the library reads
  // no such field, and a row here is an ordinary one its provider named.
  neverStarted: false,
  child: null,
  ...over,
})
