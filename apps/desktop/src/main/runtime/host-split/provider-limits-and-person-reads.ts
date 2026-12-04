import type { LaunchRegistry } from '../launch-registry'
import type { ConversationProviderBlock, SessionLiveness } from '../../../shared/runtime-ipc'
import { type CurrentFact, CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import type { HostedSession } from './hosted-session'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { LedgerWalk } from '../../../shared/question-contracts'
import type { LimitsDisplayAnswer } from '../../../shared/limits-display'
import type { LimitsReadInput, LimitsReadResult } from '../../database/limits-read-protocol'
import {
  type LimitsWriterStamp,
  completeCanonicalLimits,
  freshLimitsSnapshot,
} from '../../database/limits-checks'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import type { Provider } from '@brobot2/shared'
import type { ProviderLimitAccountLife, ProviderLimitSeen } from '../../../shared/provider-limit'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { ProviderLimitDisclosure } from '../session-disclosures'
import { type ReadingInUse, limitsOfTheAccountInUse } from '../../usage-readings/limits-in-use'
import { type RowsUnread, rowsUnreadOnce } from '../../../shared/rows-unread'
import type { RuntimeHostDeps } from '../host-dependencies'
import { type SessionSlot, onItsWayOut } from './session-slot'
import { type SessionStore, ledgersSkippedOf } from '../../db/session-store'
import { aStallItsGiverCanBeToldOf, type StalledWork } from '../../../shared/stalled-work'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
import { WindowReadUnavailable } from '../../database/window-reads'
import type { WindowRoutingReads } from '../../db/window-routing-reads'
import { aPersonsOwn } from './whose-words'
import { aPersonsStopStands } from './reconciliation-notices'
import { limitsForDisplay } from '../../usage-readings/limit-meaning'
import { queuedDisclosure } from '../queued-message'

/** What ProviderLimitReads reaches in RuntimeHost, each read only when called. */
interface ProviderLimitReadsHost {
  launches(): LaunchRegistry
  providerLimitFacts(): CurrentProviderLimitFacts
  providerLimitLives(): Map<string, { readonly provider: Provider; readonly life: object }>
  providerBlockSaid(): Map<string, string>
  signInChangedAt(): Map<Provider, number>
  slots(): Map<string, SessionSlot>
  startsInFlight(): Map<string, Promise<string>>
  arrivals(): Map<string, Promise<void>>
  windowRoutingReads(): WindowRoutingReads
  now(): number
  providerLimitEpoch: number
  providerLimitExpiry: ReturnType<typeof setTimeout> | null
  forAPerson<T>(name: string, compose: () => T, complete?: (value: T) => boolean): T
  instructionAsksNow(): readonly InstructionAskWaiting[]
  isCurrentLife(session: HostedSession): boolean
  itsHolderIsStopped(holder: string, answer?: RowsUnread): boolean
  limitAccountOf(conversation: string, at: number): string | null
  limitAccountSnapshot(): ProviderLimitAccountLife[] | undefined
  mcpServerRequestsNow(): ReturnType<SessionStore['mcpServerRequestsWaiting']>
  moveTheListing(): void
  nameByItsWorkUnder(conversation: string, piece: string | null): string
  oneCallingPerAnswer(): (conversation: string) => string
  /** ⚑ Through RuntimeHost, so a test that spies on RuntimeHost's own is the one this block calls. */
  prepareProviderLimitFacts(
    walk: LedgerWalk<ProviderLimitSeen>,
    at: number,
    epoch: number,
    confirmedThrough?: number,
  ): void
  publishStateIfChanged(session: HostedSession): void
  shown<Row>(walk: LedgerWalk<Row>, conversationOf: (row: Row) => string): LedgerWalk<Row>
  stateMayHaveMoved(conversation: string): void
  theOneInItsPlace(sessionId: string): string
  usageInUse(): Record<Provider, ReadingInUse[]>
  whatToCallTheConversation(conversation: string): string
}

type ProviderLimitReadsDeps = Pick<RuntimeHostDeps, 'limitsReader' | 'limitsWriterStamp' | 'store'>

/** The provider-limit facts and disclosures, and the reads a person's queue and windows make. */
export class ProviderLimitReads {
  constructor(
    private readonly readDeps: () => ProviderLimitReadsDeps,
    private readonly host: ProviderLimitReadsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ProviderLimitReadsDeps {
    return this.readDeps()
  }

  private providerLimitsPrepared = false
  private providerLimitsPublicationAsked = false
  private providerLimitsAllMoved = false
  private readonly providerLimitsMoved = new Set<string>()
  private providerLimitsPreparationPending = false
  private providerLimitsOperation = 0
  private readonly providerLimitHistoryDeadlines = new WeakMap<object, number>()

  prepareInitialProviderLimitFacts(): void {
    if (
      this.providerLimitsPrepared ||
      this.providerLimitsPreparationPending ||
      this.host.launches().closed
    )
      return
    if (this.deps.limitsReader === undefined) return
    this.providerLimitsPreparationPending = true
    void this.readLimitsDisplay().finally(() => {
      this.providerLimitsPreparationPending = false
    })
  }

  acceptWorkerProviderLimits(
    input: LimitsReadInput,
    result: LimitsReadResult,
    token: unknown,
  ): void {
    const scope = this.deps.limitsReader?.scope
    if (
      this.host.launches().closed ||
      scope === undefined ||
      input.operation !== result.operation ||
      input.databaseEpoch !== scope.databaseEpoch ||
      input.signInEpoch !== scope.signInEpoch ||
      result.databaseEpoch !== scope.databaseEpoch ||
      result.signInEpoch !== scope.signInEpoch ||
      result.operation <= this.providerLimitsOperation
    )
      return
    this.providerLimitsOperation = result.operation
    if (!completeCanonicalLimits(result)) return
    const now = this.host.now()
    if (
      !Number.isFinite(now) ||
      result.snapshotPinStartedAt > result.evaluatedAt ||
      result.evaluatedAt > result.readFinishedAt ||
      result.readFinishedAt > now
    )
      return
    const retired = this.host
      .providerLimitFacts()
      .retireUnsupportedHistory(result.canonical, result.snapshotPinStartedAt, result.evaluatedAt)
    if (retired) {
      this.armProviderLimitExpiry()
      this.publishProviderLimitFactsSoon()
    }
    const proof = token as
      { readonly epoch: number; readonly stamp: LimitsWriterStamp | null } | undefined
    if (proof === undefined || proof.epoch !== this.host.providerLimitEpoch) return
    const after = this.deps.limitsWriterStamp?.() ?? null
    if (!freshLimitsSnapshot(input, result, proof.stamp, after)) return
    this.host.prepareProviderLimitFacts(result.canonical, result.evaluatedAt, proof.epoch)
  }

  prepareProviderLimitFacts(
    walk: LedgerWalk<ProviderLimitSeen>,
    at: number,
    epoch: number,
    confirmedThrough?: number,
  ): void {
    if (epoch !== this.host.providerLimitEpoch || this.host.launches().closed) return
    this.providerLimitsPrepared = true
    const changed = this.host
      .providerLimitFacts()
      .prepare(walk, at, confirmedThrough ?? (() => this.host.now()))
    this.armProviderLimitExpiry()
    if (changed) this.publishProviderLimitFactsSoon()
  }

  invalidateProviderLimitFacts(): void {
    this.host.providerLimitEpoch++
    this.host.providerLimitFacts().invalidate()
    this.armProviderLimitExpiry()
    this.publishProviderLimitFactsSoon()
  }

  armProviderLimitExpiry(): void {
    if (this.host.providerLimitExpiry !== null) clearTimeout(this.host.providerLimitExpiry)
    this.host.providerLimitExpiry = null
    if (this.host.launches().closed) return
    const now = this.host.now()
    const elapsed = performance.now()
    if (!Number.isFinite(now) || !Number.isFinite(elapsed)) {
      this.host.providerLimitFacts().retireHistory()
      return
    }
    const histories = this.host
      .providerLimitFacts()
      .historyExpirations()
      .map((history) => {
        let due = this.providerLimitHistoryDeadlines.get(history.value)
        if (due === undefined) {
          due = elapsed + Math.max(0, history.at - now)
          this.providerLimitHistoryDeadlines.set(history.value, due)
        }
        return { ...history, due }
      })
    const at = this.host.providerLimitFacts().nextChange(now)
    const delay = Math.min(
      at === null ? Infinity : at - now,
      ...histories.map((history) => Math.max(0, history.due - elapsed)),
      2_147_483_647,
    )
    if (at === null && histories.length === 0) return
    const timer = setTimeout(() => {
      if (this.host.providerLimitExpiry !== timer) return
      this.host.providerLimitExpiry = null
      const finished = performance.now()
      for (const history of histories) {
        if (!Number.isFinite(finished) || finished >= history.due) history.retire()
      }
      this.host.providerLimitFacts().expire(this.host.now())
      this.publishProviderLimitFactsSoon()
      this.armProviderLimitExpiry()
    }, delay)
    this.host.providerLimitExpiry = timer
    this.host.providerLimitExpiry.unref?.()
  }

  providerBlockDisclosure(
    conversation: string,
    provider = this.host.providerLimitLives().get(conversation)?.provider,
  ): Pick<SessionLiveness, 'providerBlock' | 'providerBlockStatus' | 'providerBlockLastKnown'> {
    const slot = this.host.slots().get(conversation)
    const session = slot?.session ?? null
    const life =
      session === null || !this.host.isCurrentLife(session) || onItsWayOut(slot!)
        ? null
        : (this.host.providerLimitLives().get(conversation)?.life ?? null)
    const active =
      this.host.startsInFlight().has(conversation) ||
      this.host.arrivals().has(conversation) ||
      (slot !== undefined &&
        !onItsWayOut(slot) &&
        (session === null ||
          session.handle.status() === 'working' ||
          session.handle.status() === 'waiting_permission'))
    const fact: CurrentFact<ConversationProviderBlock> =
      provider === undefined
        ? { status: 'current', value: null }
        : this.host
            .providerLimitFacts()
            .block(
              conversation,
              life,
              provider,
              active,
              life !== null && session!.mailbox.some((one) => !aPersonsOwn(one)),
              this.host.now(),
            )
    const history =
      provider === undefined ||
      session === null ||
      !this.host.isCurrentLife(session) ||
      onItsWayOut(slot!)
        ? null
        : this.host
            .providerLimitFacts()
            .lastKnown(conversation, life, provider, active, this.host.now())
    return fact.status === 'unavailable'
      ? { providerBlockStatus: 'unavailable', providerBlockLastKnown: history }
      : {
          providerBlockStatus: 'current',
          providerBlock: fact.value,
          providerBlockLastKnown: history,
        }
  }

  providerLimitDisclosures(
    session: HostedSession,
    queued = queuedDisclosure(session.mailbox),
  ): ProviderLimitDisclosure {
    const now = this.host.now()
    const origins = new Map(session.mailbox.map((message) => [message.id, aPersonsOwn(message)]))
    const current =
      this.host.isCurrentLife(session) && !onItsWayOut(this.host.slots().get(session.id)!)
    return {
      ...(current
        ? this.providerBlockDisclosure(session.id, session.provider)
        : {
            providerBlockStatus: 'current' as const,
            providerBlock: null,
            providerBlockLastKnown: null,
          }),
      queued: queued.map((row) => {
        const person = origins.get(row.id)
        const fact =
          !current || person === undefined
            ? ({ status: 'unavailable' } as const)
            : this.host
                .providerLimitFacts()
                .hold(session.provider, person, now, this.host.limitAccountOf(session.id, now))
        return fact.status === 'unavailable'
          ? { ...row, holdReasonStatus: 'unavailable' as const }
          : { ...row, holdReasonStatus: 'current' as const, holdReason: fact.value }
      }),
    }
  }

  publishProviderLimitFactsSoon(conversation?: string): void {
    this.host.moveTheListing()
    if (conversation === undefined) this.providerLimitsAllMoved = true
    else this.providerLimitsMoved.add(conversation)
    if (this.providerLimitsPublicationAsked || this.host.launches().closed) return
    this.providerLimitsPublicationAsked = true
    setImmediate(() => {
      this.providerLimitsPublicationAsked = false
      const changed = this.providerLimitsAllMoved
        ? [...this.host.providerLimitLives().keys()]
        : [...this.providerLimitsMoved]
      this.providerLimitsAllMoved = false
      this.providerLimitsMoved.clear()
      if (this.host.launches().closed) return
      for (const conversation of changed) {
        if (
          this.host.providerBlockSaid().get(conversation) !==
          JSON.stringify(this.providerBlockDisclosure(conversation))
        )
          this.host.stateMayHaveMoved(conversation)
        const session = this.host.slots().get(conversation)?.session ?? null
        if (session === null) continue
        try {
          this.host.publishStateIfChanged(session)
        } catch (error) {
          console.warn(
            `runtime host could not publish the providers' limits: ${errorMessage(error)}`,
          )
        }
      }
    })
  }

  /**
   * 🔴 **The FOURTH thing the one look reads — and the first that is not waiting on anybody** (533,
   * HO-052 §4).
   *
   * ## ⛔ Why it is in this poll at all
   *
   * Put provider limits that prevent agents from working in the person's queue. A non-fatal transcript error alone can remain unseen while the agents are blocked.
   *
   * ⛔ **So the CADENCE and the SURFACE are the queue's, and the SHAPE is not.** A wall is not
   * answerable: it ends when the PROVIDER says so — its clock, or its next answer (`586`) — and a
   * person can do nothing about either, so it is carried beside the rows rather than as one — see `persons-queue.ts`' `providerLimitsView` for the whole
   * argument, and `everything-a-person-must-answer-is-in-the-queue.test.ts` §4 for what that leaves
   * the completeness rail asserting.
   *
   * ## ⚑ Its name ends `ForAPerson` deliberately
   *
   * ⛔ **That suffix CONSCRIPTS a verb into `RuntimeScreen.lookForWhatIsYours`'s poll** — a naming
   * rail `510` F10 found documented only inside that test — and being conscripted is the point: a
   * wall this app reads and never asks for is `441`'s defect with the subject changed. ⚠️ The
   * suffix says *for* a person, which is true of a wall, and not *owed by* one, which the three
   * readers beside it are and this is not.
   *
   * ## ⚠️ It reads and it rules nothing
   *
   * ⛔ **{@link questionsForAPerson}'s note, a fourth time.** No sink, no owner, no session: it asks
   * what the PROVIDERS have said about this app's account, which is a question about the app rather
   * than about a conversation. ⚑ Nothing of another conversation's content crosses — the payload is
   * the provider's own sentence about its own limits, and no request text, prompt or assignment.
   */
  limitsForAPerson(): LedgerWalk<ProviderLimitSeen> {
    // ⛔ **The host's clock and not the window's** (`403`'s rule on who owns an instant). A wall
    // whose window has already reset is dropped by the fold, and a window supplying its own `now`
    // could keep one standing by being wrong about the time.
    // ⚑ …and a limit the sign-in before reached is not said ({@link aSignInChanged}).
    const now = this.host.now()
    const epoch = this.host.providerLimitEpoch
    let walk: LedgerWalk<ProviderLimitSeen>
    try {
      walk = this.deps.store.providerLimitsSeen(
        now,
        this.host.signInChangedAt(),
        this.host.limitAccountSnapshot(),
      )
    } catch (error) {
      this.invalidateProviderLimitFacts()
      throw error
    }
    this.host.prepareProviderLimitFacts(walk, now, epoch)
    // 🔴 **F096 — and a window the provider's own figure puts near its limit** (80%), folded in
    // beside the walls it reported, so the band and the Providers card say it; all of it about the
    // account in use ({@link limitsOfTheAccountInUse}).
    return limitsForDisplay(limitsOfTheAccountInUse(walk, this.host.usageInUse(), now))
  }

  /** The legacy window contract also reads through the canonical limits worker. */
  async readLimitsForWindow(): Promise<LedgerWalk<ProviderLimitSeen>> {
    if (this.deps.limitsReader === undefined) return this.limitsForAPerson()
    const result = await this.readWorkerLimits()
    if (this.host.launches().closed) throw new WindowReadUnavailable()
    return limitsForDisplay(result.display)
  }

  private async readWorkerLimits(): Promise<LimitsReadResult> {
    const reader = this.deps.limitsReader
    if (reader === undefined || this.host.launches().closed) throw new WindowReadUnavailable()
    return reader.read({
      capturedAt: this.host.now(),
      signInChangedAt: Object.fromEntries(this.host.signInChangedAt()),
      accountLives: this.host.limitAccountSnapshot(),
      usage: this.host.usageInUse(),
    })
  }

  /** Reads dated display evidence; only validated canonical snapshots prepare conversation facts. */
  async readLimitsDisplay(): Promise<LimitsDisplayAnswer> {
    const reader = this.deps.limitsReader
    const unavailable = (): LimitsDisplayAnswer => ({
      is: 'unavailable',
      ...(reader?.scope ?? { databaseEpoch: 0, signInEpoch: 0 }),
    })
    if (reader === undefined || this.host.launches().closed) return unavailable()
    try {
      const result = await this.readWorkerLimits()
      if (this.host.launches().closed) return unavailable()
      return {
        is: 'read',
        reading: {
          operation: result.operation,
          databaseEpoch: result.databaseEpoch,
          signInEpoch: result.signInEpoch,
          pinStartedAt: result.snapshotPinStartedAt,
          pinFinishedAt: result.snapshotPinnedAt,
          evaluatedAt: result.evaluatedAt,
          usageAt: result.inputCapturedAt,
          finishedAt: result.readFinishedAt,
          walked: limitsForDisplay(result.display),
        },
      }
    } catch {
      return unavailable()
    }
  }

  /**
   * ⚑ **D-017 · R19 — every instruction ask nobody has answered, across every conversation**, oldest
   * first — the population *Waiting on you* read only one identity at a time
   * ({@link agentInstructions}). ⚠️ A row that cannot be read is skipped, and warned about, by the
   * store's read.
   */
  instructionAsksForAPerson(): readonly InstructionAskWaiting[] {
    return this.host.forAPerson('instructionAsksForAPerson', () =>
      this.instructionAsksForAPersonComposed(),
    )
  }

  private instructionAsksForAPersonComposed(): readonly InstructionAskWaiting[] {
    return this.host.instructionAsksNow()
  }

  /**
   * Every agent's request to register an MCP server that waits on a person, oldest first, each
   * with what its asking conversation is called. A read, on no toolset.
   */
  mcpServerRequestsForAPerson(): readonly McpServerRequestForAPerson[] {
    return this.host.forAPerson('mcpServerRequestsForAPerson', () =>
      this.mcpServerRequestsForAPersonComposed(),
    )
  }

  private mcpServerRequestsForAPersonComposed(): readonly McpServerRequestForAPerson[] {
    return this.host.mcpServerRequestsNow().map((one) => ({
      ...one,
      askerCalled: this.host.whatToCallTheConversation(
        this.host.theOneInItsPlace(one.conversation),
      ),
    }))
  }

  /**
   * 🔴 **The FIFTH thing the one look reads — work that has stopped with nobody left to tell**
   * (557, HO-018 §2.1 · criterion 4, found by `555` §3.1).
   *
   * ## ⛔ The hole this closes, quoted rather than restated
   *
   * ⚠️ **HO-062 §2's table promises that a dropped instruction fails loudly: *the task stalls and
   * the parent is told*.** ⛔ `555` verified each row and could not defeat the stall half — it is a
   * pure fold over a `turn` row this app already writes, permanent and named. 🔴 **The TELLING half
   * is conditional**: {@link tellIfNobodyHasYet} returns unless the giver is LIVE in this host at
   * that moment, **HO-018 §2.2 removed the timeout so there is no sweep and no deadline**, and
   * `persons-queue.ts` had no lane for it. ⚑ **A giver never relaunched was told by nothing, ever.**
   *
   * ## 🔴 The admission has ONE clause, and the brief's §3.4 is what picks it
   *
   * ⚠️ **The question was *does the person hear about work an agent was successfully told
   * about?*** ⛔ **No — and *successfully told* is a row this app already writes.**
   * `SessionStore.stalledWorkNobodyWasToldAbout` keeps a stalled row only while its giver holds no
   * standing receipt for it — {@link SessionStore.workReportedTo} over its {@link WorkStallTold}
   * rows, which is `404`'s own de-duplicator read from the other end. ⚑ So the two recipients are
   * complements by construction — one set, read at both — rather than by two filters that happen
   * to agree, and `452` §5.1's queue of things already handled is refused by the shape.
   *
   * ## ⛔ Liveness is deliberately NOT the second clause, and the failure case is why
   *
   * ⚠️ **The obvious alternative is *admit a row only when this host is not running the giver*** —
   * §2's *when no agent can be told*, read as a fact about right now. 🔴 **It is worse where it
   * matters.** {@link tellOneParent} writes no receipt when a delivery throws, and its own docblock
   * says what that costs: *"the rest of this app run"*. ⛔ A liveness clause would go SILENT on
   * exactly that path — a live giver, a push that failed, and nobody told — which is this
   * dispatch's own defect one layer in.
   *
   * ⚑ **What the receipt clause costs instead is a FLICKER**, and it is bounded and honest: between
   * the fold and the receipt a row is true, because nobody has been told yet. ⚠️ The push is
   * milliseconds and the window that reads this polls at `LOOK_EVERY_MS`, so a person will
   * essentially never see one — and if they do, it was not a lie. ⚠️ **Longer for work an
   * interrupt cut that the turn it made room for may still go back to** (F075): the push waits for
   * that turn, and the row stands meanwhile, as true as the fold that stalls it.
   *
   * ⚠️ **So a row disappears the moment the agent path carries it.** Opening the giver registers
   * it, {@link tellAboutWorkItGaveOut} pushes, the receipt lands and this stops returning the row
   * — **the gesture that clears a row is the one that un-stalls the agent path**, which is the
   * whole of why this is a disclosure and not a second inbox.
   *
   * ⚑ **And with no slot in the predicate, this answer is derivable from a ledger alone** — the
   * same property `SessionStore`'s own readers have, and what keeps a `.brobot` bundle able to say
   * what was never delivered.
   *
   * ## ⚠️ It is NOT a timer, and HO-018 §2.2 is the reason that has to be said
   *
   * ⛔ **The PO withdrew criterion 5 because *an idle timeout on a working child is the guess* —**
   * `398` measured a known-successful compaction silent for ~90,829 ms against a maximum of 7,058,
   * *"so any threshold we could name today is a guess dressed as a fact"*. ⚑ **Nothing here names a
   * threshold.** The stall was OBSERVED — a turn ended with the piece still open — and this method
   * changes no state, arms no clock and closes nothing: it is a READ, answered when a window asks.
   * 🔴 **A deadline decides that work has failed; a read decides who gets to hear what already
   * happened**, and only the first is what §2.2 struck out.
   *
   * ## ⛔ It reports and rules nothing, exactly as its four siblings do
   *
   * ⚠️ **HO-018's principle is that the PARENT decides — wait, interrupt, re-assign or end.** This
   * adds no verb and takes none away; a person reads what was observed and goes to the conversation
   * holding the work. ⚑ **And it is carried BESIDE a person's queue rather than as a row in it** —
   * see `persons-queue.ts`' `stalledWorkView` for the table that decides it, and `533`'s wall band
   * for the precedent.
   */
  stalledWorkForAPerson(): LedgerWalk<StalledWork> {
    return this.host.forAPerson('stalledWorkForAPerson', () => this.stalledWorkForAPersonComposed())
  }

  stalledWorkForAPersonComposed(): LedgerWalk<StalledWork> {
    // ⚑ **732 · the holder's and the giver's IDENTITY names, once per conversation per answer**
    // (`729` F-1, R41): {@link oneNamingPerAnswer} named a conversation by its FOLDER until `734`,
    // and in the default one that is `brobot-workspace` for every agent a person has. ⚑ The row's
    // piece names both, so the agent's name alone is enough (D-016 · commit 7 · R3).
    const whatToCall = this.host.oneCallingPerAnswer()
    // ⚑ **D-016 · commit 7 · R3 — the asker by the piece it owns**, memoised the same way: the row's
    // piece names its holder and its giver, and nothing on it names the asker. ⚑ **F033 · its piece
    // on the chain of the one whose turn it stopped**, once per asker and piece.
    const byItsWork = new Map<string, string>()
    const nameByItsWork = (conversation: string, piece: string): string => {
      const key = `${conversation}\u0000${piece}`
      const held = byItsWork.get(key)
      if (held !== undefined) return held
      const word = this.host.nameByItsWorkUnder(conversation, piece)
      byItsWork.set(key, word)
      return word
    }
    // 🔴 **D-017 · R8** — one set for the walk, so a record it skipped is counted once.
    const unread = rowsUnreadOnce()
    const walked = this.host.shown(
      this.host.windowRoutingReads().queue('stalls', unread) ??
        this.deps.store.stalledWorkNobodyWasToldAbout(unread),
      (row) => row.owner,
    )
    return {
      walk: walked.walk,
      ledgers: walked.ledgers,
      rowsUnread: walked.rowsUnread,
      // ⛔ **`flatMap` and not `filter().map()`**, because {@link aStallItsGiverCanBeToldOf} is a
      // type guard and this is what lets the cause and the giver be handed on without a non-null
      // assertion. ⚑ The guard cannot fire over these rows — the store filtered on it — and it is
      // asked here anyway, because a `!` is how an invariant becomes a claim nothing checks.
      // ⛔ **D-016 · commit 6** — so a piece a person gave is never a row here, whatever stalled it.
      rows: walked.rows.flatMap((piece) => {
        if (!aStallItsGiverCanBeToldOf(piece)) return []
        // Quiet turns become visible only when their reminder ladder reaches the person.
        if (piece.stalledBecause === 'turn_ended') return []
        // What a restart left is the agents' to settle: the giver is told when it next runs.
        if (piece.stalledBecause === 'app_restarted') return []
        return [
          {
            piece: piece.piece,
            label: piece.label,
            title: piece.title,
            owner: piece.owner,
            // ⚑ **One naming, memoised across the whole answer** — a project manager with six
            // stalled pieces of work on one worker names that worker once. ⛔ **The identity's name
            // since `732`** (R41), never the folder.
            ownerName: whatToCall(piece.owner),
            giver: piece.giver,
            giverName: whatToCall(piece.giver),
            because: piece.stalledBecause,
            // 🔴 **729 · `725` draw 9 — and who ASKED the turn to stop**, which this copied nothing
            // of until now — see {@link StalledWork.askedToStop}. ⚑ The asker is an AGENT, so it is
            // named as an identity (R41) and never by its folder ({@link folderOf}) — ⚑ and, since
            // D-016 · commit 7, beside the piece it owns ({@link nameByItsWork}).
            askedToStop:
              piece.stalledBy === null
                ? null
                : {
                    by: piece.stalledBy.by,
                    asker: piece.stalledBy.asker,
                    askerName:
                      piece.stalledBy.asker === null
                        ? null
                        : nameByItsWork(piece.stalledBy.asker, piece.piece),
                  },
            stalledAt: piece.stalledAt,
          },
        ]
      }),
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  /**
   * Work a conversation gave whose holder a person stopped, its giver told: what *Waiting on
   * you* draws for the person to look at or hand back (`takeBackWork`). A stop the person did not
   * ask for is its holder's and giver's. ⚑ Work nobody was told about
   * is {@link stalledWorkForAPerson}'s, so each piece is in one of the two. ⚑ Only where nothing is
   * on its way to the holder ({@link nothingIsOnItsWayTo}), as the giver's own line reads it
   * ({@link theWorkThatStopped}). ⛔ A read: it changes nothing, and it is not counted as owed by a
   * person, since a row leaves when anything drives the piece again.
   */
  stoppedWorkForAPerson(): LedgerWalk<StoppedWorkForAPerson> {
    return this.host.forAPerson('stoppedWorkForAPerson', () => this.stoppedWorkForAPersonComposed())
  }

  stoppedWorkForAPersonComposed(): LedgerWalk<StoppedWorkForAPerson> {
    // ⚑ Each conversation named once per answer.
    const nameOf = this.host.oneCallingPerAnswer()
    const unread = rowsUnreadOnce()
    const found = this.host.shown(
      this.host.windowRoutingReads().queue('stops', unread) ??
        this.deps.store.stalledWorkItsGiverWasToldAbout(unread),
      (row) => row.owner,
    )
    const rows = found.rows.flatMap((row) => {
      if (!aStallItsGiverCanBeToldOf(row) || row.stalledAt === null) return []
      if (!aPersonsStopStands(this.deps.store, row.owner, unread)) return []
      if (!this.host.itsHolderIsStopped(row.owner, unread)) return []
      const { piece, label, title, owner, giver, stalledAt } = row
      const holderName = nameOf(owner)
      const giverName = nameOf(giver)
      return [{ piece, label, title, holder: owner, holderName, giver, giverName, at: stalledAt }]
    })
    // ⚑ Counted after the rows, since whether a holder stopped reads what is held for it.
    return {
      walk: found.walk,
      ledgers: found.ledgers,
      rowsUnread: unread.count,
      rows,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }
}
