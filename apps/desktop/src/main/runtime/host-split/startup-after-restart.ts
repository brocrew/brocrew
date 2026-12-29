import { errorMessage } from '@brobot2/runtime/wire-values'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import { piecesAWakeWouldHaveDriven } from '../../restart-disposition'
import type { LaunchRegistry } from '../launch-registry'
import type { RuntimeHostDeps } from '../host-dependencies'
import { type RuntimeEventSink } from '../conversation-caller'
import { type ArchivedConversations } from '../../archived-file'
import { SessionUnavailable } from '../session-unavailable'
import type { SessionStore, WaitingMessage } from '../../db/session-store'
import type { PieceRow } from '../../../shared/task-contracts'
import { type AppNotice } from '../../../shared/app-notice'
import type { QueuedMessage } from '../queued-message'
import { type KeptCuts, type NotContinuedBecause } from '../../turns-the-app-cut-file'
import { isRunnableHeldMessage, type Startable } from './deliveries'
import {
  type ScheduleLevelsAtTheLaunch,
  NEWER_WORDS_ABOUT_WHAT_THE_RESTART_STOPPED,
  ITS_START_AFTER_THE_RESTART_FAILED,
  backgroundStoppedOutOfReachText,
  backgroundTheRestartStoppedText,
} from './wakes-and-restarts'
import { type SessionSlot, onItsWayOut } from './session-slot'
import type { HeldQueue } from './held-queue'
import type { Reconciliation } from './reconciliation'
import type { StallNotices } from './stall-notices'
import { aPersonsStopStands } from './reconciliation-notices'
import type { LedgerWrites } from './ledger-writes'
import type { WakeUpArming } from './wake-up-arming'

/** How long after the last quit, or after it was written, a message that waited goes by itself. */
const A_WAITING_MESSAGE_GOES_WITHIN_MS = 7 * 24 * 60 * 60_000

/** Given work, and with `messagesGo` also what a person or another agent wrote. */
function startsATurn(message: WaitingMessage, messagesGo: boolean): boolean {
  const { appNotice, work } = message.authorship
  return (
    isRunnableHeldMessage(message) &&
    ((message.kind === 'work' && message.piece !== undefined) ||
      (messagesGo &&
        ((appNotice === undefined && work?.state !== 'stalled') ||
          appNotice === 'an-answer-to-a-question')))
  )
}

type StartupAfterRestartDeps = Pick<RuntimeHostDeps, 'profileExecution' | 'store'>

/** What StartupAfterRestart reaches in RuntimeHost, each read only when called. */
interface StartupAfterRestartHost {
  aCutToContinue(conversation: string): boolean
  aPersonEndedItAlone(conversation: string, written: number): boolean
  aPacedStartEnded(conversation: string, noticeId: string | undefined): void
  aStoppedConversation(sessionId: string): Startable | null
  continueOnItsLife(conversation: string, owned: boolean, noticeId: string): Promise<void>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  /** Every stopped conversation that holds words from its stop. */
  heldAtAStop(): Iterable<string>
  holdUntilItStarts: LedgerWrites['holdUntilItStarts']
  keptStopped(sessionId: string): boolean
  letGoOfItsMissedJobs(conversation: string, why: string, notice?: AppNotice): boolean
  notContinued(conversation: string, why: NotContinuedBecause): void
  originalBriefForItsStart: Reconciliation['originalBriefForItsStart']
  planItsWake: WakeUpArming['planItsWake']
  /** When the pause that is on began, if one is. */
  pausedSince(): number | undefined
  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage
  releaseTheFirstBatch(conversation: string): void
  runsOrStartsHere(sessionId: string): boolean
  startable(sessionId: string): Startable | null
  tellWhoeverGaveTheWork: StallNotices['tellWhoeverGaveTheWork']
  theCutsStartBegins(conversation: string): boolean
  thePieceItIsOn(service: string): PieceRow | null
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  wakeInRestartOrder(conversation: string, noticeId?: string): Promise<void>
  waitsForItsServer(conversation: string): boolean
  whyItNoLongerGoes: HeldQueue['whyItNoLongerGoes']
  archived(): ArchivedConversations
  cutHoldsTheFirstBatch(): Set<string>
  cutsKept(): KeptCuts
  finishStartup(): (() => void) | undefined
  setFinishStartup(value: (() => void) | undefined): void
  launches(): LaunchRegistry
  notStalledAtTheLaunch(): Set<string>
  now(): () => number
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

  /**
   * The conversations open when the app was last closed, at most a week before this launch or, while
   * everything is paused, since the pause began: what waits then waits for Resume, however long.
   */
  private openAtTheLastQuit: ReadonlySet<string> = new Set()

  /**
   * The conversations where words may wait that no quit recorded: the app crashed, or their program
   * ended on its server.
   */
  private leftByACrash = new Set<string>()

  /** Where this launch's repair, or a server's ending, found that a message may still wait. */
  private readonly aMessageWaits = new Set<string>()

  /** Every conversation a quit closed and nothing has started since, whichever quit it was. */
  readWhatTheQuitsClosed(): readonly string[] {
    const aWeekAgo = this.host.now()() - A_WAITING_MESSAGE_GOES_WITHIN_MS
    const notBefore = Math.min(aWeekAgo, this.host.pausedSince() ?? aWeekAgo)
    this.openAtTheLastQuit = new Set(this.deps.store.whatTheNewestQuitClosed(notBefore))
    return this.deps.store.whatTheQuitClosed()
  }

  /**
   * Where a crash may have left a message waiting that no quit recorded. None of `running`: what
   * waits there goes with that program.
   */
  readWhatACrashLeft(running: ReadonlySet<string>): void {
    const since = (this.host.pausedSince() ?? this.host.now()()) - A_WAITING_MESSAGE_GOES_WITHIN_MS
    this.leftByACrash = new Set(
      this.deps.store.whereAMessageCameAfter(since).filter((one) => !running.has(one)),
    )
  }

  /**
   * Whether a message that waited when the app crashed goes at its conversation's next start. What
   * this app sends or tells again by itself is recorded as not sent: its own notices, a brief that
   * opens a conversation, and what a service was given.
   */
  goesAfterACrash(conversation: string, messageId: string): boolean {
    if (!this.leftByACrash.has(conversation)) return false
    const service = this.host.theServiceOf(conversation)
    if (service !== null && service !== 'unknown') return false
    return (
      this.host.originalBriefForItsStart(conversation)?.messageId !== messageId &&
      this.deps.store
        .messagesWaitingIn(conversation)
        .some((one) => one.messageId === messageId && startsATurn(one, true))
    )
  }

  aMessageWaitsIn(conversation: string): void {
    this.aMessageWaits.add(conversation)
  }

  /** Whether a quit closed it and nothing has started it since, or a crash left words in it. */
  closedByAQuitOrACrash(conversation: string): boolean {
    return (
      this.leftByACrash.has(conversation) ||
      this.deps.store.whatTheQuitClosed().includes(conversation)
    )
  }

  /**
   * Where a message still waits for a start: since the last quit, or since its program stopped in this
   * run, also while that program is starting again or being replaced. The next quit records these as
   * open too, so their messages go at the launch after it.
   */
  whereAMessageIsStillDue(): readonly string[] {
    try {
      const notStarted = new Set(this.deps.store.whatTheQuitClosed())
      const sinceTheLastQuit = [...this.openAtTheLastQuit].filter(
        (conversation) =>
          notStarted.has(conversation) &&
          this.deps.store.messagesWaitingIn(conversation).some(isRunnableHeldMessage),
      )
      const betweenPrograms = [...this.host.slots()].flatMap(([conversation, slot]) =>
        slot.session === null || onItsWayOut(slot) ? [conversation] : [],
      )
      const sinceItStopped = [
        ...this.leftByACrash,
        ...this.host.heldAtAStop(),
        ...betweenPrograms,
      ].filter((conversation) => this.wordsWaitForAStart(conversation, true))
      return [...new Set([...sinceTheLastQuit, ...sinceItStopped])]
    } catch (error) {
      console.warn(`runtime host could not read where a message is due: ${errorMessage(error)}`)
      return []
    }
  }

  async finishTheDeferredStartup(): Promise<void> {
    try {
      while (this.host.startupSteps() !== undefined && !this.host.launches().closed) {
        await this.advanceStartup()
      }
      if (this.host.launches().closed) return
      const finish = this.host.finishStartup()
      this.host.setFinishStartup(undefined)
      finish?.()
    } catch (error) {
      console.error(`startup repairs did not finish: ${errorMessage(error)}`)
    }
  }

  /** One pending step is retained if it throws; no transaction crosses the yield. */
  advanceStartup(): Promise<void> {
    const running = this.host.startupAdvance()
    if (running !== undefined) return running
    const advance = new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          for (let count = 0; count < 25 && !this.host.launches().closed; count += 1) {
            let step = this.host.startupStep()
            if (step === undefined) {
              let next: IteratorResult<() => void> | undefined
              try {
                next = this.host.startupSteps()?.next()
              } catch (error) {
                this.host.setStartupStep(() => {
                  throw error
                })
                throw error
              }
              if (next === undefined || next.done) {
                this.host.setStartupSteps(undefined)
                break
              }
              step = next.value
              this.host.setStartupStep(step)
            }
            this.host.setRepairingStartup(true)
            try {
              step()
              this.host.setStartupStep(undefined)
            } finally {
              this.host.setRepairingStartup(false)
            }
          }
          resolve()
        } catch (error) {
          reject(error)
        }
      })
    })
    this.host.setStartupAdvance(advance)
    const clear = (): void => {
      if (this.host.startupAdvance() === advance) this.host.setStartupAdvance(undefined)
    }
    void advance.then(clear, clear)
    return advance
  }

  /** Foreground use advances the canonical prefix through this owner's repair. */
  async settleBeforeUse(owner: string): Promise<void> {
    if (!this.host.startupRepairs().has(owner)) return
    while (this.host.startupRepairs().has(owner) && !this.host.launches().closed) {
      await this.advanceStartup()
    }
    if (this.host.launches().closed) {
      throw new SessionUnavailable(
        'shutting-down',
        `BroCrew shut down before ${owner} was repaired`,
      )
    }
  }

  whoAWakeUpWillStartForAJob(
    elsewhere: ReadonlySet<string>,
    levels: ScheduleLevelsAtTheLaunch | null,
  ): ReadonlySet<string> {
    const woken = new Set<string>()
    if (levels === null) return woken
    try {
      const now = this.host.now()()
      for (const { conversation, level } of levels) {
        if (elsewhere.has(conversation)) continue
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
    text = backgroundTheRestartStoppedText,
  ): void {
    const now = this.host.now()()
    for (const { conversation, stopped, endedAt } of found) {
      try {
        if (
          elsewhere.has(conversation) ||
          (!this.host.runsOrStartsHere(conversation) && this.host.startable(conversation) === null)
        )
          continue
        if (this.host.archived().has(conversation)) continue
        this.host.letGoOfItsMissedJobs(
          conversation,
          NEWER_WORDS_ABOUT_WHAT_THE_RESTART_STOPPED,
          'background-work-a-restart-stopped',
        )
        if (
          this.host.aCutToContinue(conversation) &&
          this.host.cutsKept().cuts[conversation]?.kind !== 'limit'
        ) {
          this.host.cutHoldsTheFirstBatch().add(conversation)
        }
        this.host.holdUntilItStarts(conversation, text(stopped, endedAt, now), {
          appNotice: 'background-work-a-restart-stopped',
        })
        this.host.startComingAfterTheRestart().add(conversation)
        this.host.setRestartWakes(
          this.host.restartWakes().then(() => this.wakeForStoppedWork(conversation)),
        )
      } catch (error) {
        this.host.releaseTheFirstBatch(conversation)
        console.warn(
          `runtime host could not plan ${conversation}'s start after the restart: ${errorMessage(error)}`,
        )
      }
    }
  }

  /**
   * Ends a conversation whose program its server ended out of reach, and has it told what stopped
   * in the background with it, as after a restart. One that waits for a person, after a cut turn or
   * their Stop, hears it with their next message.
   */
  async endWhatItsServerEnded(
    conversation: string,
    aTurnWasCut: boolean,
    end: () => Promise<unknown>,
  ): Promise<void> {
    const now = this.host.now()()
    const found = this.deps.store.backgroundTheRestartStopped(
      [conversation],
      now,
      now,
      undefined,
      [],
    )
    const waitsForAPerson =
      aTurnWasCut || aPersonsStopStands(this.deps.store, conversation, rowsUnreadOnce())
    if (found.length === 0 || waitsForAPerson) {
      await end()
      for (const { stopped } of found)
        this.host.holdUntilItStarts(conversation, backgroundStoppedOutOfReachText(stopped), {
          appNotice: 'background-work-a-restart-stopped',
        })
      return
    }
    const coming = this.host.startComingAfterTheRestart()
    coming.add(conversation)
    try {
      await end()
    } finally {
      coming.delete(conversation)
    }
    this.wakeWhatTheRestartStopped(found, new Set(), backgroundStoppedOutOfReachText)
    if (!coming.has(conversation)) this.host.tellWhoeverGaveTheWork(conversation)
  }

  stallWhatItsJobWouldHaveDriven(conversation: string): void {
    if (!this.host.notStalledAtTheLaunch().delete(conversation)) return
    try {
      const held = piecesAWakeWouldHaveDriven(this.deps.store.piecesOwnedBy(conversation))
      if (held.length === 0 || this.host.slots().has(conversation)) return
      this.deps.store.restartedWorkLate(conversation, held, this.host.now()())
      this.host.tellWhoeverGaveTheWork(conversation)
    } catch (error) {
      console.warn(
        `runtime host could not say what ${conversation}'s dropped wake-up leaves undriven: ${errorMessage(error)}`,
      )
    }
  }

  async wakeForStoppedWork(conversation: string): Promise<void> {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.host.startGapMs())
      timer.unref?.()
    })
    // Deleted while it waited its turn: its plan went with it, and nobody is left to tell.
    if (!this.host.startComingAfterTheRestart().has(conversation)) return
    const itsCut = this.host.aCutToContinue(conversation)
      ? this.host.cutsKept().cuts[conversation]
      : undefined
    try {
      if (this.host.launches().closed) return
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
      const andItsCut = aCutGoesNow && this.host.theCutsStartBegins(conversation)
      const owned = !this.host.runsOrStartsHere(conversation)
      await this.host.ensureRunning(conversation, null)
      if (andItsCut && itsCut !== undefined) {
        await this.host.continueOnItsLife(conversation, owned, itsCut.noticeId)
      }
    } catch (error) {
      this.host.releaseTheFirstBatch(conversation)
      const record = this.host.cutsKept().cuts[conversation]
      if (record?.state === 'starting' && record.noticeId === itsCut?.noticeId) {
        this.host.notContinued(
          conversation,
          this.host.keptStopped(conversation) ? 'kept-stopped' : 'start-failed',
        )
      }
      // Refused because it is archived, or being archived or deleted: no failure. An archived
      // conversation keeps the words it held for its next start, as does one whose server is away.
      if (this.host.keptStopped(conversation) || this.host.waitsForItsServer(conversation)) return
      console.warn(
        `runtime host could not start ${conversation} after the restart stopped its background work: ${errorMessage(error)}`,
      )
      this.host.letGoOfItsMissedJobs(
        conversation,
        ITS_START_AFTER_THE_RESTART_FAILED,
        'background-work-a-restart-stopped',
      )
    } finally {
      this.host.releaseTheFirstBatch(conversation)
      this.host.aPacedStartEnded(conversation, itsCut?.noticeId)
    }
  }

  // ─────────────── the turns cut by this app's quit, a crash, a program stopping or a usage limit ───

  /**
   * Starts, one after another, each conversation a quit or a crash closed while words that start a
   * turn waited in it.
   */
  wakeForBriefsTheQuitLeft(quitClosed: readonly string[], running: ReadonlySet<string>): void {
    // The repair has read every conversation, so the many with nothing waiting are not read again.
    this.leftByACrash = new Set([...this.leftByACrash].filter((one) => this.aMessageWaits.has(one)))
    for (const conversation of [...quitClosed, ...this.leftByACrash])
      if (!running.has(conversation)) this.wakeForWhatWaits(conversation)
  }

  /** Its program ended on its server, out of reach: it starts again for what waits in it. */
  wakeForWhatItsServerLeft(conversation: string): void {
    this.leftByACrash.add(conversation)
    this.aMessageWaits.add(conversation)
    this.wakeForWhatWaits(conversation)
  }

  private wakeForWhatWaits(conversation: string): void {
    if (this.host.startComingAfterTheRestart().has(conversation)) return
    try {
      if (!this.hasABriefToWakeFor(conversation)) return
      this.host.startComingAfterTheRestart().add(conversation)
      this.host.setRestartWakes(
        this.host.restartWakes().then(() => this.host.wakeInRestartOrder(conversation)),
      )
    } catch (error) {
      console.warn(
        `runtime host could not read what the quit left for ${conversation}: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * Whether given work waits in it, or, where it was open at the last quit, what a person or another
   * agent wrote: a message an earlier quit left stays until somebody writes there. Not where a person
   * stopped this one conversation. This app's own notices start nobody: they go with the next
   * message.
   */
  hasABriefToWakeFor(conversation: string): boolean {
    return (
      this.host.startable(conversation) !== null &&
      this.wordsWaitForAStart(
        conversation,
        this.openAtTheLastQuit.has(conversation) || this.leftByACrash.has(conversation),
      )
    )
  }

  private wordsWaitForAStart(conversation: string, messagesGo: boolean): boolean {
    if (this.host.keptStopped(conversation) || this.host.aCutToContinue(conversation)) return false
    const waiting = this.deps.store
      .messagesWaitingIn(conversation)
      .filter((one) => startsATurn(one, messagesGo))
    if (waiting.length === 0) return false
    // Stop now and Emergency stop leave what waits, as Pause does: it goes after Resume. So does what
    // was written after a stop of this one, with whatever waited before it.
    const written = Math.max(...waiting.map(({ ordinal }) => ordinal))
    if (this.host.aPersonEndedItAlone(conversation, written)) return false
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
