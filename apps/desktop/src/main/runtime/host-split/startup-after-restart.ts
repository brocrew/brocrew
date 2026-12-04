import { errorMessage } from '@brobot2/runtime/wire-values'
import type { LaunchRegistry } from '../launch-registry'
import { type PlannedWake } from './schedule-planning'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries } from '../message-records'
import { type RuntimeEventSink } from '../conversation-caller'
import { type ArchivedConversations } from '../../archived-file'
import { SessionUnavailable } from '../session-unavailable'
import type { QueuedMessageEvent, MailboxKind } from '../../../shared/conversation-events'
import type { SessionStore, WaitingMessage } from '../../db/session-store'
import type { PieceRow } from '../../../shared/task-contracts'
import { type AppNotice } from '../../../shared/app-notice'
import type { QueuedMessage } from '../queued-message'
import type { ScheduleLevel } from '../../../shared/agent-state-contracts'
import { type KeptCuts, type NotContinuedBecause } from '../../turns-the-app-cut-file'
import { isRunnableHeldMessage, type WhereHeldWordsWait, type Startable } from './deliveries'
import { type WordsForTheNextStart } from './hosted-session'
import {
  type ScheduleLevelsAtTheLaunch,
  NEWER_WORDS_ABOUT_WHAT_THE_RESTART_STOPPED,
  ITS_START_AFTER_THE_RESTART_FAILED,
  backgroundTheRestartStoppedText,
} from './wakes-and-restarts'
import { type SessionSlot } from './session-slot'

type StartupAfterRestartDeps = Pick<RuntimeHostDeps, 'profileExecution' | 'store'>

/** What StartupAfterRestart reaches in RuntimeHost, each read only when called. */
interface StartupAfterRestartHost {
  aCutToContinue(conversation: string): boolean
  aPacedStartEnded(conversation: string, noticeId: string | undefined): void
  aStoppedConversation(sessionId: string): Startable | null
  continueOnItsLife(conversation: string, owned: boolean, noticeId: string): Promise<void>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind?: MailboxKind,
    /** ⚑ Told where the words wait, and the id they are held under once they are held. */
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    /** ⚑ The id to hold them under, when holding them again must be the same message. */
    id?: string,
    /** Sender and attachment facts when an outbound message is held before starting. */
    left?: WordsForTheNextStart,
  ): void
  keptStopped(sessionId: string): boolean
  letGoOfItsMissedJobs(conversation: string, why: string, notice?: AppNotice): boolean
  notContinued(conversation: string, why: NotContinuedBecause): void
  originalBriefForItsStart(holder: string):
    | (QueuedMessageEvent & {
        kind: 'work'
        piece: string
        messageId: string
        at: number
      })
    | null
  planItsWake(
    conversation: string,
    now: number,
    /** The level it was last known to hold: what is said of its jobs when its plan cannot be. */
    lastKnown?: ScheduleLevel | undefined,
  ): PlannedWake | null
  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage
  releaseTheFirstBatch(conversation: string): void
  runsOrStartsHere(sessionId: string): boolean
  startable(sessionId: string): Startable | null
  tellWhoeverGaveTheWork(
    /** ⚑ **702 · the conversation HOLDING the work, by id** — this method only ever reads the id. */
    holder: string,
  ): void
  theCutsStartBegins(conversation: string): boolean
  thePieceItIsOn(service: string): PieceRow | null
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  wakeInRestartOrder(conversation: string, noticeId?: string): Promise<void>
  whyItNoLongerGoes(
    sessionId: string,
    queued: QueuedMessage,
  ): { readonly reason: 'retracted' | 'abandoned'; readonly detail: string } | null
  archived(): ArchivedConversations
  cutHoldsTheFirstBatch(): Set<string>
  cutsKept(): KeptCuts
  finishStartup(): (() => void) | undefined
  setFinishStartup(value: (() => void) | undefined): void
  launches(): LaunchRegistry
  notStalledAtTheLaunch(): Set<string>
  now(): () => number
  repairingStartup(): boolean
  setRepairingStartup(value: boolean): void
  restartWakes(): Promise<void>
  setRestartWakes(value: Promise<void>): void
  slots(): Map<string, SessionSlot>
  startComingAfterTheRestart(): Set<string>
  startGapMs(): number
  startupAdvance(): Promise<void> | undefined
  setStartupAdvance(value: Promise<void> | undefined): void
  startupRepairs(): Set<string>
  startupStep(): (() => void) | undefined
  setStartupStep(value: (() => void) | undefined): void
  startupSteps(): Iterator<() => void> | undefined
  setStartupSteps(value: Iterator<() => void> | undefined): void
}

/**
 * What the app does once after a start: the deferred startup steps, the wake-ups for what the quit
 * or crash left, and the waits before a conversation is used.
 */
export class StartupAfterRestart {
  constructor(
    private readonly readDeps: () => StartupAfterRestartDeps,
    private readonly host: StartupAfterRestartHost,
  ) {}

  private get deps(): StartupAfterRestartDeps {
    return this.readDeps()
  }

  private get archived(): ArchivedConversations {
    return this.host.archived()
  }

  private get cutHoldsTheFirstBatch(): Set<string> {
    return this.host.cutHoldsTheFirstBatch()
  }

  private get cutsKept(): KeptCuts {
    return this.host.cutsKept()
  }

  private get finishStartup(): (() => void) | undefined {
    return this.host.finishStartup()
  }

  private set finishStartup(value: (() => void) | undefined) {
    this.host.setFinishStartup(value)
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get notStalledAtTheLaunch(): Set<string> {
    return this.host.notStalledAtTheLaunch()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get repairingStartup(): boolean {
    return this.host.repairingStartup()
  }

  private set repairingStartup(value: boolean) {
    this.host.setRepairingStartup(value)
  }

  private get restartWakes(): Promise<void> {
    return this.host.restartWakes()
  }

  private set restartWakes(value: Promise<void>) {
    this.host.setRestartWakes(value)
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startComingAfterTheRestart(): Set<string> {
    return this.host.startComingAfterTheRestart()
  }

  private get startGapMs(): number {
    return this.host.startGapMs()
  }

  private get startupAdvance(): Promise<void> | undefined {
    return this.host.startupAdvance()
  }

  private set startupAdvance(value: Promise<void> | undefined) {
    this.host.setStartupAdvance(value)
  }

  private get startupRepairs(): Set<string> {
    return this.host.startupRepairs()
  }

  private get startupStep(): (() => void) | undefined {
    return this.host.startupStep()
  }

  private set startupStep(value: (() => void) | undefined) {
    this.host.setStartupStep(value)
  }

  private get startupSteps(): Iterator<() => void> | undefined {
    return this.host.startupSteps()
  }

  private set startupSteps(value: Iterator<() => void> | undefined) {
    this.host.setStartupSteps(value)
  }

  async finishTheDeferredStartup(): Promise<void> {
    try {
      while (this.startupSteps !== undefined && !this.launches.closed) {
        await this.advanceStartup()
      }
      if (this.launches.closed) return
      const finish = this.finishStartup
      this.finishStartup = undefined
      finish?.()
    } catch (error) {
      console.error(`startup repairs did not finish: ${errorMessage(error)}`)
    }
  }

  /** One pending step is retained if it throws; no transaction crosses the yield. */
  advanceStartup(): Promise<void> {
    if (this.startupAdvance !== undefined) return this.startupAdvance
    const advance = new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          for (let count = 0; count < 25 && !this.launches.closed; count += 1) {
            if (this.startupStep === undefined) {
              let next: IteratorResult<() => void> | undefined
              try {
                next = this.startupSteps?.next()
              } catch (error) {
                this.startupStep = () => {
                  throw error
                }
                throw error
              }
              if (next === undefined || next.done) {
                this.startupSteps = undefined
                break
              }
              this.startupStep = next.value
            }
            this.repairingStartup = true
            try {
              this.startupStep()
              this.startupStep = undefined
            } finally {
              this.repairingStartup = false
            }
          }
          resolve()
        } catch (error) {
          reject(error)
        }
      })
    })
    this.startupAdvance = advance
    const clear = (): void => {
      if (this.startupAdvance === advance) this.startupAdvance = undefined
    }
    void advance.then(clear, clear)
    return advance
  }

  /** Foreground use advances the canonical prefix through this owner's repair. */
  async settleBeforeUse(owner: string): Promise<void> {
    if (!this.startupRepairs.has(owner)) return
    while (this.startupRepairs.has(owner) && !this.launches.closed) {
      await this.advanceStartup()
    }
    if (this.launches.closed) {
      throw new SessionUnavailable(
        'shutting-down',
        `BroCrew shut down before ${owner} was repaired`,
      )
    }
  }

  /**
   * 🔴 **The stopped conversations a wake-up will start for a job still ahead** — what
   * {@link armTheWakeUpsTheLedgerHolds} will arm, asked before the restart sweep so the work those
   * jobs drive is not called stalled ({@link SessionStore.settleRestartedWork}). ⚑ A conversation
   * whose start has a notice to hand over is not here: a job of its passed or went while it was
   * stopped, so its work stalls, and the words say what it waited on. ⛔ None when nothing is
   * listening, as no wake-up is armed then. ⛔ **It never throws** — a launch follows.
   */
  whoAWakeUpWillStartForAJob(
    elsewhere: ReadonlySet<string>,
    levels: ScheduleLevelsAtTheLaunch | null,
  ): ReadonlySet<string> {
    const woken = new Set<string>()
    if (levels === null) return woken
    try {
      const now = this.now()
      for (const { conversation, level } of levels) {
        if (elsewhere.has(conversation)) continue
        // ⚑ {@link armItsWakeUp}'s own rule: no wake-up for one this app cannot start.
        if (this.host.aStoppedConversation(conversation) === null) continue
        const planned = this.host.planItsWake(conversation, now, level)
        if (planned === null) continue
        if (planned.startAt !== null && planned.plan.notices.length === 0) {
          woken.add(conversation)
        }
      }
    } catch (error) {
      console.warn(`runtime host could not read which jobs it will wake: ${errorMessage(error)}`)
    }
    return woken
  }

  /**
   * 🔴 **Start each conversation whose background work the restart stopped, and tell it what
   * stopped** — the way {@link armTheWakeUpsTheLedgerHolds} starts one whose job came due across it.
   *
   * ⚑ **Who**: each conversation the newest quit closed while its provider listed background work
   * running, and each a crash killed holding work that waited on some (`died`, from the sweep) —
   * {@link SessionStore.backgroundTheRestartStopped}. ⚑ **What it is told**, held for that start
   * ({@link holdUntilItStarts}): {@link backgroundTheRestartStoppedText}. Its turn drives the work it
   * holds, so its givers are not involved ({@link startComingAfterTheRestart}).
   *
   * ⚑ **A busy restart is paced**: one start at a time, each {@link RESTART_WAKE_GAP_MS} after the
   * last one ended — five of them reach their providers over about half a minute, never at once.
   *
   * ⛔ Not one another host runs, nor one that cannot be started. ⛔ **It never throws** — the launch
   * calls it.
   */
  wakeWhatTheRestartStopped(
    found: ReturnType<SessionStore['backgroundTheRestartStopped']>,
    elsewhere: ReadonlySet<string>,
  ): void {
    const now = this.now()
    for (const { conversation, stopped, endedAt } of found) {
      try {
        if (
          elsewhere.has(conversation) ||
          (!this.host.runsOrStartsHere(conversation) && this.host.startable(conversation) === null)
        )
          continue
        if (this.archived.has(conversation)) continue
        // ⚑ **Told once, however many launches find it**: words an earlier launch held, whose
        // start never came, go — these take their place.
        this.host.letGoOfItsMissedJobs(
          conversation,
          NEWER_WORDS_ABOUT_WHAT_THE_RESTART_STOPPED,
          'background-work-a-restart-stopped',
        )
        if (
          this.host.aCutToContinue(conversation) &&
          this.cutsKept.cuts[conversation]?.kind !== 'limit'
        ) {
          this.cutHoldsTheFirstBatch.add(conversation)
        }
        this.host.holdUntilItStarts(
          conversation,
          backgroundTheRestartStoppedText(stopped, endedAt, now),
          { appNotice: 'background-work-a-restart-stopped' },
        )
        this.startComingAfterTheRestart.add(conversation)
        this.restartWakes = this.restartWakes.then(() => this.wakeForStoppedWork(conversation))
      } catch (error) {
        this.host.releaseTheFirstBatch(conversation)
        console.warn(
          `runtime host could not plan ${conversation}'s start after the restart: ${errorMessage(error)}`,
        )
      }
    }
  }

  /**
   * ⚑ **The launch's own restart row, written late** — for work the sweep left `working` because a
   * wake-up would start its owner for a job, when that wake-up is dropped
   * ({@link notStalledAtTheLaunch}). ⚑ Its givers are asked, and the words say what it waited on.
   * ⛔ Only once, and only for a conversation the launch left so. ⛔ **It never throws.**
   */
  stallWhatItsJobWouldHaveDriven(conversation: string): void {
    if (!this.notStalledAtTheLaunch.delete(conversation)) return
    try {
      const held = this.deps.store
        .piecesOwnedBy(conversation)
        .filter((piece) => piece.state === 'working' && piece.inTheBackground !== undefined)
        .map((piece) => piece.piece)
      // ⚠️ Written by the store, which is the one writer of that row: the conversation is not
      // running — its start just failed — so no ordinal of a live ledger can collide.
      if (held.length === 0 || this.slots.has(conversation)) return
      this.deps.store.restartedWorkLate(conversation, held, this.now())
      this.host.tellWhoeverGaveTheWork(conversation)
    } catch (error) {
      console.warn(
        `runtime host could not say what ${conversation}'s dropped wake-up leaves undriven: ${errorMessage(error)}`,
      )
    }
  }

  /** ⚑ One start from {@link wakeWhatTheRestartStopped}'s line. ⛔ It never rejects. */
  async wakeForStoppedWork(conversation: string): Promise<void> {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.startGapMs)
      timer.unref?.()
    })
    // Deleted while it waited its turn: its plan went with it, and nobody is left to tell.
    if (!this.startComingAfterTheRestart.has(conversation)) return
    // ⚑ A limit's cut waits for its reset, whatever starts the conversation meanwhile; words that
    // start a turn before it end it, as newer work.
    const itsCut = this.host.aCutToContinue(conversation)
      ? this.cutsKept.cuts[conversation]
      : undefined
    try {
      if (this.launches.closed) return
      // Archived, or being set aside, while it waited its turn: it stays stopped, and a turn of it
      // the restart cut is not continued.
      const aCutGoesNow = itsCut !== undefined && itsCut.kind !== 'limit'
      if (this.host.keptStopped(conversation)) {
        if (aCutGoesNow) this.host.notContinued(conversation, 'kept-stopped')
        return
      }
      console.info(
        `runtime host: starting ${conversation} — the restart stopped its background work`,
      )
      // ⚑ **A turn of it the restart cut is continued on this same start** ({@link
      // continueOnItsLife}).
      const andItsCut = aCutGoesNow && this.host.theCutsStartBegins(conversation)
      const owned = !this.host.runsOrStartsHere(conversation)
      await this.host.ensureRunning(conversation, null)
      if (andItsCut && itsCut !== undefined) {
        await this.host.continueOnItsLife(conversation, owned, itsCut.noticeId)
      }
    } catch (error) {
      // ⚑ A cut turn it was to continue is not continued.
      this.host.releaseTheFirstBatch(conversation)
      const record = this.cutsKept.cuts[conversation]
      if (record?.state === 'starting' && record.noticeId === itsCut?.noticeId) {
        this.host.notContinued(
          conversation,
          this.host.keptStopped(conversation) ? 'kept-stopped' : 'start-failed',
        )
      }
      // Refused because it is archived, or being archived or deleted: no failure. An archived
      // conversation keeps the words it held for its next start.
      if (this.host.keptStopped(conversation)) return
      console.warn(
        `runtime host could not start ${conversation} after the restart stopped its background work: ${errorMessage(error)}`,
      )
      // ⚑ The words it held go with the start that failed: a conversation started later, or one in
      // its place, must not read about work it never ran.
      this.host.letGoOfItsMissedJobs(
        conversation,
        ITS_START_AFTER_THE_RESTART_FAILED,
        'background-work-a-restart-stopped',
      )
    } finally {
      this.host.releaseTheFirstBatch(conversation)
      // ⚑ Its givers are told nothing if its turn is driving their work, and the truth — what
      // stopped, and the restart — if it could not be started.
      this.host.aPacedStartEnded(conversation, itsCut?.noticeId)
    }
  }

  // ─────────────── the turns cut by this app's quit, a crash, a program stopping or a usage limit ───

  wakeForBriefsTheQuitLeft(quitClosed: readonly string[], running: ReadonlySet<string>): void {
    for (const conversation of quitClosed) {
      if (running.has(conversation) || this.startComingAfterTheRestart.has(conversation)) continue
      try {
        if (!this.hasABriefToWakeFor(conversation)) continue
        this.startComingAfterTheRestart.add(conversation)
        this.restartWakes = this.restartWakes.then(() => this.host.wakeInRestartOrder(conversation))
      } catch (error) {
        console.warn(
          `runtime host could not read what the quit left for ${conversation}: ${errorMessage(error)}`,
        )
      }
    }
  }

  hasABriefToWakeFor(conversation: string): boolean {
    if (this.host.keptStopped(conversation) || this.host.aCutToContinue(conversation)) return false
    const waiting = this.deps.store
      .messagesWaitingIn(conversation)
      .filter((row) => row.kind === 'work' && row.piece !== undefined && isRunnableHeldMessage(row))
    if (waiting.length === 0 || this.host.startable(conversation) === null) return false
    const service = this.host.theServiceOf(conversation)
    if (service === 'unknown') return false
    const piece = service === null ? null : this.host.thePieceItIsOn(conversation)
    if (service !== null && (piece === null || this.deps.profileExecution?.owned !== true))
      return false
    // An opening brief still held here has no confirmed handoff. Its existing recovery path
    // tells the giver and leaves the original record for a deliberate retry.
    const openingBrief = this.host.originalBriefForItsStart(conversation)?.messageId
    return waiting.some(
      (row) =>
        row.messageId !== openingBrief &&
        (piece === null || row.piece === piece.piece) &&
        this.host.whyItNoLongerGoes(conversation, this.host.rebuiltFromItsRow(row)) === null,
    )
  }

  /** ⚑ Its givers are asked again, after a wake's start. ⛔ It never throws. */
  askItsGiversAgain(conversation: string): void {
    try {
      this.host.tellWhoeverGaveTheWork(conversation)
    } catch (error) {
      console.warn(
        `runtime host could not ask who gave ${conversation} its work: ${errorMessage(error)}`,
      )
    }
  }
}
