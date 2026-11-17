import type { Provider, SessionStatus, TurnEnding } from '@brobot2/shared'
import type { parseSessionRef } from '@brobot2/runtime'
import type { ChildDescent } from '../adopt/discover-sessions'
import type { DerivedState, HistoryWindow } from '../../shared/runtime-ipc'
import type { TranscriptEvent } from '../../shared/conversation-events'
import type { DigestRow, PersistedEvent } from '../db/ledger-row-types'
import type { AncestryContext } from '../db/work-ancestry-reader'
import type { LedgerWalk } from '../../shared/question-contracts'
import type { HumanAnswers, HumanFinalContext } from '../../shared/human-answer-contracts'
import type { ThreadLeadRow } from '../db/thread-lead-reader'
import type { DigestReading } from '../../shared/digest'
import type { LeftRunning, OpenTurn, TurnAsItEnded } from '../db/turn-evidence-read'

export type {
  WindowStoreReader,
  WindowReadQuery,
  WindowReadResult,
} from '../db/window-read-protocol'
export type { WorkSearchReader } from '../db/work-search-reader'
export type { WorkSearchQuery, WorkSearchResult } from '../../shared/work-search'
export type {
  FilesLibraryReader,
  FilesLibraryRequest,
  FilesLibraryResult,
  LibraryReadContext,
} from '../../shared/files-library'
export type { LimitsReadInput, LimitsReadResult } from '../db/limits-read-protocol'
export type {
  TeamProfileGraphReader,
  TeamProfileGraphRequest,
  TeamProfileGraphResult,
  TeamProfileGraphReadContext,
} from '../../shared/team-profile-graph'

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

export interface LedgerWindowQuery {
  /** How many turns to take, counting back. At least one is always taken when one exists. */
  turns: number
  maxEvents: number
  before?: number
}

/** One page of a session's ledger, and enough to ask for the page before it. */
export interface LedgerWindow {
  entries: PersistedEvent[]
  from: number
  /** Whether any event exists below `from`. The cursor's "there is more", read rather than guessed. */
  hasOlder: boolean
  turnAligned: boolean
  toolsInForce?: PersistedEvent
}

export interface LedgerPages {
  eventsFrom(sessionId: string, fromOrdinal: number, limit: number): Promise<PersistedEvent[]>
}

export interface LedgerHistory extends LedgerPages {
  newestOfType(
    sessionId: string,
    type: TranscriptEvent['type'],
    before?: number,
    from?: number,
  ): Promise<PersistedEvent | null>
  turnWindow(sessionId: string, options: LedgerWindowQuery): Promise<LedgerWindow>
  ancestryContext(
    sessionId: string,
    page: readonly PersistedEvent[],
    through: number,
    budget: number,
  ): Promise<AncestryContext>
}

export interface LedgerAnswers {
  latestHumanAnswers(sessionId: string): Promise<HumanAnswers>
  humanFinalsInWindow(
    sessionId: string,
    from: number,
    through: number,
  ): Promise<ReadonlyMap<number, HumanFinalContext>>
  threadLeadRows(
    sessionId: string,
    leadsOpenWith: string,
    before?: number,
    historicalLeadsOpenWith?: string,
    fromOrdinal?: number,
  ): Promise<readonly ThreadLeadRow[]>
}

export interface LedgerTurns {
  whatACrashLeftRunning(running: ReadonlySet<string>): Promise<readonly LeftRunning[]>
  theOpenTurn(sessionId: string): Promise<OpenTurn | null>
  theNewestTurn(sessionId: string): Promise<string | null>
  aLifeOpenedTheTurn(
    sessionId: string,
    turnId: string,
    life: { readonly generation: number; readonly launched: number },
  ): Promise<boolean>
  howATurnEnded(sessionId: string, turnId: string): Promise<TurnAsItEnded | null>
  whereItWasRouted(sessionId: string, requestId: string): Promise<number | null>
  whatBecameOfAMessage(
    sessionId: string,
    messageId: string,
  ): Promise<'sent' | 'ended' | 'waiting' | 'absent'>
}

export interface LedgerActivity {
  activityWindow(from: number, to: number): Promise<LedgerWalk<DigestRow>>
  digestWindow(from: number, to: number): Promise<LedgerWalk<DigestRow>>
}

export interface HistoryAncestrySeed {
  readonly from: number
  readonly through: number
  readonly context: AncestryContext
}

export interface HistoryAncestryEffect {
  readonly rows: readonly PersistedEvent[]
  readonly epoch: AncestryContext['epochs'][number]
  readonly seed: HistoryAncestrySeed
}

export type LedgerHistoryPageOutcome =
  | { readonly ok: true; readonly page: HistoryWindow; readonly ancestry?: HistoryAncestryEffect }
  | { readonly ok: false; readonly error: unknown; readonly ancestry?: HistoryAncestryEffect }

export interface LedgerHistoryPages {
  read(
    sessionId: string,
    options: LedgerWindowQuery,
    seed?: HistoryAncestrySeed,
  ): Promise<LedgerHistoryPageOutcome>
}

export interface LedgerDigest {
  read(from: number, to: number): Promise<DigestReading>
}

export type LedgerAttachmentOutcome =
  | { readonly kind: 'missing' }
  | {
      readonly kind: 'recorded'
      readonly row: LiveSessionRow
      readonly history: LedgerHistoryPageOutcome
    }

export interface LedgerAttachments {
  read(
    sessionId: string,
    options: LedgerWindowQuery,
    seed?: HistoryAncestrySeed,
  ): Promise<LedgerAttachmentOutcome>
}
