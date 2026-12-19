import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import type { AgentIdentity, ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import { anIdentity } from '../dom/identity-fixture'

/** An identity as the roster reads it, made at 0, with the name a person gave it or none. */
export const plainIdentity = (slug: string, displayName: string | null): AgentIdentity =>
  anIdentity(slug, { displayName, createdAt: 0 })

/** The default identity, a project manager a person named and an unnamed worker, made fresh. */
export const threeIdentities = (): AgentIdentity[] => [
  plainIdentity(DEFAULT_PROFILE_ID, null),
  plainIdentity('project-manager', 'Project manager'),
  plainIdentity('worker', null),
]

/** An ended, resumable Claude conversation `sess_<n>`, run as `profileId` and updated at `n`. */
export const endedRow = (n: number, profileId: string | null): ResumableSessionInfo =>
  ({
    sessionId: `sess_${n}`,
    provider: 'claude',
    ref: { provider: 'claude', sessionId: `th_${n}`, cwd: '/w/one', rotation: 0 },
    cwd: '/w/one',
    status: 'ended',
    running: 'not-running',
    state: { is: 'idle' },
    approvalMode: 'ask',
    profileId,
    reasoningEffort: null,
    model: null,
    planMode: null,
    adoptedAt: null,
    hasTranscript: true,
    lastEnding: 'completed',
    child: null,
    updatedAt: n,
    resumeRefusal: null,
  }) as ResumableSessionInfo
