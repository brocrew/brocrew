import { A_PERSON_ASKED, aReplacementGoesFirst, aReasonGiven, NO_REASON_GIVEN } from './deliveries'
import {
  type CompactConversationInput,
  type CompactConversationOutcome,
  compactConversation,
  type CompactionRequest,
} from '../compact-conversation'
import { anAgents, putTogether } from '../agents-words'
import {
  countedUntilTaken,
  type HostedSession,
  type WhoseTurnItIs,
  type WordsForTheNextStart,
} from './hosted-session'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { describeConversation } from '../../../shared/conversation-address'
import type { CompactResult } from '@brobot2/runtime'
import type { RuntimeEventSink } from '../conversation-caller'
import type {
  QueuedMessageEvent,
  PendingCompactionEvent,
  MailboxKind,
  TranscriptEvent,
} from '../../../shared/conversation-events'
import type { FactsAQueueCarries } from '../message-records'
import type { QueuedMessage } from '../queued-message'
import type { SessionSlot } from './session-slot'
import type { SessionStore } from '../../db/session-store'

/** What CompactionRequests reaches in RuntimeHost, each read only when called. */
interface CompactionRequestsHost {
  startsATurn(sessionId: string, held: readonly QueuedMessage[]): boolean
  /** Whether the person paused every conversation: no new turn starts. */
  paused(): boolean
  compactConversation(input: CompactConversationInput): Promise<CompactConversationOutcome>
  aReopenIsBeingDecidedFor(): Map<string, number>
  aTurnIsHandedOver(
    session: HostedSession,
    whose: WhoseTurnItIs,
    askedForTheStop: boolean,
    nothingRuns?: boolean,
  ): WhoseTurnItIs
  readyWithNoWords(session: HostedSession): Promise<void>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  flushQueued(session: HostedSession): void
  stateMayHaveMoved(conversation: string): void
  itIsAService(conversation: string): boolean
  keptStopped(sessionId: string): boolean
  publishOurs(session: HostedSession, event: PendingCompactionEvent | QueuedMessageEvent): void
  runsNow(sessionId: string): boolean
  slots(): ReadonlyMap<string, SessionSlot>
  stopsOnTheirWay(): Map<HostedSession, number>
  theOneInItsPlace(sessionId: string): string
  whatToCallTheConversation(conversation: string): string
  wordsThisAppHolds(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    id?: string,
    left?: WordsForTheNextStart,
  ): { readonly held: QueuedMessage; readonly row: QueuedMessageEvent }
  writeWhileNothingRunsIt(sessionId: string, row: TranscriptEvent): boolean
}

type CompactionRequestsDeps = { readonly store: SessionStore }

/** A person's and an agent's compaction asks, the queued compaction before the next input, and the native compaction call. */
export class CompactionRequests {
  constructor(
    private readonly readDeps: () => CompactionRequestsDeps,
    private readonly host: CompactionRequestsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): CompactionRequestsDeps {
    return this.readDeps()
  }

  /** A person's compaction, on the one schedule every compaction takes. */
  async compactForAPerson(sessionId: string): Promise<void> {
    const result = await this.host.compactConversation({
      conversation: sessionId,
      agent: A_PERSON_ASKED,
    })
    if (result.ok) return
    throw new Error(
      result.refusal === 'compaction-not-possible'
        ? result.reason
        : result.refusal === 'no-such-agent'
          ? 'That conversation is gone.'
          : `${result.display} could not be compacted now. Try again in a moment.`,
    )
  }

  compactConversation(input: CompactConversationInput): Promise<CompactConversationOutcome> {
    return compactConversation<HostedSession>(input, {
      currentConversation: (id) => this.host.theOneInItsPlace(id),
      running: (id) =>
        this.host.runsNow(id) ? (this.host.slots().get(id)?.session ?? null) : null,
      recorded: (id) => this.deps.store.recordedOne(id) !== null,
      queue: (id, request) => {
        const session = this.host.slots().get(id)?.session
        if (session !== undefined && session !== null && session.finalizing === null) {
          if (session.explicitCompaction !== undefined) return 'queued'
          const queued = session.handle.status() === 'idle' ? 'queued' : 'after-turn'
          if (session.compactionWhenIdle !== undefined) return queued
          this.host.publishOurs(session, { type: 'pending_compaction', request })
          session.compactionWhenIdle = request
          return queued
        }
        if (this.host.slots().has(id)) return false
        if (this.deps.store.recordedOne(id)?.neverStarted) return 'empty'
        const history = this.deps.store.find(id)
        if (history === null || history.homeRefusal || history.resumeRefusal) return 'unavailable'
        if (this.pendingCompaction(id) !== null) return 'queued'
        if (!this.host.writeWhileNothingRunsIt(id, { type: 'pending_compaction', request })) {
          throw new Error('the compaction request could not be recorded')
        }
        // A stopped conversation is started to compact, unless it is kept stopped or a reopen is
        // being decided: that reopen carries the request.
        if (!this.host.keptStopped(id) && !this.host.aReopenIsBeingDecidedFor().has(id))
          void this.host
            .ensureRunning(id, null)
            .catch((error: unknown) =>
              console.warn(`runtime host could not start ${id} to compact: ${errorMessage(error)}`),
            )
        return 'queued'
      },
      deferred: (session) =>
        session.compactionWhenIdle !== undefined || session.explicitCompaction !== undefined,
      display: (id) => describeConversation(this.deps.store, id, this.host.itIsAService(id)).line,
      idle: (session) =>
        !this.host.paused() &&
        session.handle.status() === 'idle' &&
        !session.turnOpened &&
        !this.host.stopsOnTheirWay().has(session) &&
        session.flushing === null &&
        session.handingOver.length === 0 &&
        !this.host.startsATurn(session.id, session.mailbox) &&
        session.explicitCompaction === undefined,
      checkSignIn: (session) => this.host.readyWithNoWords(session),
      request: (session, requestedBy, run) =>
        this.requestNativeCompaction(session, requestedBy, run),
      reportFailure: (id, error) => {
        console.warn(`runtime host could not request compaction in ${id}: ${errorMessage(error)}`)
      },
    })
  }

  private pendingCompaction(id: string): CompactionRequest | null {
    const newest = this.deps.store.newestOfType
    const from = newest?.(id, 'launched')?.ordinal ?? 0
    const row =
      newest === undefined
        ? this.deps.store
            .eventsFrom(id, from, Number.MAX_SAFE_INTEGER)
            .filter((one) => one.event.type === 'pending_compaction')
            .at(-1)
        : newest(id, 'pending_compaction', undefined, from)
    return row?.event.type === 'pending_compaction' ? row.event.request : null
  }

  compactBeforeTheNextInput(session: HostedSession): void {
    if (session.finalizing !== null) {
      delete session.compactionWhenIdle
      return
    }
    if (
      this.host.paused() ||
      session.holdingQueue !== 0 ||
      session.compactionWhenIdle === undefined ||
      session.handle.status() !== 'idle' ||
      aReplacementGoesFirst(session)
    )
      return
    const request = session.compactionWhenIdle
    delete session.compactionWhenIdle
    this.takeQueuedCompaction(session, false, request)
  }

  takeQueuedCompaction(
    session: HostedSession,
    afterRepair = false,
    request = this.pendingCompaction(session.id),
  ): void {
    if (request === null) return
    if (afterRepair || this.host.paused()) {
      session.compactionWhenIdle = request
      return
    }
    session.explicitCompaction = request
    try {
      this.host.publishOurs(session, { type: 'pending_compaction', request: null })
    } catch (error) {
      delete session.explicitCompaction
      console.warn(
        `runtime host could not consume queued compaction in ${session.id}: ${errorMessage(error)}`,
      )
      return
    }
    void this.runQueuedCompaction(session, request)
  }

  private async runQueuedCompaction(
    session: HostedSession,
    request: CompactionRequest,
  ): Promise<void> {
    try {
      await this.host.readyWithNoWords(session)
      if (session.explicitCompaction !== request) return
      if (this.host.paused()) {
        delete session.explicitCompaction
        session.compactionWhenIdle = request
        return
      }
      if (this.host.slots().get(session.id)?.session !== session || session.finalizing !== null)
        return
      const result = await this.requestNativeCompaction(session, request, () =>
        session.handle.compact(request.reason),
      )
      if (!result.compacted) throw new Error(result.reason)
    } catch (error) {
      if (session.explicitCompaction === request) delete session.explicitCompaction
      console.warn(
        `runtime host could not run queued compaction in ${session.id}: ${errorMessage(error)}`,
      )
      this.host.flushQueued(session)
    }
  }

  async requestNativeCompaction(
    session: HostedSession,
    requestedBy: CompactionRequest,
    run: () => Promise<CompactResult>,
    typedHandover?: { whose: WhoseTurnItIs; askedForTheStop: boolean },
  ): Promise<CompactResult> {
    session.explicitCompaction = requestedBy
    const previous = this.host.aTurnIsHandedOver(
      session,
      typedHandover?.whose ?? { aPersons: false, names: [] },
      typedHandover?.askedForTheStop ?? false,
    )
    if (typedHandover === undefined) {
      session.wordsItWasHandedFor = []
      session.wordsJustHandedOver = null
    }
    const undo = (): void => {
      if (session.explicitCompaction === requestedBy) {
        delete session.explicitCompaction
        if (typedHandover === undefined) session.itsTurnIs = previous
      }
    }
    try {
      const result = await countedUntilTaken(session, run(), (moved) =>
        this.host.stateMayHaveMoved(moved),
      )
      if (!result.compacted) undo()
      return result
    } catch (error) {
      undo()
      throw error
    }
  }

  tellItWhatCompactedIt(session: HostedSession, request: CompactionRequest): void {
    const given = aReasonGiven(request.reason)
    const reason = given ?? NO_REASON_GIVEN
    let words = putTogether([`The person compacted this conversation: ${reason}.`])
    if (request.agent !== A_PERSON_ASKED) {
      const actor = this.host.whatToCallTheConversation(request.agent)
      const { line: address } = describeConversation(
        this.deps.store,
        request.agent,
        this.host.itIsAService(request.agent),
      )
      words = putTogether([
        `${actor}, ${address}, compacted this conversation: `,
        given === null || request.agent === session.id ? reason : anAgents(reason),
        '.',
      ])
    }
    const { held, row } = this.host.wordsThisAppHolds(
      session.id,
      words.text,
      { appNotice: 'a-conversation-was-compacted', agentsWords: words.agents },
      'notice',
    )
    // Keep the caption and reason in the ledger without opening the runnable mailbox.
    this.host.publishOurs(session, row)
    session.noticesForItsNextInput.push(held)
  }
}
