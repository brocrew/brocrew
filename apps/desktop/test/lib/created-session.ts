import type { CreatedSession } from '../../src/shared/runtime-ipc'

/** A session a launch answered with, which always has its texts. */
export type CreatedSessionWithItsTexts = CreatedSession & {
  instructions: NonNullable<CreatedSession['instructions']>
}

/**
 * A session a window asked for, with nothing extra told, no queue, and nobody commanding it. A
 * test names only what it is about (`createdSession({ sessionId: 'sess_a', provider: 'codex' })`);
 * everything else is the same quiet claude session every fixture wants.
 *
 * It imports no database, so render and DOM tests can use it.
 */
type Overrides = Omit<Partial<CreatedSession>, 'config'> & {
  /** Only the keys that differ; the rest stay the default claude config. */
  config?: Partial<CreatedSession['config']>
}

export function createdSession({
  config,
  ...overrides
}: Overrides = {}): CreatedSessionWithItsTexts {
  return {
    hasACommander: false,
    // 523 · a conversation a window started: it is not handed back, it is ended.
    startedWithoutAWindow: false,
    mayHandItBack: false,
    sessionId: 'sess_1',
    provider: 'claude',
    cwd: '/work',
    providerHome: '/homes/claude',
    profileId: 'default',
    settings: {
      model: null,
      pendingModel: null,
      reasoningEffort: null,
      pendingReasoningEffort: null,
      planMode: false,
      pendingPlanMode: null,
    },
    // Nothing waiting: a session cannot have a queued message before it has run a turn (077).
    queued: [],
    liveness: { state: 'live', since: 1_700_000_000_000 },
    config: {
      home: '/homes/claude',
      homeEnv: 'CLAUDE_CONFIG_DIR',
      model: 'claude-sonnet-5',
      authNote: null,
      files: [],
      ...config,
    },
    approvalMode: 'ask',
    pendingApprovalMode: null,
    approvalNote: 'approvals: ask',
    blanketGrants: [],
    planNeedsGoAhead: false,
    ref: { provider: 'claude', sessionId: 'th_1', cwd: '/work', rotation: 0 },
    // ⚠️ Empty by default, and that is the assertion every OTHER test makes (158): a session told
    // nothing renders no instructions block at all, so every mount that does not opt in is also a
    // negative test for the empty case.
    instructions: {
      injected: [],
      agentMemory: [],
      provider: [],
      refused: [],
      note: '',
      recallsReported: false,
      writesReported: false,
      composed: null,
    },
    ...overrides,
  }
}
