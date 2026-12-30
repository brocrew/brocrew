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
import { inATurn } from './everything-paused'
import { noWordsSinceAPersonsStop } from './reconciliation-notices'
import { SEND_A_MESSAGE_TO_CARRY_ON } from '../../error-presentation'
import {
  everyAgentIn,
  THE_APP_ITSELF,
  type Caller,
  type RuntimeEventSink,
} from '../conversation-caller'
import type { HostedSession, WordsForTheNextStart } from './hosted-session'
import type { LedgerWrites } from './ledger-writes'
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
import {
  type ServiceFacts,
  THE_ACCOUNT_READING_FAILED,
  theAccountItReadAs,
  theAccountOfACut,
  theServicesPieceToGoOnWith,
  theTurnWasCut,
} from '../../restart-disposition'
import { itsTaskWasEnded } from './reopens'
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
  markTheCutTurn(conversation: string, turn: string, at: number): void
  moveTheCut(conversation: string, state: CutState): boolean
  notStalledAtTheLaunch(): Set<string>
  now(): number
  personQueueMoved(): void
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
  writeAtOnce: LedgerWrites['writeAtOnce']
  writeIntoItsLedger: LedgerWrites['writeIntoItsLedger']
}

type CutTurnContinuationsDeps = {
  readonly store: Pick<
    SessionStore,
    | 'howATurnEnded'
    | 'lastAskToStop'
    | 'messagesWaitingIn'
    | 'newestOfType'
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
   * What whatever starts the next turn says first, where the app's end cut the last one: null once
   * a turn has gone in since, where that turn's task has ended or a service is on another, and where
   * a person stopped the conversation before it went on.
   */
  howItsTurnWasCut(conversation: string): string | null {
    const cut = this.host.cutsKept().cuts[conversation]
    if (cut === undefined || (cut.kind !== 'quit' && cut.kind !== 'crash')) return null
    if (
      typeof cut.state !== 'string' &&
      (cut.state.ended === 'stopped' ||
        cut.state.ended === 'kept-stopped' ||
        cut.state.ended === 'elsewhere')
    )
      return null
    if (this.deps.store.theNewestTurn(conversation) !== cut.turn) return null
    const turn = this.deps.store.howATurnEnded(conversation, cut.turn)
    // A crash's turn has been marked as interrupted since, as a quit's is.
    if (turn === null || !theTurnWasCut('quit', turn, cut.generation)) return null
    if (
      itsTaskWasEnded(this.deps.store, conversation, turn.piecesItNamed) ||
      this.theServicesPieceToGoOnWith(conversation, turn.piecesItNamed) === false
    )
      return null
    return aTurnTheAppCutText(cut.kind, cut.cutAt, this.host.now(), cut.provider)
  }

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
      if (record === undefined || record.noticeId !== noticeId || isFinal(record.state)) return
      // Compare confirmed account identities only within their own namespace. Historical
      // credential digests are not evidence of the account now launching.
      const account = theAccountOfACut(record.expected, identity)
      if (account === 'another') this.endTheCutsOf(record.provider, record.profile, conversation)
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
      } else if (account === 'unknown') why = 'account-not-known'
      else if (account === 'another') why = 'not-same-account'
      else if (this.theCutHasAged(record)) why = 'reset-too-far'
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

  private endTheCutsOf(provider: Provider, profile: string, except: string): void {
    for (const [conversation, record] of Object.entries(this.host.cutsKept().cuts)) {
      if (conversation === except || record.state !== 'pending') continue
      if (record.provider !== provider || record.profile !== profile) continue
      this.notContinued(conversation, 'not-same-account-cohort')
    }
  }

  notContinued(conversation: string, why: NotContinuedBecause): void {
    try {
      const record = this.host.cutsKept().cuts[conversation]
      if (record === undefined || isFinal(record.state)) return
      this.host.moveTheCut(conversation, { ended: why })
      console.info(`runtime host: ${conversation}'s cut turn is not continued (${why})`)
      if (why === 'elsewhere') return
      this.whatTheCutLeftStalls(conversation)
      // An open conversation keeps its work as it reads; only a closed one is marked.
      if (!this.host.slots().has(conversation)) {
        this.host.markTheCutTurn(conversation, record.turn, this.host.now())
      }
    } catch (error) {
      console.warn(
        `runtime host could not settle ${conversation}'s cut turn: ${errorMessage(error)}`,
      )
    }
  }

  private whatTheCutLeftStalls(conversation: string): void {
    const spared = this.host.sparedAtTheLaunch().get(conversation)
    this.host.sparedAtTheLaunch().delete(conversation)
    if (spared !== undefined && spared === this.host.cutsKept().cuts[conversation]?.noticeId) {
      this.stallWhatACutLeft(conversation)
    } else this.host.tellWhoeverGaveTheWork(conversation)
  }

  aProgramsWakeComes(conversation: string, noticeId: string | undefined): boolean {
    const record = this.host.cutsKept().cuts[conversation]
    return (
      record !== undefined &&
      record.noticeId !== noticeId &&
      record.kind === 'program' &&
      record.state === 'pending'
    )
  }

  stallWhatACutLeft(conversation: string): void {
    if (this.host.slots().has(conversation)) return
    const forItsJob = this.host.notStalledAtTheLaunch().has(conversation)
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

  theContinuationWasSent(session: HostedSession, noticeId: string): void {
    const record = this.host.cutsKept().cuts[session.id]
    if (record?.noticeId !== noticeId) return
    if (this.host.continuationLife().get(session.id) === session)
      this.host.continuationLife().delete(session.id)
    if (record.state === 'queued') this.host.moveTheCut(session.id, 'sent')
  }

  /** The first failed handover of a continuation puts its work back in the person's queue. */
  aContinuationWasNotTaken(batch: readonly QueuedMessage[]): void {
    const cut = batch.find(({ authorship }) => authorship.appNotice === 'a-turn-the-app-cut')
    if (cut === undefined || cut.continuationSendFailed === true) return
    cut.continuationSendFailed = true
    this.host.personQueueMoved()
  }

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

  private itsLimitHolds(record: CutRecord, provider: Provider): boolean {
    return record.kind === 'program' || record.kind === 'limit'
      ? this.aLimitMayStillHold(provider, record.expected)
      : this.host.theResetItWaitsFor(provider, record.expected) !== null
  }

  theCutHasAged(record: CutRecord): boolean {
    return (
      record.kind === 'limit' && this.host.now() - record.cutAt > A_LIMIT_IS_WAITED_FOR_AT_MOST_MS
    )
  }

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
      else if (!this.host.stillOnThePieceItWasCutOn(session.id))
        this.stopALifeOnlyTheCutNeeded(session)
    }
  }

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

  theServicesPieceToGoOnWith(
    conversation: string,
    piecesItNamed: readonly string[],
  ): string | false | null {
    return theServicesPieceToGoOnWith(this.serviceFacts(conversation), piecesItNamed)
  }

  serviceFacts(conversation: string): ServiceFacts {
    return {
      service: () => this.host.theServiceOf(conversation),
      pieceItIsOn: () => this.host.thePieceItIsOn(conversation),
    }
  }

  keepWhatALimitCut(session: HostedSession, turn: OpenTurn, limit: TurnLimit): void {
    if (this.deps.turnsTheAppCut === undefined || this.host.launches().closed) return
    const conversation = session.id
    try {
      const slot = this.host.slots().get(conversation)
      if (slot === undefined || slot.session !== session || onItsWayOut(slot)) return
      if (this.host.keptStopped(conversation)) return
      // A person's stop ended its wait for a limit, whatever it did by itself since.
      if (noWordsSinceAPersonsStop(this.deps.store, conversation)) return
      const asItEnded = this.deps.store.howATurnEnded(conversation, turn.id)
      if (asItEnded === null || asItEnded.stopAsked || asItEnded.refused) return
      const now = this.host.now()
      const inARow = continuationsInARow(
        this.host.cutsKept().cuts[conversation],
        asItEnded.aContinuation,
      )
      const service = this.theServicesPieceToGoOnWith(conversation, asItEnded.piecesItNamed)
      const expected = theAccountItReadAs(this.host.identityKnown().get(session))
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
                  : expected === THE_ACCOUNT_READING_FAILED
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

  aPersonEndedItsWait(conversation: string, everyTurn = false): void {
    const record = this.host.cutsKept().cuts[conversation]
    if (record === undefined || isFinal(record.state)) return
    if (!everyTurn && record.kind !== 'program' && record.kind !== 'limit') return
    // Newer words went in after its cut: it no longer waits to go on, and there is nothing to say.
    const itWaits =
      record.kind === 'program' || this.deps.store.theNewestTurn(conversation) === record.turn
    // Written as any stop is, so whoever gave the work hears whose it was.
    if (itWaits)
      this.host.writeIntoItsLedger(conversation, {
        type: 'work_interrupted',
        by: 'a-person',
        ...(everyTurn ? { everyAgent: true } : {}),
      })
    this.notContinued(conversation, 'stopped')
    // A program's own line is written with its cut's end.
    if (itWaits && record.kind !== 'program') this.saySendAMessageToCarryOn(conversation)
    // It may have started again already and only hold its words, as while everything is paused.
    const session = this.host.slots().get(conversation)?.session
    if (!session) return
    this.letGoOfAContinuationNotForThisLife(session)
    this.host.publishStateIfChanged(session)
  }

  /** Whether the turn a refused login cut is the last there: none has run or been sent since. */
  itsRefusedTurnIsTheLast(conversation: string): boolean {
    const session = this.host.slots().get(conversation)?.session
    if (session && (inATurn(session) || this.host.somethingIsOnItsWayTo(session))) return false
    const newest = this.deps.store.newestOfType
    const ended = newest?.(conversation, 'turn')
    return (
      ended?.event.type === 'turn' &&
      ended.event.loginRefused === true &&
      (newest?.(conversation, 'user_turn')?.ordinal ?? -1) < ended.ordinal
    )
  }

  /** A person stopped what would have gone on by itself after a sign-in change. */
  aPersonEndedItsCarryOn(conversation: string, by: Caller): void {
    const stops = everyAgentIn(by).everyAgent ? undefined : 'of-it-alone'
    // A stop after new words is one more, also where they still wait.
    const written = Math.max(
      -1,
      ...this.deps.store.messagesWaitingIn(conversation).map(({ ordinal }) => ordinal),
    )
    if (noWordsSinceAPersonsStop(this.deps.store, conversation, stops, written)) return
    this.host.writeAtOnce(conversation, {
      type: 'work_interrupted',
      by: 'a-person',
      ...everyAgentIn(by),
    })
    this.saySendAMessageToCarryOn(conversation)
    this.host.tellWhoeverGaveTheWork(conversation)
  }

  private saySendAMessageToCarryOn(conversation: string): void {
    this.host.writeAtOnce(conversation, {
      type: 'error',
      message: SEND_A_MESSAGE_TO_CARRY_ON,
      presentation: { message: SEND_A_MESSAGE_TO_CARRY_ON },
      fatal: false,
      wordOf: 'this-app',
    })
  }

  /** A person stopped every turn: one that was cut and waits to go on stays stopped too. */
  aPersonStoppedEveryTurn(): void {
    for (const conversation of Object.keys(this.host.cutsKept().cuts))
      this.aPersonEndedItsWait(conversation, true)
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
