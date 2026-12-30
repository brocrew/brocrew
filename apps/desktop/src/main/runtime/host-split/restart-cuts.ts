import type { LaunchRegistry } from '../launch-registry'
import { CutTurnContinuations } from './cut-turn-continuations'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { CLOSED_BEFORE_YOU_ANSWERED, CUT_OFF_IN_A_ROW } from '../../error-presentation'
import type { RuntimeHostDeps } from '../host-dependencies'
import { type RuntimeEventSink } from '../conversation-caller'
import { type Provider } from '@brobot2/shared'
import { type RuntimeEventMessage } from '../../../shared/runtime-ipc'
import { ITS_SERVER_LOST_ITS_TURN } from '../../../shared/work-reconciliation'
import { type ArchivedConversations } from '../../archived-file'
import type { LeftRunning, OpenTurn } from '../../db/session-store'
import type { LedgerWalk } from '../../../shared/question-contracts'
import { type ProviderLimitSeen } from '../../../shared/provider-limit'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import {
  isFinal,
  newNoticeId,
  withoutOldCuts,
  type CutRecord,
  type CutState,
  type KeptCuts,
  type NotContinuedBecause,
} from '../../turns-the-app-cut-file'
import { isRunnableHeldMessage, type Startable } from './deliveries'
import { type HostedSession } from './hosted-session'
import type { LedgerWrites } from './ledger-writes'
import type { TheAssistant } from '../the-assistant'
import {
  A_LIMIT_IS_WAITED_FOR_AT_MOST_MS,
  AUTOMATIC_CONTINUATIONS_IN_A_ROW,
  continuationsInARow,
  theTurnWasCut,
} from './wakes-and-restarts'
import {
  aTurnLeftRunningVerdict,
  cutInFlightVerdict,
  pendingCutVerdict,
  THE_ACCOUNT_READING_FAILED,
  theAccountItReadAs,
} from '../../restart-disposition'
import { type SessionSlot, onItsWayOut } from './session-slot'

type RestartCutsDeps = Pick<RuntimeHostDeps, 'store' | 'turnsTheAppCut'>

/** What RestartCuts reaches in RuntimeHost, each read only when called. */
interface RestartCutsHost {
  aProgramsWakeComes(conversation: string, noticeId: string | undefined): boolean
  askItsGiversAgain(conversation: string): void
  continuationLife(): ReadonlyMap<string, HostedSession>
  continueOnItsLife(conversation: string, owned: boolean, noticeId: string): Promise<void>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  writeIntoItsLedger: LedgerWrites['writeIntoItsLedger']
  goAtTheReset(provider: Provider, until: number): void
  forgetTheAccountsOf(gone: ReadonlySet<string>): void
  keptStopped(sessionId: string): boolean
  notContinued(conversation: string, why: NotContinuedBecause): void
  personQueueMoved(): void
  /** Reads the provider limits for the hold; undefined when the read failed. */
  readTheWalls(now: number): LedgerWalk<ProviderLimitSeen> | undefined
  releaseTheFirstBatch(conversation: string): void
  runsOrStartsHere(sessionId: string): boolean
  startable(sessionId: string): Startable | null
  theCutHasAged(record: CutRecord): boolean
  theLimitsCutsOf(provider: Provider): readonly string[]
  theOpenTurnOf(session: HostedSession): OpenTurn | null
  theResetItWaitsFor(provider: Provider, account?: string | null): number | null
  wakeInRestartOrder(conversation: string, noticeId?: string): Promise<void>
  hadInHand: TheAssistant['hadInHand']
  whatWasPassedOnEnded: TheAssistant['whatWasPassedOnEnded']
  aProgramStartsAgainAfterMs(): number
  archived(): ArchivedConversations
  cutHoldsTheFirstBatch(): Set<string>
  cutTurnContinuations(): CutTurnContinuations
  cutsAreReadable(): boolean
  setCutsAreReadable(value: boolean): void
  cutsKept(): KeptCuts
  setCutsKept(value: KeptCuts): void
  showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void
  cutsThisLaunchContinues(): Set<string>
  identityKnown(): WeakMap<HostedSession, string | null>
  lastLimitWake(): Map<Provider, number>
  setLastPacedStart(value: number): void
  launches(): LaunchRegistry
  limitLines(): Map<Provider, Promise<void>>
  limitWakesApartMs(): number
  limitWakesPlanned(): Set<string>
  lookAtTheLimitAgainMs(): number
  now(): () => number
  piecesTheCutsWereOn(): Map<string, string>
  restartWakes(): Promise<void>
  setRestartWakes(value: Promise<void>): void
  slots(): Map<string, SessionSlot>
  sparedAtTheLaunch(): Map<string, string>
  startComingAfterTheRestart(): Set<string>
  /** Whether a job of its own starts it at this launch. */
  startsForAJob(conversation: string): boolean
  startsInFlight(): Map<string, Promise<string>>
  startupAwaitingActivation(): boolean
  upSince(): number
  watchingTheCut(): Map<string, RuntimeEventSink>
}

/** Whether the app's end cut its turn off, and it had gone on by itself too often before. */
function wasCutInARow({ kind, state }: CutRecord): boolean {
  return (
    (kind === 'quit' || kind === 'crash') &&
    typeof state !== 'string' &&
    state.ended === 'continued-twice'
  )
}

/**
 * The turns a restart or a provider limit cut: kept across a quit, judged at the next start, and
 * continued or let go.
 */
export class RestartCuts {
  /** The conversations this launch found cut off once more than they go on by themselves. */
  private readonly cutOnceMore = new Set<string>()

  constructor(
    private readonly readDeps: () => RestartCutsDeps,
    private readonly host: RestartCutsHost,
  ) {}

  private get deps(): RestartCutsDeps {
    return this.readDeps()
  }

  takeTheKeptCuts(): void {
    const kept = this.deps.turnsTheAppCut
    if (kept === undefined) return
    try {
      this.host.setCutsKept(withoutOldCuts(kept.read(), this.host.now()()))
      this.host.setCutsAreReadable(true)
    } catch (error) {
      this.host.setCutsAreReadable(false)
      console.warn(`runtime host could not read the turns it cut: ${errorMessage(error)}`)
    }
  }

  keepTheCuts(next: KeptCuts): boolean {
    const kept = this.deps.turnsTheAppCut
    if (kept === undefined) return false
    const before = this.host.cutsKept().cuts
    try {
      kept.write(next)
      this.host.setCutsKept(next)
    } catch (error) {
      console.warn(`runtime host could not keep the turns it cut: ${errorMessage(error)}`)
      return false
    }
    this.sayWhichNoLongerGoOn(before, next.cuts)
    return true
  }

  /** What nobody had answered in it when the app closed, while no turn has come since. */
  askedAtTheClose(conversation: string): HostedSession['askedAtTheClose'] {
    const cut = this.host.cutsKept().cuts[conversation]
    return cut?.asked !== undefined && this.deps.store.theNewestTurn(conversation) === cut.turn
      ? cut.asked
      : null
  }

  /** Whether to say that the app was closed over a question: not where something goes on there. */
  private wasClosedBeforeTheyAnswered(conversation: string, state: CutState): boolean {
    return (
      typeof state !== 'string' &&
      state.ended !== 'stopped' &&
      state.ended !== 'kept-stopped' &&
      state.ended !== 'elsewhere' &&
      this.askedAtTheClose(conversation) !== null &&
      !this.deps.store.messagesWaitingIn(conversation).some(isRunnableHeldMessage)
    )
  }

  /**
   * A conversation said that it carries on by itself after its program stopped, and now does not; or
   * the app was closed before the person answered it, and nothing goes on there.
   */
  private sayWhichNoLongerGoOn(before: KeptCuts['cuts'], now: KeptCuts['cuts']): void {
    for (const [conversation, was] of Object.entries(before)) {
      const is = now[conversation]
      // Deleted with its conversation.
      if (isFinal(was.state) || is === undefined) continue
      if (is.noticeId === was.noticeId && typeof is.state === 'string') continue
      try {
        // A newer turn has it in hand then, and says how it ended.
        if (typeof is.state !== 'string' && is.state.ended !== 'overtaken')
          this.host.whatWasPassedOnEnded(conversation)
        if (this.wasClosedBeforeTheyAnswered(conversation, is.state))
          this.host.writeIntoItsLedger(conversation, {
            type: 'error',
            message: CLOSED_BEFORE_YOU_ANSWERED,
            presentation: { message: CLOSED_BEFORE_YOU_ANSWERED },
            fatal: false,
            wordOf: 'this-app',
          })
        if (was.kind !== 'program') continue
        this.host.writeIntoItsLedger(conversation, {
          type: 'error',
          message: 'BroCrew does not start its program again.',
          fatal: false,
          wordOf: 'this-app',
          programStopped: {},
        })
      } catch (error) {
        console.warn(
          `runtime host could not say that ${conversation} does not go on: ${errorMessage(error)}`,
        )
      }
    }
  }

  /** Whether its last turn was cut off too often in a row to go on, and nothing starts it now. */
  waitsForAMessage(conversation: string): boolean {
    const cut = this.host.cutsKept().cuts[conversation]
    return (
      cut !== undefined &&
      wasCutInARow(cut) &&
      this.deps.store.theNewestTurn(conversation) === cut.turn &&
      !this.host.startComingAfterTheRestart().has(conversation) &&
      !this.host.startsForAJob(conversation) &&
      !this.host.keptStopped(conversation)
    )
  }

  /**
   * Once this launch has planned every start: a conversation cut off too often in a row to go on by
   * itself, and that nothing starts now, says that it waits for a message, and so does its work.
   */
  sayWhichWait(): void {
    for (const conversation of this.cutOnceMore) {
      const cut = this.host.cutsKept().cuts[conversation]
      try {
        if (cut === undefined || !this.waitsForAMessage(conversation)) continue
        // Somebody wrote to it before this launch had finished: it is starting for that.
        if (this.host.runsOrStartsHere(conversation)) continue
        // What somebody stopped before the cut keeps its own word.
        const left = this.deps.store
          .piecesOwnedBy(conversation)
          .filter(
            ({ stalledBecause, stalledAt }) =>
              (stalledBecause === 'turn_interrupted' || stalledBecause === 'app_restarted') &&
              (stalledAt ?? 0) >= cut.cutAt,
          )
          .map(({ piece }) => piece)
        this.deps.store.restartedWorkLate(conversation, left, this.host.now()(), true)
        if (this.askedAtTheClose(conversation) !== null) continue
        this.host.writeIntoItsLedger(conversation, {
          type: 'error',
          message: CUT_OFF_IN_A_ROW,
          presentation: { message: CUT_OFF_IN_A_ROW },
          fatal: false,
          wordOf: 'this-app',
        })
      } catch (error) {
        console.warn(
          `runtime host could not say that ${conversation} waits: ${errorMessage(error)}`,
        )
      }
    }
    this.cutOnceMore.clear()
  }

  /** A holder's cut whose words have not been sent: its recovery reads what that turn drove. */
  unsentCutOf(owner: string): CutRecord | undefined {
    const cut = this.host.cutsAreReadable() ? this.host.cutsKept().cuts[owner] : undefined
    return cut?.state === 'sent' ? undefined : cut
  }

  moveTheCut(conversation: string, state: CutState): boolean {
    const record = this.host.cutsKept().cuts[conversation]
    if (record === undefined) return false
    return this.keepTheCuts({
      ...this.host.cutsKept(),
      cuts: {
        ...this.host.cutsKept().cuts,
        [conversation]: { ...record, state, at: this.host.now()() },
      },
    })
  }

  aCutToContinue(conversation: string): boolean {
    return (
      this.host.cutsThisLaunchContinues().has(conversation) &&
      this.host.cutsKept().cuts[conversation]?.state === 'pending'
    )
  }

  /** Whether the turn last cut there still goes on by itself. */
  aCutStillGoesOn(conversation: string): boolean {
    const cut = this.host.cutsKept().cuts[conversation]
    return (
      cut !== undefined &&
      !isFinal(cut.state) &&
      this.deps.store.theNewestTurn(conversation) === cut.turn
    )
  }

  /** A quit's interruption waits on the app while the turn that drove it is due to resume. */
  resumesTheInterruptedPiece(owner: string, piece: string, stalledAt: number | null): boolean {
    if (!this.host.cutsAreReadable()) return false
    const cut = this.host.cutsKept().cuts[owner]
    if (cut?.kind !== 'quit' || isFinal(cut.state) || stalledAt === null || stalledAt < cut.cutAt)
      return false
    try {
      return (
        this.isResumingCut(owner, cut) &&
        this.deps.store.theNewestTurn(owner) === cut.turn &&
        this.deps.store.reconciliationDrivenByTurn(owner, cut.turn).includes(piece)
      )
    } catch {
      // Without the turn's evidence, leave the work visible.
      return false
    }
  }

  private isResumingCut(owner: string, cut: CutRecord): boolean {
    if (cut.state === 'queued') {
      const slot = this.host.slots().get(owner)
      const session = this.host.continuationLife().get(owner)
      return (
        session !== undefined &&
        slot?.phase === 'live' &&
        slot.session === session &&
        session.liveness.current.state !== 'disconnected' &&
        session.mailbox.some(
          (message) =>
            message.id === cut.noticeId &&
            message.continuationSendFailed !== true &&
            message.retryAfterUsageRefusal === undefined,
        )
      )
    }
    if (this.host.startComingAfterTheRestart().has(owner)) return true
    // The first queue read can precede startup activation. Use the same eligibility decision
    // as the repair, and only while the startup plan can still be registered.
    return (
      cut.state === 'pending' &&
      this.host.startupAwaitingActivation() &&
      !this.host.archived().has(owner) &&
      !this.host.keptStopped(owner) &&
      (this.host.runsOrStartsHere(owner) || this.host.startable(owner) !== null) &&
      this.pendingVerdict(owner, cut, this.host.upSince()).continues
    )
  }

  private pendingVerdict(conversation: string, record: CutRecord, launchedAt: number) {
    return pendingCutVerdict({
      record,
      launchedAt,
      turn: () => this.deps.store.howATurnEnded(conversation, record.turn),
      newestTurn: () => this.deps.store.theNewestTurn(conversation),
      service: this.host.cutTurnContinuations().serviceFacts(conversation),
    })
  }

  whatACrashLeftRunning(elsewhere: ReadonlySet<string>): readonly LeftRunning[] {
    if (this.deps.turnsTheAppCut === undefined) return []
    try {
      return this.deps.store.whatACrashLeftRunning(elsewhere)
    } catch (error) {
      console.warn(`runtime host could not read what a crash left running: ${errorMessage(error)}`)
      return []
    }
  }

  /** Writes what a close writes into a turn this start found open, and shows it to the windows. */
  markTheCutTurn(conversation: string, turn: string, at: number): void {
    const row = this.deps.store.markTheCutTurn(conversation, turn, at)
    if (row !== null) this.host.showTheWindowsLookingAt(conversation, row)
  }

  /** The turns a stop cut, but for those a continuation is planned for: it says they were cut. */
  markTheTurnsTheStopCut(
    leftRunning: readonly LeftRunning[],
    continuing: ReadonlySet<string>,
    at: number,
    owners?: ReadonlySet<string>,
  ): void {
    for (const { sessionId, turn } of leftRunning) {
      if (turn === null || continuing.has(sessionId)) continue
      if (owners === undefined || owners.has(sessionId)) this.markTheCutTurn(sessionId, turn.id, at)
    }
  }

  keepTheTurnsTheQuitCuts(closing: readonly HostedSession[]): void {
    if (this.deps.turnsTheAppCut === undefined) return
    try {
      const now = this.host.now()()
      const cuts: Record<string, CutRecord> = { ...this.host.cutsKept().cuts }
      let found = false
      for (const session of closing) {
        // One waiting for an answer is cut too: the close takes its question away.
        const status = session.handle.status()
        if (status !== 'working' && status !== 'waiting_permission') continue
        if (session.stopStillAsked !== null) continue
        const turn = this.deps.store.theOpenTurn(session.id)
        if (turn === null) continue
        const open = [...session.openCards.values()].filter(({ answered }) => answered !== true)
        const aPermission = open.some(({ asked }) => asked.type === 'permission_request')
        const asItStands = this.deps.store.howATurnEnded(session.id, turn.id)
        cuts[session.id] = {
          turn: turn.id,
          generation: turn.generation,
          kind: 'quit',
          cutAt: now,
          inARow: continuationsInARow(cuts[session.id], asItStands?.aContinuation === true),
          provider: session.provider,
          profile: session.profileId,
          expected: theAccountItReadAs(this.host.identityKnown().get(session)),
          noticeId: newNoticeId(),
          aPersonStartedIt: session.aPersonsWordsOpenedIt,
          ...(open.length === 0 ? {} : { asked: aPermission ? 'permission' : 'answer' }),
          state: 'pending',
          at: now,
        }
        found = true
      }
      if (found) this.keepTheCuts({ ...this.host.cutsKept(), cuts })
    } catch (error) {
      console.warn(`runtime host could not keep the turns its quit cuts: ${errorMessage(error)}`)
    }
  }

  theCutsToContinue(
    leftRunning: readonly LeftRunning[],
    launchedAt: number,
    owners?: ReadonlySet<string>,
  ): Set<string> {
    const continuing = new Set<string>()
    if (this.deps.turnsTheAppCut === undefined) return continuing
    try {
      const now = this.host.now()()
      const cuts: Record<string, CutRecord> = { ...this.host.cutsKept().cuts }
      const piecesOn = new Map<string, string>()
      const judged = new Set<string>()
      const end = (conversation: string, why: NotContinuedBecause): void => {
        judged.add(conversation)
        const record = cuts[conversation]
        if (record !== undefined) cuts[conversation] = { ...record, state: { ended: why }, at: now }
      }
      for (const [conversation, record] of Object.entries(cuts)) {
        if (owners !== undefined && !owners.has(conversation)) continue
        if (record.state !== 'starting' && record.state !== 'queued') continue
        const became =
          record.state === 'queued'
            ? this.deps.store.whatBecameOfAMessage(conversation, record.noticeId)
            : null
        const settled = cutInFlightVerdict(record.state, became)
        if (settled === 'sent') cuts[conversation] = { ...record, state: 'sent', at: now }
        else end(conversation, settled.ended)
      }
      for (const left of leftRunning) {
        if (owners !== undefined && !owners.has(left.sessionId)) continue
        if (left.turn === null) continue
        const blocked = left.turn.blocked || left.status === 'waiting_permission'
        // A quit that kept this turn and then died before closing it: it stands, unless the turn
        // has since come to wait on a person.
        const verdict = aTurnLeftRunningVerdict(
          blocked,
          cuts[left.sessionId]?.turn === left.turn.id,
        )
        if (!('record' in verdict)) {
          if ('end' in verdict) end(left.sessionId, verdict.end)
          continue
        }
        const recorded = this.deps.store.find(left.sessionId)
        if (recorded === null) continue
        const life = this.host.cutsKept().lives[left.sessionId]
        const asItStands = this.deps.store.howATurnEnded(left.sessionId, left.turn.id)
        cuts[left.sessionId] = {
          turn: left.turn.id,
          generation: left.turn.generation,
          kind: 'crash',
          cutAt: left.lastAt ?? left.turn.openedAt,
          inARow: continuationsInARow(cuts[left.sessionId], asItStands?.aContinuation === true),
          provider: recorded.provider,
          profile: recorded.profileId ?? DEFAULT_PROFILE_ID,
          expected:
            life !== undefined &&
            this.deps.store.aLifeOpenedTheTurn(left.sessionId, left.turn.id, life)
              ? life.identity
              : THE_ACCOUNT_READING_FAILED,
          noticeId: newNoticeId(),
          aPersonStartedIt: false,
          state: verdict.record,
          at: now,
        }
        judged.add(left.sessionId)
      }
      for (const [conversation, record] of Object.entries(cuts)) {
        if (owners !== undefined && !owners.has(conversation)) continue
        if (record.state !== 'pending') continue
        const verdict = this.pendingVerdict(conversation, record, launchedAt)
        if (!verdict.continues) {
          end(conversation, verdict.ended)
          const ended = cuts[conversation]
          if (ended !== undefined && wasCutInARow(ended)) this.cutOnceMore.add(conversation)
          continue
        }
        if (verdict.piece !== null) piecesOn.set(conversation, verdict.piece)
        cuts[conversation] = { ...record, aPersonStartedIt: verdict.aPersonStartedIt }
        continuing.add(conversation)
        judged.add(conversation)
      }
      if (!this.keepTheCuts({ ...this.host.cutsKept(), cuts })) return new Set()
      for (const conversation of continuing) {
        this.host.cutsThisLaunchContinues().add(conversation)
        const spared = cuts[conversation]?.noticeId
        if (spared !== undefined) this.host.sparedAtTheLaunch().set(conversation, spared)
      }
      for (const [conversation, piece] of piecesOn)
        this.host.piecesTheCutsWereOn().set(conversation, piece)
      for (const conversation of judged) this.whatItsCutTurnHadInHand(conversation)
    } catch (error) {
      console.warn(`runtime host could not read the turns it cut: ${errorMessage(error)}`)
      return new Set()
    }
    return continuing
  }

  /** Told once this start has gone on to its wake-ups, where its turn does not go on. */
  private whatItsCutTurnHadInHand(conversation: string): void {
    const cut = this.host.cutsKept().cuts[conversation]
    if (cut === undefined || this.deps.store.theNewestTurn(conversation) !== cut.turn) return
    const newest = this.deps.store.newestOfType
    const ended = newest?.(conversation, 'turn')
    const began = newest?.(conversation, 'user_turn')
    this.host.hadInHand(
      conversation,
      this.deps.store.whoPassedOn(conversation, cut.turn),
      ended?.event.type === 'turn' && ended.ordinal > (began?.ordinal ?? -1)
        ? ended.event
        : { type: 'turn', state: 'interrupted' },
    )
    void this.host.restartWakes().then(() => this.host.whatWasPassedOnEnded(conversation))
  }

  continueTheCutTurns(continuing: ReadonlySet<string>, elsewhere: ReadonlySet<string>): void {
    const order = [...continuing]
      .flatMap((conversation) => {
        const record = this.host.cutsKept().cuts[conversation]
        return record === undefined ? [] : [{ conversation, record }]
      })
      .sort(
        (a, b) =>
          Number(b.record.aPersonStartedIt) - Number(a.record.aPersonStartedIt) ||
          b.record.cutAt - a.record.cutAt,
      )
    const limits = new Set<Provider>()
    for (const { conversation, record } of order) {
      try {
        if (elsewhere.has(conversation)) this.host.notContinued(conversation, 'elsewhere')
        else if (
          !this.host.runsOrStartsHere(conversation) &&
          this.host.startable(conversation) === null
        ) {
          this.host.notContinued(conversation, 'not-startable')
        } else if (this.host.archived().has(conversation) || this.host.keptStopped(conversation)) {
          this.host.notContinued(conversation, 'kept-stopped')
        } else if (record.kind === 'limit') {
          limits.add(record.provider)
        } else if (!this.host.startComingAfterTheRestart().has(conversation)) {
          this.host.startComingAfterTheRestart().add(conversation)
          const { noticeId } = record
          this.host.setRestartWakes(
            this.host
              .restartWakes()
              .then(() => this.host.wakeInRestartOrder(conversation, noticeId)),
          )
        }
      } catch (error) {
        console.warn(
          `runtime host could not plan the continuation of ${conversation}'s cut turn: ${errorMessage(error)}`,
        )
      }
    }
    for (const provider of limits) this.wakeTheLimitsCuts(provider)
  }

  async startForTheCut(conversation: string, noticeId: string): Promise<void> {
    const watching = this.host.watchingTheCut().get(conversation)
    this.host.watchingTheCut().delete(conversation)
    if (!this.aCutToContinue(conversation)) return
    if (this.host.cutsKept().cuts[conversation]?.noticeId !== noticeId) return
    try {
      if (this.host.launches().closed) return
      if (this.host.keptStopped(conversation)) {
        this.host.notContinued(conversation, 'kept-stopped')
        return
      }
      const record = this.host.cutsKept().cuts[conversation]
      if (record !== undefined && !this.theCutStillStands(conversation, record)) {
        this.host.notContinued(conversation, 'not-cut')
        return
      }
      // A turn went in while it waited its turn: nothing to start it for.
      if (
        this.deps.store.theNewestTurn(conversation) !==
        this.host.cutsKept().cuts[conversation]?.turn
      ) {
        this.host.notContinued(conversation, 'overtaken')
        return
      }
      let owned = false
      const slot = this.host.slots().get(conversation)
      if (!this.host.runsOrStartsHere(conversation)) {
        if (!this.theCutsStartBegins(conversation)) return
        owned = true
        console.info(`runtime host: starting ${conversation} — its turn was cut`)
        await this.host.ensureRunning(conversation, watching?.alive === true ? watching : null)
      } else {
        await this.host
          .startsInFlight()
          .get(conversation)
          ?.catch(() => undefined)
        if (slot !== undefined && slot.session === null && !onItsWayOut(slot)) await slot.arrived
      }
      await this.host.continueOnItsLife(conversation, owned, noticeId)
    } catch (error) {
      this.host.releaseTheFirstBatch(conversation)
      if (this.host.cutsKept().cuts[conversation]?.noticeId !== noticeId) return
      if (this.host.keptStopped(conversation)) this.host.notContinued(conversation, 'kept-stopped')
      else {
        console.warn(
          `runtime host could not start ${conversation} to continue its cut turn: ${errorMessage(error)}`,
        )
        this.host.notContinued(conversation, 'start-failed')
      }
    }
  }

  theCutsStartBegins(conversation: string): boolean {
    if (!this.moveTheCut(conversation, 'starting')) {
      this.host.notContinued(conversation, 'start-failed')
      return false
    }
    this.host.cutHoldsTheFirstBatch().add(conversation)
    return true
  }

  aPacedStartEnded(conversation: string, noticeId: string | undefined): void {
    this.host.setLastPacedStart(performance.now())
    if (this.host.aProgramsWakeComes(conversation, noticeId)) return
    const wasPlanned = this.host.startComingAfterTheRestart().delete(conversation)
    if (wasPlanned && this.host.cutsKept().cuts[conversation]?.kind === 'quit')
      this.host.personQueueMoved()
    this.host.askItsGiversAgain(conversation)
  }

  aLimitMayStillHold(
    provider: Provider,
    account: string | null = null,
    captured?: LedgerWalk<ProviderLimitSeen>,
  ): boolean {
    return this.host.cutTurnContinuations().aLimitMayStillHold(provider, account, captured)
  }

  aContinuationLetGo(conversation: string, noticeId: string, why: NotContinuedBecause): void {
    return this.host.cutTurnContinuations().aContinuationLetGo(conversation, noticeId, why)
  }

  theServicesPieceToGoOnWith(
    conversation: string,
    piecesItNamed: readonly string[],
  ): string | false | null {
    return this.host.cutTurnContinuations().theServicesPieceToGoOnWith(conversation, piecesItNamed)
  }

  /**
   * A turn whose program on its server is gone, so a person is shown it until the conversation goes
   * on, and the conversation says so in one line. Kept as ended, never pending: the app does not go
   * on with it.
   */
  keepWhatItsServerCut(conversation: string, turn: OpenTurn): void {
    try {
      const recorded = this.deps.store.find(conversation)
      const asItStands = this.deps.store.howATurnEnded(conversation, turn.id)
      if (recorded === null || asItStands === null || asItStands.stopAsked) return
      const now = this.host.now()()
      const record: CutRecord = {
        turn: turn.id,
        generation: turn.generation,
        kind: 'program',
        cutAt: now,
        provider: recorded.provider,
        profile: recorded.profileId ?? DEFAULT_PROFILE_ID,
        expected: null,
        noticeId: newNoticeId(),
        aPersonStartedIt: asItStands.aPersonStartedIt,
        state: { ended: 'not-startable' },
        at: now,
      }
      const kept = this.host.cutsKept()
      this.keepTheCuts({ ...kept, cuts: { ...kept.cuts, [conversation]: record } })
      this.host.writeIntoItsLedger(conversation, {
        type: 'error',
        message: `${ITS_SERVER_LOST_ITS_TURN} It ended here without an answer.`,
        fatal: true,
        wordOf: 'this-app',
        programStopped: { lostThere: true },
      })
    } catch (error) {
      console.warn(
        `runtime host could not keep ${conversation}'s turn its server lost: ${errorMessage(error)}`,
      )
    }
  }

  /** Whether its program is started again for that turn. */
  keepWhatItsProgramCut(session: HostedSession): boolean {
    if (this.deps.turnsTheAppCut === undefined || this.host.launches().closed) return false
    const conversation = session.id
    try {
      const slot = this.host.slots().get(conversation)
      if (slot === undefined || slot.session !== session || onItsWayOut(slot)) return false
      if (session.stopStillAsked !== null || session.diedOnAStaleSignIn === true) return false
      if (this.host.keptStopped(conversation)) return false
      const turn = this.host.theOpenTurnOf(session)
      if (turn === null) return false
      const asItStands = this.deps.store.howATurnEnded(conversation, turn.id)
      if (asItStands === null || asItStands.stopAsked) return false
      const service = this.theServicesPieceToGoOnWith(conversation, asItStands.piecesItNamed)
      const expected = theAccountItReadAs(this.host.identityKnown().get(session))
      const inARow = continuationsInARow(
        this.host.cutsKept().cuts[conversation],
        asItStands.aContinuation,
      )
      const why: NotContinuedBecause | null = turn.blocked
        ? 'blocked'
        : inARow >= AUTOMATIC_CONTINUATIONS_IN_A_ROW
          ? 'continued-twice'
          : service === false
            ? 'a-service'
            : expected === THE_ACCOUNT_READING_FAILED
              ? 'account-not-known'
              : null
      const now = this.host.now()()
      const record: CutRecord = {
        turn: turn.id,
        generation: turn.generation,
        kind: 'program',
        cutAt: now,
        inARow,
        provider: session.provider,
        profile: session.profileId,
        expected,
        noticeId: newNoticeId(),
        aPersonStartedIt: asItStands.aPersonStartedIt,
        state: why === null ? 'pending' : { ended: why },
        at: now,
      }
      if (
        !this.keepTheCuts({
          ...this.host.cutsKept(),
          cuts: { ...this.host.cutsKept().cuts, [conversation]: record },
        })
      ) {
        return false
      }
      if (why !== null) {
        console.info(`runtime host: ${conversation}'s cut turn is not continued (${why})`)
        return false
      }
      this.host.cutsThisLaunchContinues().add(conversation)
      if (typeof service === 'string') this.host.piecesTheCutsWereOn().set(conversation, service)
      this.host.startComingAfterTheRestart().add(conversation)
      const watching = session.sink.alive && session.sink.aPersonIsBehindIt ? session.sink : null
      if (watching === null) this.host.watchingTheCut().delete(conversation)
      else this.host.watchingTheCut().set(conversation, watching)
      const timer = setTimeout(() => {
        this.host.setRestartWakes(
          this.host
            .restartWakes()
            .then(() => this.host.wakeInRestartOrder(conversation, record.noticeId)),
        )
      }, this.host.aProgramStartsAgainAfterMs())
      timer.unref?.()
      return true
    } catch (error) {
      console.warn(
        `runtime host could not keep ${conversation}'s turn its program cut: ${errorMessage(error)}`,
      )
      return false
    }
  }

  wakeTheLimitsCuts(provider: Provider): void {
    try {
      if (this.host.launches().closed) return
      const waiting = this.host.theLimitsCutsOf(provider)
      if (waiting.length === 0) return
      const now = this.host.now()()
      const walk = this.host.readTheWalls(now)
      let soonest: number | null = null
      const due: string[] = []
      for (const conversation of waiting) {
        const record = this.host.cutsKept().cuts[conversation]
        if (record === undefined) continue
        const mayStillHold =
          walk === undefined || this.aLimitMayStillHold(provider, record.expected, walk)
        const reset = this.theResetALimitsCutWaitsFor(provider, record, walk !== undefined)
        if (now - record.cutAt > A_LIMIT_IS_WAITED_FOR_AT_MOST_MS) {
          this.host.notContinued(conversation, 'reset-too-far')
        } else if (reset > now || mayStillHold) {
          const at = reset > now ? reset : now + this.host.lookAtTheLimitAgainMs()
          soonest = soonest === null ? at : Math.min(soonest, at)
        } else due.push(conversation)
      }
      if (soonest !== null) this.host.goAtTheReset(provider, soonest)
      for (const conversation of due) {
        if (this.host.limitWakesPlanned().has(conversation)) continue
        const noticeId = this.host.cutsKept().cuts[conversation]?.noticeId
        if (noticeId === undefined) continue
        this.host.limitWakesPlanned().add(conversation)
        const line = this.host.limitLines().get(provider) ?? Promise.resolve()
        this.host.limitLines().set(
          provider,
          line.then(() => this.wakeForALimitsCut(provider, conversation, noticeId)),
        )
      }
    } catch (error) {
      console.warn(
        `runtime host could not continue the turns ${provider}'s usage limit cut: ${errorMessage(error)}`,
      )
    }
  }

  theResetALimitsCutWaitsFor(provider: Provider, record: CutRecord, readTheWalls = true): number {
    const standing = readTheWalls ? this.host.theResetItWaitsFor(provider, record.expected) : null
    return Math.max(record.resetsAt ?? 0, standing ?? 0)
  }

  async wakeForALimitsCut(
    provider: Provider,
    conversation: string,
    noticeId: string,
  ): Promise<void> {
    const last = this.host.lastLimitWake().get(provider)
    const wait = last === undefined ? 0 : last + this.host.limitWakesApartMs() - performance.now()
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait)
        timer.unref?.()
      })
    }
    this.host.limitWakesPlanned().delete(conversation)
    const record = this.host.cutsKept().cuts[conversation]
    if (record?.kind !== 'limit' || record.noticeId !== noticeId) {
      // A newer cut of it is planned on its own.
      if (record?.kind === 'limit') this.wakeTheLimitsCuts(provider)
      return
    }
    if (!this.aCutToContinue(conversation) || this.host.launches().closed) return
    try {
      if (this.host.theCutHasAged(record)) {
        this.host.notContinued(conversation, 'reset-too-far')
        return
      }
      // A limit that stands again waits again, for its own reset.
      if (
        this.aLimitMayStillHold(provider, record.expected) ||
        (record.resetsAt ?? 0) > this.host.now()()
      ) {
        this.wakeTheLimitsCuts(provider)
        return
      }
      await this.startForTheCut(conversation, noticeId)
      const after = this.host.cutsKept().cuts[conversation]
      if (after?.noticeId === noticeId && (after.state === 'queued' || after.state === 'sent')) {
        this.host.lastLimitWake().set(provider, performance.now())
      }
    } catch (error) {
      console.warn(
        `runtime host could not continue ${conversation}'s turn its usage limit cut: ${errorMessage(error)}`,
      )
    } finally {
      this.host.askItsGiversAgain(conversation)
    }
  }

  theCutStillStands(conversation: string, record: CutRecord): boolean {
    if (record.kind !== 'program' && record.kind !== 'limit') return true
    const turn = this.deps.store.howATurnEnded(conversation, record.turn)
    return turn !== null && theTurnWasCut(record.kind, turn, record.generation)
  }

  forgetTheirCuts(gone: ReadonlySet<string>): void {
    this.host.forgetTheAccountsOf(gone)
    const left = <T>(rows: Readonly<Record<string, T>>): Record<string, T> =>
      Object.fromEntries(Object.entries(rows).filter(([id]) => !gone.has(id)))
    const cuts = left(this.host.cutsKept().cuts)
    const lives = left(this.host.cutsKept().lives)
    if (
      Object.keys(cuts).length === Object.keys(this.host.cutsKept().cuts).length &&
      Object.keys(lives).length === Object.keys(this.host.cutsKept().lives).length
    ) {
      return
    }
    const next = { ...this.host.cutsKept(), cuts, lives }
    if (!this.keepTheCuts(next)) this.host.setCutsKept(next)
  }
}
