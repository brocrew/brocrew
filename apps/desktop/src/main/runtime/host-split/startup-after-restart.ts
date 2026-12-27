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
import { type SessionSlot } from './session-slot'
import { settledWithin } from './host-waits'
import type { HeldQueue } from './held-queue'
import type { Reconciliation } from './reconciliation'
import type { StallNotices } from './stall-notices'
import { aPersonsStopStands } from './reconciliation-notices'
import type { LedgerWrites } from './ledger-writes'
import type { WakeUpArming } from './wake-up-arming'

/** How long after the last quit a message that waited then still goes by itself. */
const A_WAITING_MESSAGE_GOES_WITHIN_MS = 7 * 24 * 60 * 60_000

type StartupAfterRestartDeps = Pick<
  RuntimeHostDeps,
  'profileExecution' | 'readTheLimitsAhead' | 'store'
>

/** What StartupAfterRestart reaches in RuntimeHost, each read only when called. */
interface StartupAfterRestartHost {
  aCutToContinue(conversation: string): boolean
  aPersonEndedItSinceItsWords(conversation: string): boolean
  aPacedStartEnded(conversation: string, noticeId: string | undefined): void
  aStoppedConversation(sessionId: string): Startable | null
  continueOnItsLife(conversation: string, owned: boolean, noticeId: string): Promise<void>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  holdUntilItStarts: LedgerWrites['holdUntilItStarts']
  keptStopped(sessionId: string): boolean
  letGoOfItsMissedJobs(conversation: string, why: string, notice?: AppNotice): boolean
  notContinued(conversation: string, why: NotContinuedBecause): void
  originalBriefForItsStart: Reconciliation['originalBriefForItsStart']
  planItsWake: WakeUpArming['planItsWake']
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
  startupStep(): StartupStep | undefined
  setStartupStep(value: StartupStep | undefined): void
  startupSteps(): Iterator<StartupStep> | undefined
  setStartupSteps(value: Iterator<StartupStep> | undefined): void
}

/** One piece of the repairs after a start. */
export type StartupStep = () => void | Promise<unknown>

/**
 * How long the repair of open questions waits at most for the list a window reads at a start. The
 * list ends or fails by itself, except when its worker hangs. After this long, reading every
 * conversation would have been the quicker way: 20 to 30 seconds at 23 GB.
 */
export const THE_FIRST_LIST_IS_WAITED_FOR_AT_MOST_MS = 30_000

/**
 * How long what goes on by itself waits at most for the provider limits. The read begins again when
 * another connection writes to the database, so it has no end of its own. It takes about 8 seconds
 * at 23 GB that are not in memory.
 */
export const THE_LIMITS_ARE_WAITED_FOR_AT_MOST_MS = 30_000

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

  /** The conversations open when the app was last closed, at most a week before this launch. */
  private openAtTheLastQuit: ReadonlySet<string> = new Set()

  /** Every conversation a quit closed and nothing has started since, whichever quit it was. */
  readWhatTheQuitsClosed(): readonly string[] {
    const notBefore = this.host.now()() - A_WAITING_MESSAGE_GOES_WITHIN_MS
    this.openAtTheLastQuit = new Set(this.deps.store.whatTheNewestQuitClosed(notBefore))
    return this.deps.store.whatTheQuitClosed()
  }

  /**
   * Where a message still waits since the last quit, because nothing has started there yet. The next
   * quit records these as open too, so their messages go at the launch after it.
   */
  whereAMessageIsStillDue(): readonly string[] {
    try {
      const notStarted = new Set(this.deps.store.whatTheQuitClosed())
      return [...this.openAtTheLastQuit].filter(
        (conversation) =>
          notStarted.has(conversation) &&
          this.deps.store.messagesWaitingIn(conversation).some(isRunnableHeldMessage),
      )
    } catch (error) {
      console.warn(`runtime host could not read where a message is due: ${errorMessage(error)}`)
      return []
    }
  }

  /**
   * The repairs first: the conversation on screen waits for them. Then the provider limits, which
   * hold this thread for seconds on a cold start. Then what goes on by itself, which would read
   * them in one go if they were not read yet.
   */
  async finishTheDeferredStartup(): Promise<void> {
    try {
      try {
        while (this.host.startupSteps() !== undefined && !this.host.launches().closed) {
          await this.advanceStartup()
        }
      } finally {
        const readAhead = this.deps.readTheLimitsAhead
        if (readAhead !== undefined && !this.host.launches().closed)
          await settledWithin(readAhead(), THE_LIMITS_ARE_WAITED_FOR_AT_MOST_MS)
      }
      if (this.host.launches().closed) return
      const finish = this.host.finishStartup()
      this.host.setFinishStartup(undefined)
      finish?.()
    } catch (error) {
      console.error(`startup repairs did not finish: ${errorMessage(error)}`)
    }
  }

  /**
   * One pending step is retained if it throws; no transaction crosses the yield. A step that gives a
   * promise ends its batch, and the next one begins when that has settled.
   */
  advanceStartup(): Promise<void> {
    const running = this.host.startupAdvance()
    if (running !== undefined) return running
    const advance = new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          for (let count = 0; count < 25 && !this.host.launches().closed; count += 1) {
            let step = this.host.startupStep()
            if (step === undefined) {
              let next: IteratorResult<StartupStep> | undefined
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
            let waitsFor: void | Promise<unknown>
            this.host.setRepairingStartup(true)
            try {
              waitsFor = step()
              this.host.setStartupStep(undefined)
            } finally {
              this.host.setRepairingStartup(false)
            }
            if (waitsFor !== undefined) {
              waitsFor.then(() => resolve(), reject)
              return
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
   * Starts, one after another, each conversation a quit closed while words that start a turn waited in
   * it.
   */
  wakeForBriefsTheQuitLeft(quitClosed: readonly string[], running: ReadonlySet<string>): void {
    for (const conversation of quitClosed) {
      if (running.has(conversation) || this.host.startComingAfterTheRestart().has(conversation))
        continue
      try {
        if (!this.hasABriefToWakeFor(conversation)) continue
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
  }

  /**
   * Whether given work waits in it, or, where it was open at the last quit, what a person or another
   * agent wrote: a message an earlier quit left stays until somebody writes there. Not where a person
   * stopped it. This app's own notices start nobody: they go with the next message.
   */
  hasABriefToWakeFor(conversation: string): boolean {
    if (this.host.keptStopped(conversation) || this.host.aCutToContinue(conversation)) return false
    const runnable = this.deps.store.messagesWaitingIn(conversation).filter(isRunnableHeldMessage)
    if (runnable.length === 0 || this.host.aPersonEndedItSinceItsWords(conversation)) return false
    const messagesGo = this.openAtTheLastQuit.has(conversation)
    const waiting = runnable.filter(
      ({ kind, piece, authorship: { appNotice, work } }) =>
        (kind === 'work' && piece !== undefined) ||
        (messagesGo &&
          ((appNotice === undefined && work?.state !== 'stalled') ||
            appNotice === 'an-answer-to-a-question')),
    )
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
