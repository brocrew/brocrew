import { type RowsUnread, rowsUnreadOnce } from '../../../shared/rows-unread'
import type { AgentState } from '../../../shared/agent-state-contracts'
import type {
  ResumableSessionInfo,
  RunningState,
  UnresumableSessionInfo,
  AdoptionReport,
  ImportedRecording,
  ImportedFromHome,
  RebuiltLedger,
  LedgerStatus,
  WorkflowOutputResult,
  InstructionSourceResult,
  SessionPathTarget,
  RevealResult,
  MessagePathAsk,
  MessagePath,
  MessagePathTarget,
  OpenMessagePathResult,
  ConfigFileResult,
  CommandTail,
  ToolAnswer,
} from '../../../shared/runtime-ipc'
import { onItsWayOut } from './session-slot'
import type { Catalogue } from '../../db/session-store'
import type { LibraryQuery, LibraryPage } from '../../library/session-library'
import type { Provider } from '@brobot2/shared'
import { readWorkflowOutput } from '../../workflow-output'
import { readInstructionSource } from '../../instruction-source'
import type { TurnAsSent } from '../../../shared/turn-as-sent'
import type { ListingReadsHost } from './listing-reads-host'

export class ListingReads {
  constructor(private readonly host: ListingReadsHost) {}

  oneReadPerListing(): {
    /** What this listing could not read: a listing that skipped anything is not kept. */
    readonly unread: RowsUnread
    /** The rows of the asks against agents' rules its cards could not read. */
    readonly asksUnread: number
    readonly stateOf: (sessionId: string) => AgentState
    readonly itsWork: (
      sessionId: string,
    ) => Pick<
      ResumableSessionInfo,
      'named' | 'waitingOnPurpose' | 'namingTaskStatus' | 'startedHereCount' | 'called'
    >
  } {
    const reads = this.host.cardReads()
    const unread = rowsUnreadOnce()
    const ledger = this.host.oneStateLedgerReadPerAnswer(unread)
    const owed = this.host.oneOwedReadPerAnswer(ledger)
    const workOut = this.host.oneStateWorkOutReadPerAnswer(unread)
    const waiting = this.host.oneWaitReadPerAnswer(unread, ledger, workOut)
    const counts = new Map(
      this.host.windowRoutingReads().startedHereCounts() ??
        this.host.deps().store.startedHereCounts(),
    )
    // A stall line names the work done and how often (the conversations), and what grows its cost.
    const timing = this.host.deps().mainThreadWork
    const phase = `runtime listing states, ${String(this.host.replacedCount())} replaced`
    return {
      unread,
      asksUnread: reads.asksUnread,
      stateOf: (sessionId) => {
        this.host.stateSaid().delete(sessionId)
        const done = timing?.start(phase)
        try {
          return this.host.stateOf(sessionId, reads, unread, ledger(sessionId), workOut, owed)
        } finally {
          done?.()
        }
      },
      itsWork: (sessionId) => {
        const startedHereCount = counts.get(sessionId)
        return {
          ...this.host.whatTheListSaysOfItsWork(sessionId, waiting),
          ...(startedHereCount === undefined ? {} : { startedHereCount }),
          called: this.host.listedIdentity(sessionId),
        }
      },
    }
  }

  runningStateOf(sessionId: string): RunningState {
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined) return 'not-running'
    const session = slot.session
    if (session === null) return 'not-running'
    if (onItsWayOut(slot)) {
      return 'not-running'
    }
    return slot.ownerId === null ? 'unwatched' : 'in-a-window'
  }

  unresumableSessions(): UnresumableSessionInfo[] {
    return this.host.theListing().unresumable
  }

  unresumableHalf(
    rows: Catalogue['unresumable'],
    stateOf: ReturnType<ListingReads['oneReadPerListing']>['stateOf'],
    itsWork: ReturnType<ListingReads['oneReadPerListing']>['itsWork'],
  ): UnresumableSessionInfo[] {
    const shown = rows.filter(({ sessionId }) => !this.host.archived().has(sessionId))
    return shown.map((row) => ({
      ...row,
      connectionId: this.host.deps().store.connectionOf(row.sessionId),
      running: this.runningStateOf(row.sessionId),
      ...this.host.workerFields(row.sessionId),
      state: stateOf(row.sessionId),
      ...this.host.providerBlockDisclosure(row.sessionId, row.provider),
      ...itsWork(row.sessionId),
    }))
  }

  adoptSessions(): Promise<AdoptionReport> {
    return this.host.libraryImport().adoptSessions()
  }

  importRecordedSession(sessionId: string): Promise<ImportedRecording> {
    return this.host.libraryImport().importRecordedSession(sessionId)
  }

  stopSweeping(): void {
    return this.host.libraryImport().stopSweeping()
  }

  drainArchiveWork(): Promise<void> {
    return this.host.libraryImport().drainArchiveWork()
  }

  listLibrary(query: LibraryQuery = {}): Promise<LibraryPage> {
    return this.host.libraryImport().listLibrary(query)
  }

  importUserHomeSession(provider: Provider, providerSessionId: string): Promise<ImportedFromHome> {
    return this.host.libraryImport().importUserHomeSession(provider, providerSessionId)
  }

  rebuildLedger(sessionId: string): Promise<RebuiltLedger> {
    return this.host.libraryImport().rebuildLedger(sessionId)
  }

  /** One session's completeness contract, for the surfaces that have to be able to say "behind". */
  status(sessionId: string): LedgerStatus {
    return this.host.deps().store.ledgerStatus(sessionId)
  }

  readWorkflowOutput(sessionId: string, taskId: string): WorkflowOutputResult {
    const unread = rowsUnreadOnce()
    const path = this.host.deps().store.workflowOutputPath(sessionId, taskId, unread)
    if (path === null) return { ok: false, reason: 'no-output', rowsUnread: unread.count }
    const read = readWorkflowOutput(path)
    if (typeof read === 'string') return { ok: false, reason: read, rowsUnread: unread.count }
    return { ok: true, ...read, rowsUnread: unread.count }
  }

  readInstructionSource(sessionId: string, index: number): InstructionSourceResult {
    const session = this.host.slots().get(sessionId)?.session
    if (!session) return { ok: false, reason: 'no-source' }
    return readInstructionSource(session.handle.instructionSources ?? [], index)
  }

  revealPath(sessionId: string, target: SessionPathTarget): RevealResult {
    return this.host.locationAccess().revealPath(sessionId, target)
  }

  resolveMessagePaths(ask: MessagePathAsk): Promise<MessagePath[]> {
    return this.host.locationAccess().resolveMessagePaths(ask)
  }

  openMessagePath(target: MessagePathTarget): Promise<OpenMessagePathResult> {
    return this.host.locationAccess().openMessagePath(target)
  }

  revealMessagePath(target: MessagePathTarget): Promise<RevealResult> {
    return this.host.locationAccess().revealMessagePath(target)
  }

  readConfigFile(sessionId: string, name: string): ConfigFileResult {
    return this.host.locationAccess().readConfigFile(sessionId, name)
  }

  readCommandOutput(
    sessionId: string,
    toolCallId: string,
  ): CommandTail | null | Promise<CommandTail | null> {
    const session = this.host.slots().get(sessionId)?.session
    return session?.handle.commandOutput?.(toolCallId) ?? null
  }

  readToolAnswer(
    sessionId: string,
    toolCallId: string,
  ): ToolAnswer | null | Promise<ToolAnswer | null> {
    const session = this.host.slots().get(sessionId)?.session
    return session?.handle.toolAnswer?.(toolCallId) ?? null
  }

  async turnAsSent(sessionId: string, ordinal: number): Promise<TurnAsSent> {
    try {
      return await this.host.conversationInspection().readTurnAsSent(sessionId, ordinal)
    } catch (error) {
      return { found: false, why: `The provider’s record could not be read: ${String(error)}` }
    }
  }
}
