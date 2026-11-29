import {
  type NotContinuedBecause,
  isFinal,
  type CutRecord,
  newNoticeId,
  type KeptCuts,
  type CutState,
} from '../../turns-the-app-cut-file'
import {
  aTurnTheAppCutText,
  A_LIMIT_IS_WAITED_FOR_AT_MOST_MS,
  continuationsInARow,
  AUTOMATIC_CONTINUATIONS_IN_A_ROW,
} from './wakes-and-restarts'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { THE_APP_ITSELF, type Caller, type RuntimeEventSink } from '../conversation-caller'
import type { HostedSession, WordsForTheNextStart } from './hosted-session'
import { onItsWayOut, type SessionSlot } from './session-slot'
import {
  isRunnableHeldMessage,
  somethingRunnableIsHeld,
  type WhereHeldWordsWait,
} from './deliveries'
import { somethingRunning, scheduleHeld } from '../../../shared/agent-state'
import type { Provider } from '@brobot2/shared'
import type { LedgerWalk } from '../../../shared/question-contracts'
import type { ProviderLimitSeen, ProviderLimitAccountLife } from '../../../shared/provider-limit'
import type { QueuedMessage } from '../queued-message'
import type { OpenTurn, SessionStore } from '../../db/session-store'
import type { TurnLimit } from '@brobot2/runtime'
import type { FactsAQueueCarries } from '../message-records'
import type { MailboxKind, UnqueuedMessageEvent } from '../../../shared/conversation-events'
import type { PieceRow } from '../../../shared/task-contracts'
import type { LaunchRegistry } from '../launch-registry'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What CutTurnContinuations reaches in RuntimeHost, each read only when called. */
interface CutTurnContinuationsHost {
  aTurnWentIn(): WeakSet<HostedSession>
  arrivals(): Map<string, Promise<void>>
  close(sessionId: string, by: Caller): Promise<void>
  continuationLife(): Map<string, HostedSession>
  cutHoldsTheFirstBatch(): Set<string>
  cutStartedTheLife(): WeakSet<HostedSession>
  cutsKept(): KeptCuts
  cutsThisLaunchContinues(): Set<string>
  flushQueued(session: HostedSession): void
  goAtTheReset(provider: Provider, until: number): void
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind?: MailboxKind,
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    id?: string,
    left?: WordsForTheNextStart,
  ): void
  identityKnown(): WeakMap<HostedSession, string | null>
  identityOf(session: HostedSession): Promise<string | null>
  keepTheCuts(next: KeptCuts): boolean
  keptStopped(sessionId: string): boolean
  launches(): LaunchRegistry
  limitAccountSnapshot(): ProviderLimitAccountLife[] | undefined
  moveTheCut(conversation: string, state: CutState): boolean
  notStalledAtTheLaunch(): Set<string>
  now(): number
  piecesTheCutsWereOn(): Map<string, string>
  publishOurs(session: HostedSession, event: UnqueuedMessageEvent): void
  publishStateIfChanged(session: HostedSession): void
  signInChangedAt(): Map<Provider, number>
  slots(): ReadonlyMap<string, SessionSlot>
  somethingIsOnItsWayTo(session: HostedSession): boolean
  sparedAtTheLaunch(): Map<string, string>
  stillOnThePieceItWasCutOn(conversation: string): boolean
  takeQueued(session: HostedSession, queued: QueuedMessage): boolean
  tellWhoeverGaveTheWork(holder: string): void
  thePieceItIsOn(service: string): PieceRow | null
  theResetItWaitsFor(provider: Provider, account?: string | null): number | null
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  watchingTheCut(): Map<string, RuntimeEventSink>
}

type CutTurnContinuationsDeps = {
  readonly store: Pick<
    SessionStore,
    | 'howATurnEnded'
    | 'piecesOwnedBy'
    | 'providerLimitsSeen'
    | 'restartedWorkLate'
    | 'theNewestTurn'
    | 'theOpenTurn'
  >
} & Pick<RuntimeHostDeps, 'turnsTheAppCut'>

/** A cut turn's continuation: whether its life goes on, what the cut left stalled, and the limit cuts kept for its next life. */
export class CutTurnContinuations {
  constructor(
    private readonly readDeps: () => CutTurnContinuationsDeps,
    private readonly host: CutTurnContinuationsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): CutTurnContinuationsDeps {
    return this.readDeps()
  }

  /**
   * 🔴 **On the life that runs it, a cut turn is continued only on the cut's account, and only if
   * nothing newer has happened in that life** — asked once the life's account is known, and again
   * at once, before the words are held.
   *
   *  - ⚑ **the same account, and nothing newer**: kept as `queued`, then the words are held under
   *    the cut's own id; they go as the life's first turn, with whatever else this app held for it;
   *  - ⛔ **another account**: not continued — nor any other cut of that provider and profile this
   *    launch holds;
   *  - ⛔ **an account not known in time**: not continued, and never tried again;
   *  - ⛔ **newer work in the life** — a turn, words of a person or an agent, a stop, a close: not
   *    continued. A stale "continue" is never sent after newer work.
   *
   * ⚑ A life this app started for it, left idle and wanted by nothing else, is stopped again.
   * ⛔ It never rejects.
   */
  async continueOnItsLife(conversation: string, owned: boolean, noticeId: string): Promise<void> {
    const session = this.host.slots().get(conversation)?.session ?? null
    let why: NotContinuedBecause | null = null
    try {
      const was = this.host.cutsKept().cuts[conversation]
      if (
        !this.host.cutsThisLaunchContinues().has(conversation) ||
        was?.noticeId !== noticeId ||
        (was.state !== 'pending' && was.state !== 'starting')
      ) {
        return
      }
      if (session === null) {
        why = 'start-failed'
        return
      }
      const identity = await this.host.identityOf(session)
      const record = this.host.cutsKept().cuts[conversation]
      // ⚑ A newer cut of the conversation is not this one's to settle.
      if (record === undefined || record.noticeId !== noticeId || isFinal(record.state)) return
      // Compare confirmed account identities only within their own namespace. Historical
      // credential digests are not evidence of the account now launching.
      const idKind = (id: string): string => id.slice(0, id.lastIndexOf(':'))
      const comparable =
        record.expected !== null &&
        identity !== null &&
        idKind(record.expected) === idKind(identity)
      // ⚑ Another account, once known, is said for every cut of its provider and profile, whatever
      // else holds this one back.
      const another = comparable && identity !== record.expected
      if (another) this.endTheCutsOf(record.provider, record.profile, conversation)
      if (
        this.host.slots().get(conversation)?.session !== session ||
        this.host.keptStopped(conversation)
      ) {
        why = 'stopped'
      } else if (
        !this.freshForTheContinuation(session) ||
        this.deps.store.theNewestTurn(conversation) !== record.turn ||
        !this.host.stillOnThePieceItWasCutOn(conversation)
      ) {
        why = 'overtaken'
      } else if (!comparable) why = 'account-not-known'
      else if (another) why = 'not-same-account'
      else if (this.theCutHasAged(record)) why = 'reset-too-far'
      // ⚑ At its provider's usage limit the words would wait for the reset, past when they are true.
      else if (this.itsLimitHolds(record, session.provider)) why = 'limited'
      else if (!this.host.moveTheCut(conversation, 'queued')) why = 'never-queued'
      else {
        this.host.continuationLife().set(conversation, session)
        if (owned) this.host.cutStartedTheLife().add(session)
        this.host.holdUntilItStarts(
          conversation,
          aTurnTheAppCutText(record.kind, record.cutAt, this.host.now(), record.provider),
          { appNotice: 'a-turn-the-app-cut' },
          undefined,
          (where) => {
            if (where !== 'nowhere') return
            this.host.continuationLife().delete(conversation)
            this.notContinued(conversation, 'never-queued')
          },
          record.noticeId,
        )
      }
    } catch (error) {
      console.warn(
        `runtime host could not continue ${conversation}'s cut turn: ${errorMessage(error)}`,
      )
      why ??= 'start-failed'
    } finally {
      this.releaseTheFirstBatch(conversation)
      if (why !== null) {
        if (owned && session !== null && this.anIdleLifeNobodyNeeds(session)) {
          await this.host.close(conversation, THE_APP_ITSELF).catch((error: unknown) => {
            console.warn(
              `runtime host could not stop ${conversation} again: ${errorMessage(error)}`,
            )
          })
        }
        if (this.host.cutsKept().cuts[conversation]?.noticeId === noticeId) {
          this.notContinued(conversation, why)
        }
      }
    }
  }

  /** ⚑ The first words a cut's start held for its account check go now. ⛔ It never throws. */
  releaseTheFirstBatch(conversation: string): void {
    if (!this.host.cutHoldsTheFirstBatch().delete(conversation)) return
    const session = this.host.slots().get(conversation)?.session
    if (session === undefined || session === null) return
    try {
      this.host.flushQueued(session)
    } catch (error) {
      console.warn(`runtime host could not send what ${conversation} held: ${errorMessage(error)}`)
    }
  }

  /**
   * ⚑ **Nothing newer in this life than the cut** — no turn has gone in it, its provider is not
   * running one of its own, nothing is being sent, stopped or closed, and what waits is this app's
   * own notices or a held new brief only, which go with the continuation.
   */
  private freshForTheContinuation(session: HostedSession): boolean {
    const slot = this.host.slots().get(session.id)
    return (
      slot !== undefined &&
      slot.session === session &&
      !onItsWayOut(slot) &&
      !this.host.aTurnWentIn().has(session) &&
      session.handle.status() === 'idle' &&
      session.flushing === null &&
      session.handingOver.length === 0 &&
      session.stopStillAsked === null &&
      session.holdingQueue === 0 &&
      session.mailbox.every(
        (queued) => queued.authorship.appNotice !== undefined || !isRunnableHeldMessage(queued),
      )
    )
  }

  /**
   * ⚑ A life this app started for a cut, that nothing else now needs: no turn, words, delivery,
   * background work, job or plan — what an idle conversation is stopped without
   * ({@link idleEnoughToStop}).
   */
  private anIdleLifeNobodyNeeds(session: HostedSession): boolean {
    const planning = session.handle.settings.planMode
    const keptBusy =
      somethingRunning(session.background) ||
      scheduleHeld(session.scheduled) ||
      planning.effective ||
      planning.requested
    return (
      this.host.slots().get(session.id)?.session === session &&
      this.freshForTheContinuation(session) &&
      !somethingRunnableIsHeld(session) &&
      !this.host.somethingIsOnItsWayTo(session) &&
      !this.host.arrivals().has(session.id) &&
      !keptBusy
    )
  }

  /**
   * ⚑ **Another account was found for this provider and profile**, so no other cut of theirs this
   * launch holds is continued: they would run on it too.
   */
  private endTheCutsOf(provider: Provider, profile: string, except: string): void {
    for (const [conversation, record] of Object.entries(this.host.cutsKept().cuts)) {
      if (conversation === except || record.state !== 'pending') continue
      if (record.provider !== provider || record.profile !== profile) continue
      this.notContinued(conversation, 'not-same-account-cohort')
    }
  }

  /**
   * ⚑ **A cut turn not continued**: its record ends, saying why, and what it leaves stalls
   * ({@link whatTheCutLeftStalls}) — unless another host runs it. ⚑ Work a job's wake-up still
   * drives is left to that wake-up ({@link stallWhatItsJobWouldHaveDriven}). ⛔ Once a cut; it never
   * throws.
   */
  notContinued(conversation: string, why: NotContinuedBecause): void {
    try {
      const record = this.host.cutsKept().cuts[conversation]
      if (record === undefined || isFinal(record.state)) return
      this.host.moveTheCut(conversation, { ended: why })
      console.info(`runtime host: ${conversation}'s cut turn is not continued (${why})`)
      if (why === 'elsewhere') return
      this.whatTheCutLeftStalls(conversation)
    } catch (error) {
      console.warn(
        `runtime host could not settle ${conversation}'s cut turn: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * ⚑ What a cut not continued leaves: work this launch's sweep spared for that very cut stalls now
   * ({@link stallWhatACutLeft}); work a cut turn's own ending stalled in this run is asked about.
   */
  private whatTheCutLeftStalls(conversation: string): void {
    const spared = this.host.sparedAtTheLaunch().get(conversation)
    this.host.sparedAtTheLaunch().delete(conversation)
    if (spared !== undefined && spared === this.host.cutsKept().cuts[conversation]?.noticeId) {
      this.stallWhatACutLeft(conversation)
    } else this.host.tellWhoeverGaveTheWork(conversation)
  }

  /**
   * ⚑ Whether a program's cut of this conversation, other than `noticeId`'s, still waits for its own
   * wake ({@link keepWhatItsProgramCut}), which asks its givers then.
   */
  aProgramsWakeComes(conversation: string, noticeId: string | undefined): boolean {
    const record = this.host.cutsKept().cuts[conversation]
    return (
      record !== undefined &&
      record.noticeId !== noticeId &&
      record.kind === 'program' &&
      record.state === 'pending'
    )
  }

  /**
   * ⚑ **The work a cut's continuation would have driven, stalled now**, its givers asked — unless the
   * conversation runs, when its own turns drive it. ⚑ Work a job's wake-up still drives is left to
   * that wake-up ({@link stallWhatItsJobWouldHaveDriven}).
   */
  stallWhatACutLeft(conversation: string): void {
    if (this.host.slots().has(conversation)) return
    const forItsJob = this.host.notStalledAtTheLaunch().has(conversation)
    // ⛔ A service stalls only the piece its cut was on, and nothing once that piece has ended: what
    // waits in its queue was never handed over, and its callers are not told of a restart.
    const aService = this.host.theServiceOf(conversation) !== null
    const itsPiece = this.host.piecesTheCutsWereOn().get(conversation)
    const held = this.deps.store
      .piecesOwnedBy(conversation)
      .filter(
        (piece) =>
          (piece.state === 'working' ||
            piece.state === 'waiting' ||
            piece.parkedOver === 'working') &&
          !(forItsJob && piece.inTheBackground !== undefined) &&
          (!aService || piece.piece === itsPiece),
      )
      .map((piece) => piece.piece)
    if (held.length === 0) return
    this.deps.store.restartedWorkLate(conversation, held, this.host.now())
    this.host.tellWhoeverGaveTheWork(conversation)
  }

  /**
   * ⚑ **A life this app started only for a cut whose words a usage limit then let go** is stopped
   * again once its flush has ended, if nothing else needs it, and the work it would have driven
   * stalls — as when the limit is found before the words are held. ⛔ It never throws.
   */
  private stopALifeOnlyTheCutNeeded(session: HostedSession): void {
    if (!this.host.cutStartedTheLife().has(session)) return
    const timer = setTimeout(() => {
      if (!this.anIdleLifeNobodyNeeds(session)) return
      void this.host.close(session.id, THE_APP_ITSELF).then(
        () => {
          try {
            this.whatTheCutLeftStalls(session.id)
          } catch (error) {
            console.warn(
              `runtime host could not stall what ${session.id}'s cut left: ${errorMessage(error)}`,
            )
          }
        },
        (error: unknown) => {
          console.warn(`runtime host could not stop ${session.id} again: ${errorMessage(error)}`)
        },
      )
    }, 0)
    timer.unref?.()
  }

  /**
   * ⚑ A cut's continuation reached its provider, from `session`: only the cut whose words they were
   * is kept as sent, and only that life's binding goes. ⛔ It never throws.
   */
  theContinuationWasSent(session: HostedSession, noticeId: string): void {
    const record = this.host.cutsKept().cuts[session.id]
    if (record?.noticeId !== noticeId) return
    if (this.host.continuationLife().get(session.id) === session)
      this.host.continuationLife().delete(session.id)
    if (record.state === 'queued') this.host.moveTheCut(session.id, 'sent')
  }

  /**
   * ⚑ **Whether a usage limit of this provider may still stand**, as an automatic continuation asks
   * it: a stopped wall not yet reset, one with no reset, a wall row that could not be read, or a
   * read that failed all hold. ⛔ Stricter than the hold an ordinary send meets
   * ({@link theResetItWaitsFor}), which only a known reset holds.
   */
  aLimitMayStillHold(
    provider: Provider,
    account: string | null = null,
    captured?: LedgerWalk<ProviderLimitSeen>,
  ): boolean {
    try {
      const now = this.host.now()
      const walk =
        captured ??
        this.deps.store.providerLimitsSeen(
          now,
          this.host.signInChangedAt(),
          this.host.limitAccountSnapshot(),
        )
      if (walk.rowsUnread > 0) return true
      return walk.rows.some(
        (wall) =>
          wall.provider === provider &&
          (account === null || wall.account === undefined || wall.account === account) &&
          wall.standing === 'stopped' &&
          (wall.resetsAt === null || wall.resetsAt > now),
      )
    } catch (error) {
      console.warn(`runtime host could not read ${provider}'s limits: ${errorMessage(error)}`)
      return true
    }
  }

  /** ⚑ Whether a cut's continuation waits on its provider's usage limit, as its kind is held. */
  private itsLimitHolds(record: CutRecord, provider: Provider): boolean {
    return record.kind === 'program' || record.kind === 'limit'
      ? this.aLimitMayStillHold(provider, record.expected)
      : this.host.theResetItWaitsFor(provider, record.expected) !== null
  }

  /** ⚑ Whether a limit's cut is past the longest it is waited for, counted from its cut. */
  theCutHasAged(record: CutRecord): boolean {
    return (
      record.kind === 'limit' && this.host.now() - record.cutAt > A_LIMIT_IS_WAITED_FOR_AT_MOST_MS
    )
  }

  /**
   * 🔴 **A continuation goes only while it is still true**, asked at each flush and again after its
   * last wait before the handover: in the life it was confirmed on, with no turn gone in that life,
   * the cut turn still the conversation's newest, and no usage limit standing. Otherwise its words
   * end unsent, and what else waits goes as it would have.
   */
  letGoOfAContinuationNotForThisLife(session: HostedSession): void {
    for (const notice of [...session.mailbox]) {
      if (notice.authorship.appNotice !== 'a-turn-the-app-cut') continue
      const why = this.whyAContinuationNoLongerGoes(session, notice)
      if (why === null) continue
      this.host.takeQueued(session, notice)
      this.host.publishOurs(session, {
        type: 'message_unqueued',
        messageId: notice.id,
        reason: 'abandoned',
        text: notice.text,
        ...notice.authorship,
      })
      this.host.publishStateIfChanged(session)
      this.aContinuationLetGo(session.id, notice.id, why)
      if (why === 'limited' || why === 'reset-too-far') this.stopALifeOnlyTheCutNeeded(session)
      // ⚑ …and a service's, whose piece ended as its words waited: nothing is left for that life.
      else if (!this.host.stillOnThePieceItWasCutOn(session.id))
        this.stopALifeOnlyTheCutNeeded(session)
    }
  }

  /**
   * ⚑ Why these held words of a continuation would no longer be true now, or `null`: they still go.
   * ⛔ It never throws: what cannot be read is taken as newer work.
   */
  private whyAContinuationNoLongerGoes(
    session: HostedSession,
    notice: QueuedMessage,
  ): NotContinuedBecause | null {
    if (this.host.continuationLife().get(session.id) !== session) return 'stopped'
    const record = this.host.cutsKept().cuts[session.id]
    if (record === undefined || record.noticeId !== notice.id || record.state !== 'queued') {
      return 'stopped'
    }
    try {
      const itsProviderIsBusy = session.handle.status() !== 'idle'
      if (
        this.host.aTurnWentIn().has(session) ||
        itsProviderIsBusy ||
        this.deps.store.theNewestTurn(session.id) !== record.turn ||
        !this.host.stillOnThePieceItWasCutOn(session.id)
      ) {
        return 'overtaken'
      }
      if (this.theCutHasAged(record)) return 'reset-too-far'
      return this.itsLimitHolds(record, session.provider) ? 'limited' : null
    } catch (error) {
      console.warn(
        `runtime host could not ask ${session.id}'s continuation: ${errorMessage(error)}`,
      )
      return 'overtaken'
    }
  }

  /**
   * ⚑ A continuation's words ended unsent: its cut ends, if those words were its own. ⚑ Nothing is
   * stalled here: the life they were for runs, or is being stopped by whoever stops it.
   */
  aContinuationLetGo(conversation: string, noticeId: string, why: NotContinuedBecause): void {
    const record = this.host.cutsKept().cuts[conversation]
    if (record?.noticeId !== noticeId) return
    this.host.continuationLife().delete(conversation)
    if (isFinal(record.state)) return
    this.host.moveTheCut(conversation, { ended: why })
    console.info(`runtime host: ${conversation}'s cut turn is not continued (${why})`)
  }

  // ──────────────────────── a turn cut by its provider's program stopping, or by a usage limit ───

  /** A conversation's open turn, or `null` when none is open or it cannot be read. */
  theOpenTurnOf(session: HostedSession): OpenTurn | null {
    try {
      return this.deps.store.theOpenTurn(session.id)
    } catch (error) {
      console.warn(`runtime host could not read ${session.id}'s open turn: ${errorMessage(error)}`)
      return null
    }
  }

  /**
   * ⚑ Whether a service may go on with its cut turn: only on the one piece it is on, which the cut
   * turn's words named or did not name. `null` for a conversation that is no service; `false` when
   * it has nothing of its own to go on with.
   */
  theServicesPieceToGoOnWith(
    conversation: string,
    piecesItNamed: readonly string[],
  ): string | false | null {
    const service = this.host.theServiceOf(conversation)
    if (service === null) return null
    const on = service === 'unknown' ? null : this.host.thePieceItIsOn(conversation)
    if (on === null || piecesItNamed.some((one) => one !== on.piece)) return false
    return on.piece
  }

  /**
   * 🔴 **A turn its provider's usage limit ended**, kept to be continued once that limit resets
   * ({@link wakeTheLimitsCuts}), on the usage limit's reset timer ({@link goAtTheReset}). ⛔ Not with
   * no reset, a reset more than {@link A_LIMIT_IS_WAITED_FOR_AT_MOST_MS} away, or one that needs
   * credits bought; not a turn a stop was asked of or that waited on a card, nor one a close ends;
   * and not the third cut after {@link AUTOMATIC_CONTINUATIONS_IN_A_ROW} continuations in a row.
   * ⛔ It never throws.
   */
  keepWhatALimitCut(session: HostedSession, turn: OpenTurn, limit: TurnLimit): void {
    if (this.deps.turnsTheAppCut === undefined || this.host.launches().closed) return
    const conversation = session.id
    try {
      const slot = this.host.slots().get(conversation)
      if (slot === undefined || slot.session !== session || onItsWayOut(slot)) return
      if (this.host.keptStopped(conversation)) return
      const asItEnded = this.deps.store.howATurnEnded(conversation, turn.id)
      if (asItEnded === null || asItEnded.stopAsked || asItEnded.refused) return
      const now = this.host.now()
      const inARow = continuationsInARow(
        this.host.cutsKept().cuts[conversation],
        asItEnded.aContinuation,
      )
      const service = this.theServicesPieceToGoOnWith(conversation, asItEnded.piecesItNamed)
      const expected = this.host.identityKnown().get(session) ?? null
      const why: NotContinuedBecause | null = turn.blocked
        ? 'blocked'
        : limit.resetsAt === undefined
          ? 'no-reset'
          : limit.creditsRequired === true
            ? 'credits-required'
            : limit.resetsAt - now > A_LIMIT_IS_WAITED_FOR_AT_MOST_MS
              ? 'reset-too-far'
              : inARow >= AUTOMATIC_CONTINUATIONS_IN_A_ROW
                ? 'continued-twice'
                : service === false
                  ? 'a-service'
                  : expected === null
                    ? 'account-not-known'
                    : null
      const record: CutRecord = {
        turn: turn.id,
        generation: turn.generation,
        kind: 'limit',
        cutAt: now,
        ...(limit.resetsAt === undefined ? {} : { resetsAt: limit.resetsAt }),
        inARow,
        provider: session.provider,
        profile: session.profileId,
        expected,
        noticeId: newNoticeId(),
        aPersonStartedIt: asItEnded.aPersonStartedIt,
        state: why === null ? 'pending' : { ended: why },
        at: now,
      }
      if (
        !this.host.keepTheCuts({
          ...this.host.cutsKept(),
          cuts: { ...this.host.cutsKept().cuts, [conversation]: record },
        })
      ) {
        return
      }
      if (why !== null || limit.resetsAt === undefined) {
        console.info(
          `runtime host: ${conversation}'s cut turn is not continued (${why ?? 'no-reset'})`,
        )
        return
      }
      // ⚑ The cut turn is this life's newest from here: only a turn after it is newer work.
      this.host.aTurnWentIn().delete(session)
      this.host.watchingTheCut().delete(conversation)
      this.host.cutsThisLaunchContinues().add(conversation)
      if (typeof service === 'string') this.host.piecesTheCutsWereOn().set(conversation, service)
      this.host.goAtTheReset(session.provider, limit.resetsAt)
    } catch (error) {
      console.warn(
        `runtime host could not keep ${conversation}'s turn its usage limit cut: ${errorMessage(error)}`,
      )
    }
  }

  /** ⚑ A cut turn waiting for its limit's reset, of a conversation a person closed, is not continued. */
  aPersonEndedItsWait(conversation: string): void {
    const record = this.host.cutsKept().cuts[conversation]
    if (record?.kind === 'limit' && record.state === 'pending') {
      this.notContinued(conversation, 'stopped')
    }
  }

  /** The limits' cuts of `provider` this run still continues, a person's own first, then newest. */
  theLimitsCutsOf(provider: Provider): readonly string[] {
    return Object.entries(this.host.cutsKept().cuts)
      .filter(
        ([conversation, record]) =>
          record.kind === 'limit' &&
          record.provider === provider &&
          record.state === 'pending' &&
          this.host.cutsThisLaunchContinues().has(conversation),
      )
      .sort(
        ([, a], [, b]) =>
          Number(b.aPersonStartedIt) - Number(a.aPersonStartedIt) || b.cutAt - a.cutAt,
      )
      .map(([conversation]) => conversation)
  }
}
