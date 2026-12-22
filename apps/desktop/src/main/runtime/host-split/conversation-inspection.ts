import type { TranscriptTarget } from '../../../shared/transcript-target'
import type { RuntimeHostDeps } from '../host-dependencies'
import { WorkAncestryRead } from '../work-ancestry'
import {
  childWorkCandidates,
  toPersistedEvents,
  type ResumableSession,
  type SessionStore,
  type ThreadLeadRow,
} from '../../db/session-store'
import {
  type WindowReadQuery,
  type WindowReadResult,
  WindowReadUnavailable,
} from '../../database/index'
import type { LiveHistoryState } from './hosted-session'
import type { RowsUnread } from '../../../shared/rows-unread'
import { providerDefinitions } from '../../providers/index'
import { transcriptMessageForDisplay } from '../../error-presentation'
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

const TURN_AS_SENT_PAGE = 2_000
const LEAD_PAGE_ORDINALS = 256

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
  | 'nextOrdinal'
  | 'theActiveGeneration'
>

type InspectionDeps = Pick<RuntimeHostDeps, 'nativeTranscriptPath' | 'providerSnapshot'> & {
  store: InspectionStore
}

interface InspectionOperations {
  providerHomeFor(
    row: Pick<ResumableSession, 'sessionId' | 'adoptedAt' | 'profileId' | 'provider'>,
  ): string | null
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
        if (target?.settled === true && (target.life !== null || named)) break walk
        if (target === null && entry.ordinal >= ordinal) break walk
      }
      from = (page.at(-1)?.ordinal ?? from) + 1
      await yieldNow()
    }
    if (target === null) return { found: false, why: 'There is no message at that place.' }
    settle(life)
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
    if (before.some((turn) => turn.key === null && turn.words === of.words)) {
      return {
        found: false,
        why: 'An earlier message of this conversation had the same words and no copy of what was handed over with it, so which of the two this one is cannot be told.',
      }
    }
    const asked: TurnAsked = {
      ...key,
      life: of.life,
      before: before.flatMap((turn) =>
        turn.key !== null && turn.key.text === key.text ? [turn.key.by] : [],
      ),
    }

    const home = this.ops.providerHomeFor(row)
    const ref = of.life === null ? row.ref : { ...row.ref, sessionId: of.life }
    // A conversation on a server keeps the provider's record there, which this app does not read.
    if (home === null) {
      return {
        found: false,
        why: 'The provider’s own record of this message is on the server, which this app does not read.',
      }
    }
    const notRead = providerDefinitions[row.provider].transcripts.noOwnRecord
    if (notRead !== undefined) return { found: false, why: notRead }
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
      return gone
    }
  }

  childWorkRead(sessionId: string, input: ChildWorkInput, unread: RowsUnread): ChildWorkResult {
    const session = this.deps.store.find(sessionId)
    if (session === null || session.ref === null) return { ok: false, reason: 'unknown-agent' }
    const found = childWorkCandidates(this.deps.store, sessionId, input, unread)
    if (found === null) return { ok: false, reason: 'unknown-agent' }

    const home = this.ops.providerHomeFor(session)
    // A conversation on a server keeps its sub-agents' files there, which this app does not read.
    if (home === null) return { ok: false, reason: 'unsupported' }
    return providerDefinitions[session.provider].transcripts.readChild({
      ref: session.ref,
      updatedAt: session.updatedAt,
      part: input.part,
      agents: found.agents,
      taskId: found.taskId,
      home: () => home,
      pathForChild: (home, ref) => this.deps.nativeTranscriptPath(session.provider, home, ref),
    })
  }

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
    if (childWorkCandidates(this.deps.store, sessionId, { part: 'transcript', agentId }) === null) {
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
    return {
      handle: {
        childState: (id) => childState.call(handle, id),
        childInput: (id, text) => childInput.call(handle, id, text),
      },
    }
  }

  async readChildState(sessionId: string, agentId: string, by: Caller): Promise<ChildStateResult> {
    const channel = this.childChannel(sessionId, agentId, by, 'read')
    if ('reason' in channel) return { ok: false, reason: channel.reason }
    try {
      return { ok: true, state: await channel.handle.childState(agentId) }
    } catch {
      return { ok: false, reason: 'unreachable' }
    }
  }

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

  async targetHistory(sessionId: string, target: TranscriptTarget): Promise<HistoryWindow | null> {
    return this.ops.freshWindowQuery({ kind: 'target-history', sessionId, target }, (result) => {
      if (
        result.kind !== 'target-history' ||
        result.generation !== this.deps.store.theActiveGeneration(sessionId)
      )
        throw new WindowReadUnavailable()
      const position = result.position
      if (position === null) return null
      const page = this.historyWindow(sessionId, { before: position.before })
      const requestContext = toPersistedEvents(position.requestContext)
        .filter((row) => !page.entries.some((entry) => entry.ordinal === row.ordinal))
        .sort((a, b) => a.ordinal - b.ordinal)
      return {
        ...page,
        entries: page.entries.map((entry) =>
          entry.ordinal === position.ordinal && requestContext.length > 0
            ? { ...entry, requestContext }
            : entry,
        ),
      }
    })
  }

  /**
   * A conversation's thread leads, read here on main a page of ordinals at a time. They were read
   * in the window worker because "on a long conversation the read takes seconds"; there they
   * waited behind seconds of routine reads, past a reopen's need. A page takes a few milliseconds,
   * and main is free between pages.
   */
  async readThreadLeads(
    sessionId: string,
    before: number,
    signal?: AbortSignal,
  ): Promise<readonly ThreadLeadRow[] | null> {
    const store = this.deps.store
    if (store.threadLeadRows === undefined) return null
    const end = Math.min(before, store.nextOrdinal(sessionId))
    const rows: ThreadLeadRow[] = []
    for (let from = 0; from < end; from += LEAD_PAGE_ORDINALS) {
      signal?.throwIfAborted()
      rows.push(
        ...store.threadLeadRows(
          sessionId,
          LEADS_OPEN_WITH,
          Math.min(from + LEAD_PAGE_ORDINALS, end),
          HISTORICAL_LEADS_OPEN_WITH,
          from === 0 ? Number.NEGATIVE_INFINITY : from,
        ),
      )
      await new Promise((resolve) => setImmediate(resolve))
    }
    signal?.throwIfAborted()
    return rows
  }
}

export { CONTEXT_LOOKBACK_ROWS, noPageBefore }
