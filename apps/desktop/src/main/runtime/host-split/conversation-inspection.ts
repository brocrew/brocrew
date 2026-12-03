import type { RuntimeHostDeps } from '../host-dependencies'
import { WorkAncestryRead } from '../work-ancestry'
import type { ResumableSession, SessionStore, ThreadLeadRow } from '../../db/session-store'
import type { LiveHistoryState } from './hosted-session'
import type { RowsUnread } from '../../../shared/rows-unread'
import { type WindowReadQuery, type WindowReadResult } from '../../database/window-read-protocol'
import { WindowReadUnavailable } from '../../database/window-reads'
import { providerDefinitions } from '../../providers/index'
import { transcriptMessageForDisplay } from '../../providers/error-presentation'
import { isTheProvidersRecord, readLines } from '../../archive/native-file'
import { readingATurn } from '../../archive/turn-as-sent'
import type { TurnAsked, TurnAsSent } from '../../../shared/turn-as-sent'
import {
  HISTORY_WINDOW_MAX_EVENTS,
  HISTORY_WINDOW_TURNS,
  type ChildWorkInput,
  type ChildWorkResult,
  type HistoryWindow,
  type ChildStateResult,
  type ChildSendResult,
} from '../../../shared/runtime-ipc'
import { takesAContextMessage } from '../../../shared/provider-snapshots'
import { HISTORICAL_LEADS_OPEN_WITH, LEADS_OPEN_WITH } from '../codex-lead'
import type { SessionSlot } from './session-slot'
import {
  type SessionHandle,
  capabilitiesFor,
  type ChildThreadState,
  childInputRefusal,
} from '@brobot2/runtime'
import type { Caller } from '../conversation-caller'

/**
 * ⚑ **W4.203 · how far back a conversation's ledger is looked through for its newest context
 * reading, the first time a read names it** (`RuntimeHost.lastContextOf`). A conversation this app
 * runs records one with every reply its provider makes, so its newest sits within the last few
 * dozen rows; the bound is what keeps a ledger that holds none from being walked whole.
 */
const CONTEXT_LOOKBACK_ROWS = 2_000

/** The page a start nobody hands on carries: nothing, and everything before `next` still to read. */
function noPageBefore(next: number): HistoryWindow {
  return { entries: [], from: next, hasOlder: next > 0, turnAligned: true }
}

/**
 * A page of a conversation's turns and the work-ancestry context that reads it. A live
 * conversation's seed stands in for the context when it covers this very page.
 */
export function readHistoryPage(
  store: Pick<SessionStore, 'turnWindow' | 'ancestryContext'>,
  sessionId: string,
  options: { before?: number; turns?: number },
  seed?: LiveHistoryState['ancestrySeed'],
) {
  const window = store.turnWindow(sessionId, {
    turns: options.turns ?? HISTORY_WINDOW_TURNS,
    maxEvents: HISTORY_WINDOW_MAX_EVENTS,
    ...(options.before === undefined ? {} : { before: options.before }),
  })
  const through = window.entries.at(-1)?.ordinal ?? -1
  const context =
    seed?.from === window.from && seed.through === through
      ? seed.context
      : store.ancestryContext(sessionId, window.entries, through, HISTORY_WINDOW_MAX_EVENTS)
  return { window, through, context }
}

/** How many lines, ledger rows or archived frames one page of a turn's reading takes (W4.164). */
const TURN_AS_SENT_PAGE = 2_000

type InspectionStore = Pick<
  SessionStore,
  | 'find'
  | 'eventsFrom'
  | 'recordedOne'
  | 'turnWindow'
  | 'ancestryContext'
  | 'humanFinalsInWindow'
  | 'latestHumanAnswers'
  | 'workflowAgentTask'
  | 'reportedSubAgent'
  | 'workflowAgentIds'
  | 'threadLeadRows'
>

type InspectionDeps = Pick<
  RuntimeHostDeps,
  'nativeTranscriptPath' | 'providerSnapshot' | 'windowReader'
> & { store: InspectionStore }

interface InspectionOperations {
  providerHomeFor(row: Pick<ResumableSession, 'adoptedAt' | 'profileId' | 'provider'>): string
  liveSessionForHistory(sessionId: string): LiveHistoryState | null | undefined
  freshWindowQuery<T>(
    query: WindowReadQuery,
    compose: (result: WindowReadResult) => T,
    signal?: AbortSignal,
  ): Promise<T>
  slotOf(sessionId: string): SessionSlot | undefined
  assertMayControl(slot: SessionSlot, by: Caller): void
}

export class ConversationInspection {
  constructor(
    private readonly deps: InspectionDeps,
    private readonly ops: InspectionOperations,
  ) {}

  async readTurnAsSent(sessionId: string, ordinal: number): Promise<TurnAsSent> {
    const row = this.deps.store.find(sessionId)
    if (row === null) {
      return {
        found: false,
        why: 'This conversation has no record with its provider yet, or is not in this app.',
      }
    }
    const yieldNow = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

    // ⚑ Which provider conversation each turn was in. ⚠️ Claude names the conversation AFTER the
    // first turn of it is handed over (its `system/init` raises the `session` or `conversation_reset`
    // event), so a turn is settled into a conversation by the first of: the conversation named
    // before its turn ended, or the one in force when it ended.
    interface Turn {
      readonly ordinal: number
      /**
       * What finds it in the provider's record: the text handed over, exactly — or, for a turn this
       * app read from that record, the text its importer took from it; `null` when there is neither.
       */
      readonly key: { readonly by: TurnAsked['by']; readonly text: string } | null
      /** Its words, as the ledger keeps them. */
      readonly words: string
      life: string | null
      settled: boolean
    }
    const turns: Turn[] = []
    let life: string | null = null
    /** Whether the ledger named any provider conversation at all. */
    let named = false
    let target: Turn | null = null
    /**
     * ⚑ Settle every turn not yet in a conversation into `into`. ⚑ **W4.204 · a turn read from the
     * provider's own record waits for the first conversation the ledger names** (`untilNamed`): a
     * ledger derived from that record names none, and a reopen's `reopened` and `launched` rows come
     * before the provider names the one it resumed — which, a resume being checked against it, is
     * the one the record came from.
     */
    const settle = (into: string | null, untilNamed = false): void => {
      for (const turn of turns) {
        if (turn.settled) continue
        if (untilNamed && !named && turn.key?.by === 'its-own-record') continue
        turn.life = into
        turn.settled = true
      }
    }
    walk: for (let from = 0; ;) {
      const page = this.deps.store.eventsFrom(sessionId, from, TURN_AS_SENT_PAGE)
      if (page.length === 0) break
      for (const entry of page) {
        const event = entry.event
        if (
          (event.type === 'session' && event.state !== 'ended') ||
          event.type === 'conversation_reset'
        ) {
          life = event.ref.sessionId
          named = true
          settle(life)
        } else if (event.type === 'turn' || event.type === 'launched') {
          // ⚑ A turn's end — or a new launch, after a quit that left a turn without one.
          settle(life, true)
        } else if (event.type === 'user_turn' && target === null) {
          const stored: unknown = event.sent
          const turn: Turn = {
            ordinal: entry.ordinal,
            key:
              typeof stored === 'string'
                ? { by: 'handed-over', text: stored }
                : event.attribution === 'provider_transcript'
                  ? { by: 'its-own-record', text: event.text }
                  : null,
            words: event.text,
            life,
            settled: false,
          }
          turns.push(turn)
          if (entry.ordinal === ordinal) target = turn
        }
        // ⚑ Settled — and, for a turn in no conversation, read on until the ledger names one, if it does.
        if (target?.settled === true && (target.life !== null || named)) break walk
        // ⚑ Past the place with no message there: nothing to settle.
        if (target === null && entry.ordinal >= ordinal) break walk
      }
      from = (page.at(-1)?.ordinal ?? from) + 1
      await yieldNow()
    }
    if (target === null) return { found: false, why: 'There is no message at that place.' }
    // ⚑ A turn whose conversation was never named after it: the one in force.
    settle(life)
    // ⛔ A turn that reached no provider conversation (a send that failed before one began) is in
    // no provider's file: never matched in some other conversation's.
    if (target.life === null && named) {
      return { found: false, why: 'This message reached no provider conversation.' }
    }
    const { key } = target
    if (key === null) {
      return {
        found: false,
        why:
          providerDefinitions[row.provider].transcripts.noModelMessageReason?.(target.words) ??
          'This app kept no copy of the text it handed over for this message — it was sent before this app kept one, or keeping it failed — so it cannot be matched exactly in the provider’s own record.',
      }
    }
    const of = target
    const before = turns.filter((turn) => turn.ordinal < of.ordinal && turn.life === of.life)
    // ⛔ An earlier message with the same words and nothing to match it by may be the one the file
    // holds first: which of the two this is cannot be told.
    if (before.some((turn) => turn.key === null && turn.words === of.words)) {
      return {
        found: false,
        why: 'An earlier message of this conversation had the same words and no copy of what was handed over with it, so which of the two this one is cannot be told.',
      }
    }
    const asked: TurnAsked = {
      ...key,
      life: of.life,
      // ⚑ **W4.204 · every earlier message with the same text, whichever way each is found** — a
      // record read from the provider's own file and one this app handed over can carry the same
      // text, so each takes its own record first ({@link TurnAsked.before}).
      before: before.flatMap((turn) =>
        turn.key !== null && turn.key.text === key.text ? [turn.key.by] : [],
      ),
    }

    const home = this.ops.providerHomeFor(row)
    // ⚑ The file of the provider conversation the turn was in: an earlier one keeps its own.
    const ref = of.life === null ? row.ref : { ...row.ref, sessionId: of.life }
    let path: string | null
    try {
      const found = this.deps.nativeTranscriptPath(row.provider, home, ref)
      path = found !== null && isTheProvidersRecord(row.provider, home, found) ? found : null
    } catch {
      path = null
    }
    const gone: TurnAsSent = {
      found: false,
      why: 'The provider’s own record of this message is gone, and the app kept no copy of it.',
    }
    if (path === null) return gone
    try {
      const reading = readingATurn(row.provider, asked, {
        hasAContextMessage: (model) =>
          takesAContextMessage(this.deps.providerSnapshot?.(row.provider, model)),
      })
      for (let offset = 0; ;) {
        const chunk = readLines(path, offset, TURN_AS_SENT_PAGE)
        const done = chunk.lines.some((line) => reading.line(line) === 'done')
        if (done || chunk.done) break
        offset = chunk.offset
        await yieldNow()
      }
      return reading.answer()
    } catch {
      // ⚑ A file that went between finding it and reading it.
      return gone
    }
  }

  /**
   * Which agents this session is ALLOWED to open for this request, and the run they belong to (112).
   *
   * `null` is the allowlist saying no: an agent, or a run, no readable row of this session's own
   * ledger reported — the rows it could not read are counted into `unread` (697).
   *
   * ⚠️ **A journal and a script are properties of the RUN, so they may not be keyed on one agent.**
   * The first version asked the renderer for `agents[0]`, and review found the hole: `agents[0]` is
   * whichever agent the provider announced FIRST, which for a pipeline is routinely one that is
   * still `queued` and has therefore written no file at all — so both footer buttons refused `gone`
   * while the journal sat in the directory beside it. Which of them has a file is settled by the
   * caller, against the filesystem; this returns every candidate the ledger allows.
   */
  childCandidates(
    sessionId: string,
    input: ChildWorkInput,
    unread?: RowsUnread,
  ): { agents: string[]; taskId: string | null } | null {
    if (input.part === 'transcript') {
      const taskId = this.deps.store.workflowAgentTask(sessionId, input.agentId, unread)
      if (taskId !== null) return { agents: [input.agentId], taskId }
      // ⚑ **The other children (115).** A plain `Task` child and a Codex child thread are in no
      // run, so no roster names either of them — their whole announcement is a `sub_agent` event.
      // The boundary does not move: it is still "an agent THIS session's own ledger recorded",
      // asked of the same table. `taskId` is null because there genuinely is no run, and inventing
      // one would be a name for an absence (086/104).
      return this.deps.store.reportedSubAgent(sessionId, input.agentId, unread)
        ? { agents: [input.agentId], taskId: null }
        : null
    }
    const agents = this.deps.store.workflowAgentIds(sessionId, input.taskId, unread)
    return agents.length === 0 ? null : { agents, taskId: input.taskId }
  }

  childWorkRead(sessionId: string, input: ChildWorkInput, unread: RowsUnread): ChildWorkResult {
    const session = this.deps.store.find(sessionId)
    if (session === null || session.ref === null) return { ok: false, reason: 'unknown-agent' }
    // THE LEDGER FIRST, and nothing about a filesystem — or about what exists — until it has
    // answered.
    //
    // ⚠️ **The shape check used to sit ABOVE this, and review was right that it read wrong**: it
    // answered "a thread has no journal" for a task id this session had never heard of, which is a
    // confident statement about a run we do not know. `unknown-agent` is the true sentence there,
    // and it is the one the allowlist gives.
    const found = this.childCandidates(sessionId, input, unread)
    if (found === null) return { ok: false, reason: 'unknown-agent' }

    return providerDefinitions[session.provider].transcripts.readChild({
      ref: session.ref,
      updatedAt: session.updatedAt,
      part: input.part,
      agents: found.agents,
      taskId: found.taskId,
      home: () => this.ops.providerHomeFor(session),
      pathForChild: (home, ref) => this.deps.nativeTranscriptPath(session.provider, home, ref),
    })
  }

  /**
   * **The four questions that must be answered before a child can be addressed** (296), in the one
   * order that makes each refusal true.
   *
   * ⛔ **THE LEDGER FIRST**, exactly as {@link RuntimeHost.readChildWork} does it and for the same
   * reason: the renderer supplies an id, and until this session's own record says it reported that
   * child, this app has no business asking a provider about it or writing anything to it.
   * `readChildWork`'s own comment records review moving this check ABOVE a shape test because
   * answering a shape question for an unknown id is *"a confident statement about a run we do not
   * know"*.
   *
   * ⚠️ **Then the PROVIDER, before liveness**, and that order is the one that surprises. A Claude
   * child in a session that is not running could honestly be told either *"nothing is running"* or
   * *"this provider has no channel to a child"* — and only the second is still true tomorrow when
   * the session is running. The stable answer wins; `not-live` is reserved for the case where
   * starting the session really would change it.
   *
   * ⚑ **The handle's optional member is checked too, and it is not redundant.** The capability table
   * is a declaration and this is the code; `conformance.test.ts` pins them together, and this line
   * is what happens if that pin is ever wrong — a refusal rather than a `TypeError`.
   */
  private childChannel(
    sessionId: string,
    agentId: string,
    by: Caller,
    operation: 'read' | 'send',
  ):
    | { handle: Required<Pick<SessionHandle, 'childState' | 'childInput'>> }
    | { reason: 'unknown-agent' | 'unsupported' | 'not-live' } {
    const slot = this.ops.slotOf(sessionId)
    // Sending retains its owner check and refusal order. Reading uses the recorded child.
    if (operation === 'send' && slot) this.ops.assertMayControl(slot, by)
    const session = this.deps.store.find(sessionId)
    if (session === null) return { reason: 'unknown-agent' }
    if (this.childCandidates(sessionId, { part: 'transcript', agentId }) === null) {
      return { reason: 'unknown-agent' }
    }
    if (capabilitiesFor(session.provider).childInput.state !== 'available') {
      return { reason: 'unsupported' }
    }
    // A slot that is still STARTING is `not-live` rather than unknown — 062's reserved window, and
    // the same distinction `require` draws one line further on.
    if (!slot || slot.session === null) return { reason: 'not-live' }
    const { handle } = slot.session
    const { childState, childInput } = handle
    if (childState === undefined || childInput === undefined) return { reason: 'unsupported' }
    // ⚠️ **Bound to the handle, not extracted from it.** `stopBackgroundWork`'s own comment records
    // what a bare reference costs: `ClaudeSessionHandle` reads `this.machine` and `this.query`, so a
    // detached method typechecks, ships, and throws on the first press.
    return {
      handle: {
        childState: (id) => childState.call(handle, id),
        childInput: (id, text) => childInput.call(handle, id, text),
      },
    }
  }

  /**
   * **What one child is doing right now** (296) — the read the viewer's composer draws itself from.
   *
   * ⚠️ **Called on a timer while a child viewer is open.** It touches no database and no disk: the
   * ledger lookup above is an in-memory query the store already answers for every other child verb,
   * and the rest is one JSON-RPC round trip the adapter budgets at 5 s.
   *
   * ⚠️ **A provider that does not answer is `unreachable`, and that is a fourth word rather than a
   * fourth silence.** `279` §2's rule one level over: an invented `idle` would tell a person the
   * child is ready to hear them, which is precisely the thing we do not know.
   */
  async readChildState(sessionId: string, agentId: string, by: Caller): Promise<ChildStateResult> {
    const channel = this.childChannel(sessionId, agentId, by, 'read')
    if ('reason' in channel) return { ok: false, reason: channel.reason }
    try {
      return { ok: true, state: await channel.handle.childState(agentId) }
    } catch {
      return { ok: false, reason: 'unreachable' }
    }
  }

  /**
   * **Say something to one child** (296) — the first thing this app writes to one.
   *
   * ⛔ **The refusal is re-asked HERE as well as in the adapter, and that is not belt-and-braces.**
   * {@link childInputRefusal} is the one rule (`169` §1), and this call site exists so the WORD a
   * person sees comes from the same function the wire write is gated on. The adapter re-reads the
   * child's state immediately before writing, so the authoritative refusal is still its own; this is
   * the earlier of the two and it saves a round trip on the ordinary *"it is still working"*.
   *
   * ⚠️ **Nothing is written to this session's ledger.** The child's own record is where this message
   * lands — the provider writes it to the rollout the viewer is already following, so it appears on
   * screen within one refresh. ⛔ **That is a deliberate limit and it is stated rather than hidden**:
   * `128`'s ownership defect is a child's words persisted as though the parent said them, and the
   * cheapest way to not do that is to persist nothing and let the provider's file be the record. A
   * BroBot-side note about it is the next dispatch's call, not this one's.
   */
  async sendToChild(
    sessionId: string,
    agentId: string,
    text: string,
    by: Caller,
  ): Promise<ChildSendResult> {
    const channel = this.childChannel(sessionId, agentId, by, 'send')
    if ('reason' in channel) return { ok: false, reason: channel.reason }
    let state: ChildThreadState
    try {
      state = await channel.handle.childState(agentId)
    } catch {
      return { ok: false, reason: 'unreachable' }
    }
    const refusal = childInputRefusal(state)
    if (refusal !== null) return { ok: false, reason: refusal, state }
    try {
      const sent = await channel.handle.childInput(agentId, text)
      // ⚠️ The adapter's own re-read can refuse where ours did not — a child that started working in
      // the gap between the two. That answer is passed through unchanged rather than retried.
      return sent.ok
        ? { ok: true, turnId: sent.turnId }
        : { ok: false, reason: sent.reason, state: sent.state }
    } catch {
      return { ok: false, reason: 'unreachable' }
    }
  }

  historyWindow(sessionId: string, options: { before?: number; turns?: number }): HistoryWindow {
    const provider = this.deps.store.recordedOne(sessionId)?.provider
    const live =
      options.before === undefined ? this.ops.liveSessionForHistory(sessionId) : undefined
    const {
      window,
      through,
      context: ancestryContext,
    } = readHistoryPage(this.deps.store, sessionId, options, live?.ancestrySeed)
    const first = window.entries[0]
    const last = window.entries.at(-1)
    const pageOrdinals = new Set(window.entries.map((row) => row.ordinal))
    let ancestryPosition = 0
    const projected = ancestryContext.epochs.map((epoch, index) => {
      const rows: (typeof window.entries)[number][] = []
      while (
        ancestryPosition < window.entries.length &&
        window.entries[ancestryPosition]!.ordinal <= epoch.through
      ) {
        rows.push(window.entries[ancestryPosition++]!)
      }
      const contextRows = epoch.entries.filter((row) => !pageOrdinals.has(row.ordinal))
      const ancestryRows = [
        ...new Map([...epoch.entries, ...rows].map((row) => [row.ordinal, row])).values(),
      ].sort((a, b) => a.ordinal - b.ordinal)
      const ancestry = new WorkAncestryRead()
      ancestry.seed(
        ancestryRows.map((row) => row.event),
        epoch,
      )
      return {
        first: rows[0]?.ordinal,
        reading: {
          ...ancestry.read(),
          after: epoch.after,
          ...(index > 0 || rows[0]?.event.type === 'conversation_reset'
            ? { reset: true as const }
            : {}),
        },
        contextRows,
        ancestryRows,
        epoch,
      }
    })
    const final = projected.at(-1)
    if (live !== null && live !== undefined && final !== undefined) {
      if (live.workAncestryAfter !== final.epoch.after) live.workAncestry.clear()
      live.workAncestry.seedRows(final.ancestryRows, final.epoch)
      live.workAncestry.beginDelivery()
      live.workAncestryAfter = final.epoch.after
      live.ancestrySeed = {
        from: window.from,
        through,
        context: ancestryContext,
      }
    }
    const firstReadings = new Map(projected.map((one) => [one.first, one]))
    const workAncestry = projected[0]?.reading ?? new WorkAncestryRead().read()
    const humanFinals =
      first === undefined || last === undefined
        ? new Map()
        : this.deps.store.humanFinalsInWindow(sessionId, first.ordinal, last.ordinal)
    return {
      workAncestry,
      entries: window.entries.map((entry) => ({
        ...transcriptMessageForDisplay(entry, provider),
        ...(firstReadings.has(entry.ordinal)
          ? {
              workAncestry: firstReadings.get(entry.ordinal)!.reading,
              ancestryContext: firstReadings.get(entry.ordinal)!.contextRows,
            }
          : {}),
        ...(entry.event.type === 'assistant_message'
          ? { humanFinal: humanFinals.get(entry.ordinal) ?? null }
          : {}),
      })),
      from: window.from,
      hasOlder: window.hasOlder,
      turnAligned: window.turnAligned,
      ...(options.before === undefined
        ? { humanAnswers: this.deps.store.latestHumanAnswers(sessionId) }
        : {}),
      // ⚑ **D-035** — on every page, so a hand-over, a page back and a jump to the latest all begin
      // with the tools the conversation had there.
      ...(window.toolsInForce === undefined
        ? {}
        : {
            toolsInForce: {
              ordinal: window.toolsInForce.ordinal,
              at: window.toolsInForce.at,
              event:
                window.toolsInForce.event.type === 'tool_inventory'
                  ? transcriptMessageForDisplay(window.toolsInForce, provider).event
                  : window.toolsInForce.event,
            },
          }),
    }
  }

  async readThreadLeads(
    sessionId: string,
    before: number,
    signal?: AbortSignal,
  ): Promise<readonly ThreadLeadRow[] | null> {
    if (this.deps.windowReader === undefined) {
      return (
        this.deps.store.threadLeadRows?.(
          sessionId,
          LEADS_OPEN_WITH,
          before,
          HISTORICAL_LEADS_OPEN_WITH,
        ) ?? null
      )
    }
    return this.ops.freshWindowQuery(
      {
        kind: 'leads',
        sessionId,
        before,
        opening: LEADS_OPEN_WITH,
        historicalOpening: HISTORICAL_LEADS_OPEN_WITH,
      },
      (result) => {
        if (result.kind !== 'leads') throw new WindowReadUnavailable()
        return result.rows
      },
      signal,
    )
  }
}

export { CONTEXT_LOOKBACK_ROWS, noPageBefore }
