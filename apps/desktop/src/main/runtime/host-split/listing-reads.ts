import { type RowsUnread, rowsUnreadOnce } from '../../db/rows-unread'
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
import type { LibraryQuery, LibraryPage } from '../../library/session-library'
import type { Provider } from '@brobot2/shared'
import { readWorkflowOutput } from '../../workflow-output'
import { readInstructionSource } from '../../instruction-source'
import type { TurnAsSent } from '../../../shared/turn-as-sent'
import type { ListingReadsHost } from './listing-reads-host'

export class ListingReads {
  constructor(private readonly host: ListingReadsHost) {}

  /**
   * ⚑ **D-017b · the state each row of a listing draws — {@link stateOf}, the derivation
   * `list_agents` states from** (D-017 · R11), so the window's one list and an agent's list cannot
   * say two things about one conversation. ⚑ The reads every card shares ({@link cardReads}) are
   * read once per listing; each row then costs its own ledger's narrow reads (who owes it the next
   * move), ⚑ D-036 · the work it gave out (one indexed probe when it gave none, one fold per
   * conversation it gave work to when it did, nothing once another took its place), and nothing
   * else. ⚑ And the work each row names and its wait on purpose ({@link whatTheListSaysOfItsWork}),
   * whose composition reads those same two memos.
   */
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
      'named' | 'waitingOnPurpose' | 'namingTaskStatus' | 'startedHereCount'
    >
  } {
    const reads = this.host.cardReads()
    const unread = rowsUnreadOnce()
    // ⚑ **F036 · one fold of each ledger for the whole listing** — a row's own wait reads, and the
    // same ledger again as an asker of another row's owed answers ({@link oneOwedReadPerAnswer}).
    const ledger = this.host.oneStateLedgerReadPerAnswer(unread)
    const owed = this.host.oneOwedReadPerAnswer(ledger)
    const workOut = this.host.oneStateWorkOutReadPerAnswer(unread)
    const waiting = this.host.oneWaitReadPerAnswer(unread, ledger, workOut)
    const counts = new Map(
      this.host.windowRoutingReads().startedHereCounts() ??
        this.host.deps().store.startedHereCounts(),
    )
    return {
      unread,
      asksUnread: reads.asksUnread,
      stateOf: (sessionId) => {
        // ⚑ **D-019 · the window that asked holds this word now, not the last one pushed**, so the
        // next word derived for this row is pushed whatever it is ({@link stateSaid}).
        this.host.stateSaid().delete(sessionId)
        return this.host.stateOf(sessionId, reads, unread, ledger(sessionId), workOut, owed)
      },
      itsWork: (sessionId) => {
        const startedHereCount = counts.get(sessionId)
        return {
          ...this.host.whatTheListSaysOfItsWork(sessionId, waiting),
          ...(startedHereCount === undefined ? {} : { startedHereCount }),
        }
      },
    }
  }

  /**
   * 🔴 **What this host is doing with one recorded row, right now** (421, from HO-023 §2.3).
   *
   * ⛔ **Only the slot map can answer it, and `418` assumed the row could.** `ResumableSessionInfo`
   * carries `status`, and a live conversation's is non-terminal — so *"non-terminal means we are
   * running it"* reads as free. ⚠️ It is false in the direction that matters: `settleOrphanRuns`
   * settles a crashed run to **`idle`**, and a conversation that was open and not mid-turn when the
   * app died was already `idle` and is never touched at all. A rail keyed on the column would offer
   * *"take it over"* on every row a power cut left behind, and every one of those take-overs would
   * be refused `not-running`. ⚑ **The pair is asserted** in `a-live-conversation-is-never-drawn-as-ended.test.ts`:
   * two rows reading `idle`, one running and one not.
   *
   * ⚠️ **A slot that is not REGISTERED yet, and one that is on its way out, both read
   * `not-running`, and that is a ruling rather than a rounding.** Neither can be claimed — the
   * claim door refuses them by name, `still-opening` and `still-closing` — and for the second one
   * the reopen is the gesture that WORKS: `075` made `resumeSession` wait a teardown out and then
   * reopen. ⛔ Reporting them as running would take away the one gesture that gets a person back
   * into the conversation, to name a state that is already ending.
   *
   * ⚑ **`509` gave this word a SIBLING rather than a fourth arm** — the session's liveness
   * ({@link livenessFor}). ⛔ This one answers *who is LOOKING* and nothing else, which is why a
   * working agent and a wedged one are both `unwatched`; the sibling answers *is it still
   * producing*. ⚠️ A fourth arm here would have moved every question this field already answers —
   * `look` asks it *may I claim it*, and the window asks it *which of four words*.
   */
  runningStateOf(sessionId: string): RunningState {
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined) return 'not-running'
    const session = slot.session
    if (session === null) return 'not-running'
    if (onItsWayOut(slot)) {
      return 'not-running'
    }
    // ⛔ **336's field, and the whole of the discriminant.** `null` is a conversation nobody owns —
    // which is what every agent-started one is, because `giveWork` passes no sink — and it is
    // the only state in which `claimSession` admits anybody.
    return slot.ownerId === null ? 'unwatched' : 'in-a-window'
  }

  /**
   * The recorded sessions the list must still show, with why each cannot be reopened. Dropping
   * them would be the same silence the resume feature exists to end: "I closed a chat, where did
   * it go?" deserves an answer even when the answer is "it never got far enough to come back".
   */
  unresumableSessions(): UnresumableSessionInfo[] {
    return this.host.theListing().unresumable
  }

  unresumableHalf(
    stateOf: ReturnType<ListingReads['oneReadPerListing']>['stateOf'],
    itsWork: ReturnType<ListingReads['oneReadPerListing']>['itsWork'],
  ): UnresumableSessionInfo[] {
    // ⚑ **Both halves carry it** (421), for the reason the wire shape states: a live Claude session
    // is in THIS list for the whole of its first turn, because it has no `external_ref` until the
    // provider's init arrives.
    const shown = this.host
      .deps()
      .store.unresumable()
      .filter(({ sessionId }) => !this.host.archived().has(sessionId))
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

  fillQuestionCopies(): void {
    return this.host.libraryImport().fillQuestionCopies()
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

  /**
   * The file a dynamic workflow wrote (108) — looked up, then read.
   *
   * ⚠️ **Two steps, and the split is the whole security boundary.** The path is resolved from THIS
   * app's ledger (`workflowOutputPath`), and only then handed to a reader that decides whether it
   * will open it (`readWorkflowOutput`). The renderer contributes a session id and a task id and
   * nothing else. See `workflow-output.ts` for what the second step refuses and why.
   *
   * A run with no recorded output is `no-output` rather than an error: 107 put "Open output →" on
   * the finished footer only when the run reported one, so reaching here without one means the
   * ledger and the screen disagree — which the viewer should say, not throw. ⚠️ Or, since `697`, that
   * the row which reported it could not be read: `rowsUnread` says how many such rows were skipped.
   */
  readWorkflowOutput(sessionId: string, taskId: string): WorkflowOutputResult {
    // ⚑ 697 · `676` §5: the torn rows this answer's read passed over, counted on every arm.
    const unread = rowsUnreadOnce()
    const path = this.host.deps().store.workflowOutputPath(sessionId, taskId, unread)
    if (path === null) return { ok: false, reason: 'no-output', rowsUnread: unread.count }
    const read = readWorkflowOutput(path)
    if (typeof read === 'string') return { ok: false, reason: read, rowsUnread: unread.count }
    return { ok: true, ...read, rowsUnread: unread.count }
  }

  /**
   * **One file the provider said it loaded, read now** (356 §2).
   *
   * ⚠️ **Two steps, and the split is the security boundary**, exactly as it is one method above: the
   * list comes off the live handle — the provider's own answer, the same list the panel drew — and
   * only then is a row of it handed to a reader that decides whether it will open it. The renderer
   * contributes a session id and a POSITION, and nothing else. See `main/instruction-source.ts`.
   *
   * ⛔ **A session with no live handle answers `no-source` rather than throwing.** The provider list
   * is read off the handle every time it is disclosed, so a panel showing provider rows is a panel
   * with a handle behind it; reaching here without one means the screen and the host disagree, which
   * the viewer should say rather than crash on.
   */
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

  /**
   * **What one running command has printed** (300) — see {@link SessionHandle.commandOutput}.
   *
   * ⛔ **`null` for every reason there could be one, and the caller must not be able to tell them
   * apart.** No live session, an adapter that does not stream, a call this session never made, a
   * buffer already evicted — all of them mean *"this app is not holding a tail for that command"*,
   * which is one fact and one sentence on the card. ⚠️ Distinguishing them would be telling the user
   * about our bookkeeping instead of about their command (`067`'s ruling on a missing image path,
   * applied to a different absence).
   *
   * ⚑ **No allowlist, and none is needed** — unlike `readChildWork`, which is checked against the
   * ledger because it opens a FILE. This reads a map the adapter keyed by ids it minted itself: an
   * id that names nothing in it answers `null`, and there is no directory, path or process for a
   * guessed string to reach.
   */
  readCommandOutput(sessionId: string, toolCallId: string): CommandTail | null {
    const session = this.host.slots().get(sessionId)?.session
    // ⚠️ **Bound to the handle, not extracted from it** — `stopBackgroundWork`'s own note two
    // thousand lines down records why: an adapter method reads `this`.
    return session?.handle.commandOutput?.(toolCallId) ?? null
  }

  /**
   * **The whole of what one tool answered** (462) — see `SessionHandle.toolAnswer`.
   *
   * ⛔ **`null` for every reason there could be one, and the caller must not be able to tell them
   * apart** — `readCommandOutput`'s ruling one method up, and the reasons here are: no live session
   * (which is every replayed conversation), an adapter that holds nothing for that kind of receipt,
   * a call this session never made, and a hold the ceiling evicted. ⚠️ All of them mean *"this app
   * is not holding the answer for that call"*, which is ONE fact and one sentence on the panel.
   *
   * ⚑ **No allowlist, and none is needed** — the same argument, unchanged: this reads a map the
   * adapter keyed by ids the PROVIDER minted, and there is no directory, path or process for a
   * guessed string to reach.
   */
  readToolAnswer(sessionId: string, toolCallId: string): ToolAnswer | null {
    const session = this.host.slots().get(sessionId)?.session
    // ⚠️ **Bound to the handle for the reason one method up states**: an adapter method reads `this`.
    return session?.handle.toolAnswer?.(toolCallId) ?? null
  }

  /**
   * 🔴 **W4.164 · F093 R1 — one message's turn as the model got it**, read from the provider's own
   * file (`archive/turn-as-sent.ts`): the message at `ordinal` in this conversation's ledger, as
   * BroBot handed it over, with what the provider sent beside it.
   *
   * ⚑ **The message is found by the exact text BroBot handed over** (`user_turn.sent`, F093 R2) —
   * and after the earlier messages of the same provider conversation with that same text, each of
   * which takes its own record first, by whichever rule finds it (W4.204): a `/clear` or a new
   * thread starts a new provider conversation, and its file starts again. Several messages
   * delivered as one turn are one text. ⚑ A turn this app read from the provider's record itself
   * (`provider_transcript`, a conversation adopted from a provider's home) is found by the text its
   * importer took from it, as exactly. ⛔ **W4.172 · a message
   * with neither** — handed over before this app kept the text, or one that handed no words over —
   * is said not to be findable, never found by its words; and so is one an earlier message with the
   * same words and neither could be confused with.
   *
   * ⚑ **Which file**: the provider's own record of the provider conversation the turn was in
   * (`nativeTranscriptPath`) — for Codex, the rollout its state database names, which is read through
   * a private copy of that database — and only when it is in this conversation's home
   * (`isTheProvidersRecord`). Nothing else holds a copy, so a file that is gone is said to be gone.
   *
   * ⛔ **Read only, a page at a time**, yielding between pages, and every failure an answer.
   */
  async turnAsSent(sessionId: string, ordinal: number): Promise<TurnAsSent> {
    try {
      return await this.host.conversationInspection().readTurnAsSent(sessionId, ordinal)
    } catch (error) {
      return { found: false, why: `The provider’s record could not be read: ${String(error)}` }
    }
  }
}
