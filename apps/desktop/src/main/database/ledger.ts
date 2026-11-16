import type { Provider, SessionStatus, TurnEnding } from '@brobot2/shared'
import type { parseSessionRef } from '@brobot2/runtime'
import type { ChildDescent } from '../adopt/discover-sessions'
import type { DerivedState } from '../../shared/runtime-ipc'

type TurnEndReason = TurnEnding

export interface ResumableSession {
  sessionId: string
  provider: Provider
  /** The parsed provider ref — a row without one is not returned at all. */
  ref: ReturnType<typeof parseSessionRef>
  cwd: string
  status: SessionStatus
  /** Null only for rows written before the column existed; never guessed. */
  approvalMode: 'ask' | 'auto' | null
  /** Null for rows written before profiles could be chosen — they ran in the default one. */
  profileId: string | null
  reasoningEffort: string | null
  model: string | null
  planMode: boolean | null
  planEndedAt: number | null
  modelOrEffortSetByAPersonAt: number | null
  reportedModel: string | null
  reportedEffort: string | null
  adoptedAt: number | null
  hasTranscript: boolean
  lastEnding: TurnEndReason | null
  child: ChildDescent | null
  resumeRefusal: string | null
  homeRefusal: string | null
  restoredFromBundle: boolean
  /** When the session began — the provider's own time for an adopted one. */
  createdAt: number
  updatedAt: number
}

export interface LiveSessionRow {
  sessionId: string
  /** Null for rows written before profiles could be chosen — they ran in the default one. */
  profileId: string | null
  /** Null only for rows written before the column existed; never guessed. */
  approvalMode: 'ask' | 'auto' | null
  /** The parsed ref, or null while the provider has not named this conversation yet. */
  ref: ReturnType<typeof parseSessionRef> | null
  model: string | null
  reasoningEffort: string | null
}

export interface UnresumableSession {
  sessionId: string
  provider: Provider
  cwd: string
  status: SessionStatus
  profileId: string | null
  adoptedAt: number | null
  updatedAt: number
  hasTranscript: boolean
  foundInUserHome: boolean
  restoredFromBundle: boolean
  lastEnding: TurnEndReason | null
  /** Plain-language why, from the row itself — never a guess. */
  reason: string
}

export interface RecordedSession {
  /** Our id for the row. */
  sessionId: string
  provider: Provider
  providerSessionId: string | null
  cwd: string
  status: SessionStatus
  profileId: string | null
  adoptedAt: number | null
  hasTranscript: boolean
  foundInUserHome: boolean
  restoredFromBundle: boolean
  derived: DerivedState | null
  lastEnding: TurnEndReason | null
  createdAt: number
  updatedAt: number
  /** Why it cannot be reopened, or null when it can — the same answer the reopen list gives. */
  unresumableReason: string | null
  neverStarted: boolean
  child: ChildDescent | null
}

export interface SessionCatalogue {
  find(sessionId: string): Promise<ResumableSession | null>
  findLive(sessionId: string): Promise<LiveSessionRow | null>
  resumable(): Promise<ResumableSession[]>
  unresumable(): Promise<UnresumableSession[]>
  recorded(): Promise<RecordedSession[]>
  recordedOne(sessionId: string): Promise<RecordedSession | null>
}
